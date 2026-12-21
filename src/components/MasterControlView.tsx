import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FastForward,
  FileSearch,
  Layers,
  Lock,
  Megaphone,
  Pause,
  Play,
  RotateCcw,
  ShieldAlert,
  Square,
  Terminal,
  Zap,
} from 'lucide-react';
import {
  AdPod,
  MediaItem,
  PlayoutState,
  ScheduleBlock,
  ScheduleDay,
  VmixCommandLog,
  VmixConfig,
} from '../types/broadcast';
import { BackgroundClockPrefs, VirtualScheduleState } from '../hooks/usePlayoutEngine';
import {
  computeBlockEndTimeWithAds,
  computeBlockTotalDurationWithAds,
  formatDateSpanish,
  formatDurationCompact,
  getDateKey,
  secondsToTimecode,
  timecodeToSeconds,
} from '../utils/timecode';
import { getLiturgicalDayInfo, LiturgicalColorId } from '../utils/liturgicalCalendar';

const LITURGICAL_DOT_CLASS: Record<LiturgicalColorId, string> = {
  morado: 'bg-violet-500',
  blanco: 'bg-amber-400',
  verde: 'bg-emerald-500',
  rojo: 'bg-red-500',
  rosa: 'bg-pink-400',
};

interface MasterControlViewProps {
  playout: PlayoutState;
  activeDay: ScheduleDay | null;
  scheduleDays: ScheduleDay[];
  currentBlock: ScheduleBlock | null;
  nextBlock: ScheduleBlock | null;
  adPods: AdPod[];
  mediaItems: MediaItem[];
  vmixConfig: VmixConfig;
  commandLogs: VmixCommandLog[];
  autoStartWaiting?: boolean;
  onCancelAutoStart?: () => void;
  onStartBroadcast?: () => void;
  onStopBroadcast?: () => void;
  onTogglePlayPause: () => void;
  onTakeBlock: (block: ScheduleBlock) => void;
  onTriggerAdBreak: (podId: string) => void;
  onTriggerEmergency: () => void;
  onResumeProgram: () => void;
  onToggleAutoFollow: () => void;
  onToggleOverlay: () => void;
  onSelectDateKey: (dateKey: string) => void;
  onScrubPosition: (sec: number) => void;
  onOpenInstantDay?: () => void;
  virtualNow?: VirtualScheduleState;
  bgClockPrefs?: BackgroundClockPrefs;
  vmixConnected?: boolean;
  onUpdateBgClockPrefs?: (patch: Partial<BackgroundClockPrefs>) => void;
  onSyncToWallClockNow?: () => void;
}

interface PreflightIssue {
  time: string;
  label: string;
  path: string;
  reason: string;
}

interface PreflightReport {
  checkedCount: number;
  okCount: number;
  mode: 'desktop' | 'web';
  issues: PreflightIssue[];
}

export const MasterControlView: React.FC<MasterControlViewProps> = ({
  playout,
  activeDay,
  scheduleDays,
  currentBlock,
  nextBlock,
  adPods,
  mediaItems,
  vmixConfig,
  commandLogs,
  autoStartWaiting,
  onCancelAutoStart,
  onStartBroadcast,
  onStopBroadcast,
  onTogglePlayPause,
  onTakeBlock,
  onTriggerAdBreak,
  onTriggerEmergency,
  onResumeProgram,
  onToggleAutoFollow,
  onToggleOverlay,
  onSelectDateKey,
  onScrubPosition,
  onOpenInstantDay,
  virtualNow,
  bgClockPrefs,
  vmixConnected,
  onUpdateBgClockPrefs,
  onSyncToWallClockNow,
}) => {
  const [selectedAdPodId, setSelectedAdPodId] = useState<string>(adPods[0]?.id || '');
  const [showLogs, setShowLogs] = useState(false);
  const [preflightBusy, setPreflightBusy] = useState(false);
  const [preflightReport, setPreflightReport] = useState<PreflightReport | null>(null);

  const liturgical = getLiturgicalDayInfo(activeDay?.dateKey || getDateKey(new Date()));

  const runPreflightCheck = async () => {
    setPreflightBusy(true);
    try {
      const targets: { time: string; label: string; path: string }[] = [];
      (activeDay?.blocks || []).forEach((blk) => {
        if (blk.sourceType === 'live') return;
        targets.push({ time: blk.startTime, label: blk.title, path: blk.filePath });
      });

      const mediaMap = new Map(mediaItems.map((m) => [m.id, m]));
      const referencedPodIds = new Set<string>();
      (activeDay?.blocks || []).forEach((blk) => {
        blk.adBreaks.forEach((cue) => referencedPodIds.add(cue.adPodId));
      });
      referencedPodIds.forEach((podId) => {
        const pod = adPods.find((p) => p.id === podId);
        if (!pod) return;
        const ids = [pod.introMediaId, ...pod.spotIds, pod.outroMediaId].filter(Boolean);
        ids.forEach((id) => {
          const item = mediaMap.get(id);
          if (item) {
            targets.push({ time: 'Tanda', label: `${pod.name}: ${item.title}`, path: item.filePath });
          }
        });
      });

      if (vmixConfig.emergencyFilePath?.trim()) {
        targets.push({
          time: 'Emergencia',
          label: 'Cortinilla de Emergencia',
          path: vmixConfig.emergencyFilePath.trim(),
        });
      }

      const desktop = (
        window as unknown as {
          canalflowDesktop?: {
            checkMediaExists?: (
              paths: string[]
            ) => Promise<{ path: string; exists: boolean; sizeBytes: number }[]>;
          };
        }
      ).canalflowDesktop;

      const issues: PreflightIssue[] = [];
      if (desktop?.checkMediaExists) {
        const checkRes = await desktop.checkMediaExists(targets.map((t) => t.path));
        const existsMap = new Map(checkRes.map((r) => [r.path.trim(), r.exists]));
        targets.forEach((t) => {
          const clean = t.path.trim();
          if (!clean) {
            issues.push({ time: t.time, label: t.label, path: '(vacío)', reason: 'Sin ruta configurada' });
          } else if (!existsMap.get(clean)) {
            issues.push({ time: t.time, label: t.label, path: clean, reason: 'No encontrado en disco' });
          }
        });
        setPreflightReport({
          checkedCount: targets.length,
          okCount: Math.max(0, targets.length - issues.length),
          mode: 'desktop',
          issues,
        });
      } else {
        targets.forEach((t) => {
          const clean = t.path.trim();
          if (!clean) {
            issues.push({ time: t.time, label: t.label, path: '(vacío)', reason: 'Sin ruta configurada' });
          } else if (!clean.includes('\\') && !clean.includes('/')) {
            issues.push({
              time: t.time,
              label: t.label,
              path: clean,
              reason: 'Ruta relativa (usa ruta completa de PC o app Desktop)',
            });
          }
        });
        setPreflightReport({
          checkedCount: targets.length,
          okCount: Math.max(0, targets.length - issues.length),
          mode: 'web',
          issues,
        });
      }
    } finally {
      setPreflightBusy(false);
    }
  };

  const interrupted = playout.interruptedProgram;
  const activeAd = interrupted ? interrupted.adQueue[interrupted.currentAdIndex] : null;

  const pgmTitle = interrupted ? activeAd?.title || 'Tanda Publicitaria' : currentBlock?.title || 'Sin emisión seleccionada';
  const pgmSubtitle = interrupted
    ? `${interrupted.adPodName} · Spot ${interrupted.currentAdIndex + 1} de ${interrupted.adQueue.length}`
    : currentBlock?.subtitle || 'Selecciona un bloque de la escaleta para iniciar';

  const pgmElapsed = interrupted
    ? interrupted.currentAdElapsedSec
    : playout.elapsedSec;
  const pgmDuration = interrupted
    ? activeAd?.durationSec || 30
    : currentBlock?.durationSec || 1;
  const pgmRemaining = Math.max(0, pgmDuration - pgmElapsed);
  const pgmPercent = Math.min(100, Math.round((pgmElapsed / Math.max(1, pgmDuration)) * 100));

  const effectivePodId = selectedAdPodId || adPods[0]?.id || '';

  return (
    <div className="space-y-6">
      {/* Top Action Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div className="flex items-center gap-4">
          <div>
            <h1 className="font-display text-xl font-semibold text-white">
              Control Maestro de Emisión
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              {activeDay ? formatDateSpanish(activeDay.dateKey) : 'Sin fecha activa'} ·{' '}
              {activeDay?.blocks.length || 0} bloques programados
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
              <span
                className={`inline-block w-2 h-2 rounded-full shrink-0 ${LITURGICAL_DOT_CLASS[liturgical.color]}`}
                aria-hidden="true"
              />
              <span className="font-medium text-white">{liturgical.seasonLabel}</span>
              {liturgical.feastName && (
                <span className="text-amber-300 font-medium">· {liturgical.feastName}</span>
              )}
              <span className="text-slate-400">· {liturgical.rosaryMysteries}</span>
            </div>
          </div>
          {scheduleDays.length > 0 && (
            <select
              value={activeDay?.dateKey || ''}
              onChange={(e) => onSelectDateKey(e.target.value)}
              aria-label="Seleccionar día de emisión"
              className="bg-[#111827] border border-slate-700/80 text-slate-200 text-xs rounded-lg px-3 py-2 focus:outline-none focus:border-amber-500"
            >
              {scheduleDays.slice(0, 31).map((d) => (
                <option key={d.dateKey} value={d.dateKey}>
                  {d.dateKey} ({d.blocks.length} bloques)
                </option>
              ))}
            </select>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onToggleOverlay}
            className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              playout.overlayActive
                ? 'bg-amber-950/50 border-amber-600/70 text-amber-300'
                : 'bg-[#111827] border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Logo C{vmixConfig.overlayChannel}: {playout.overlayActive ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={onToggleAutoFollow}
            className={`px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
              playout.autoFollow
                ? 'bg-emerald-950/50 border-emerald-700/70 text-emerald-300'
                : 'bg-[#111827] border-slate-700 text-slate-400 hover:text-slate-200'
            }`}
          >
            Auto-Continuar: {playout.autoFollow ? 'Activo' : 'Manual'}
          </button>

          <button
            type="button"
            onClick={() => void runPreflightCheck()}
            disabled={preflightBusy}
            className="px-3.5 py-2 rounded-lg text-xs font-medium bg-[#111827] border border-slate-700 text-slate-300 hover:bg-slate-800 transition-colors flex items-center gap-1.5 whitespace-nowrap"
          >
            <FileSearch className="w-3.5 h-3.5 text-sky-400" />
            {preflightBusy ? 'Verificando...' : 'Verificar Archivos'}
          </button>

          <button
            type="button"
            onClick={onTriggerEmergency}
            className={`px-3.5 py-2 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 whitespace-nowrap ${
              playout.emergencyActive
                ? 'bg-red-700 border-red-500 text-white'
                : 'bg-[#111827] border-red-800/70 text-red-300 hover:bg-red-950/50'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Emergencia
          </button>

          <button
            type="button"
            onClick={() => setShowLogs((prev) => !prev)}
            className="px-3.5 py-2 rounded-lg text-xs font-medium bg-[#111827] border border-slate-700 text-slate-300 hover:bg-slate-800 transition-colors flex items-center gap-2 whitespace-nowrap"
          >
            <Terminal className="w-3.5 h-3.5" />
            Comandos vMix ({commandLogs.length})
          </button>

          {onOpenInstantDay && (
            <button
              type="button"
              onClick={onOpenInstantDay}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/50 text-emerald-300 transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Zap className="w-3.5 h-3.5" />
              En Hora Actual · Programar y Emitir
            </button>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {onStartBroadcast && (
              <button
                type="button"
                onClick={onStartBroadcast}
                disabled={playout.isRunning && !playout.emergencyActive}
                title="Enviar el video al aire en vMix"
                className="px-4 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white"
              >
                <Play className="w-3.5 h-3.5" />
                Iniciar Emisión
              </button>
            )}

            <button
              type="button"
              onClick={onTogglePlayPause}
              disabled={!playout.isRunning && !currentBlock && !playout.interruptedProgram}
              title={
                playout.isRunning
                  ? 'Pausar el video en vMix sin eliminarlo del aire'
                  : 'Reanudar el video en el tiempo exacto en el que va el playout'
              }
              className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap disabled:opacity-45 ${
                playout.isRunning
                  ? 'bg-amber-600 hover:bg-amber-500 text-white'
                  : 'bg-sky-600 hover:bg-sky-500 text-white'
              }`}
            >
              {playout.isRunning ? (
                <>
                  <Pause className="w-3.5 h-3.5" />
                  Pausar Emisión
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  Reanudar
                </>
              )}
            </button>

            {onStopBroadcast && (
              <button
                type="button"
                onClick={onStopBroadcast}
                disabled={!playout.isRunning && !currentBlock && !playout.interruptedProgram}
                title="Sacar el video del aire en vMix y detener la emisión"
                className="px-4 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap bg-red-600 hover:bg-red-500 disabled:opacity-45 text-white"
              >
                <Square className="w-3.5 h-3.5" />
                Detener Emisión
              </button>
            )}
          </div>
        </div>
      </div>

      {autoStartWaiting && (
        <div className="bg-amber-950/40 border border-amber-600/60 rounded-lg px-4 py-2.5 text-xs text-amber-200 flex items-center justify-between gap-3">
          <span>
            Auto-inicio armado: esperando que vMix responda en {vmixConfig.host}:{vmixConfig.port} para entrar automáticamente con la programación de hoy.
          </span>
          {onCancelAutoStart && (
            <button
              type="button"
              onClick={onCancelAutoStart}
              className="px-2.5 py-1 bg-amber-900/60 hover:bg-amber-800/70 rounded text-amber-100 font-medium whitespace-nowrap"
            >
              Cancelar espera
            </button>
          )}
        </div>
      )}

      {playout.lastError && (
        <div className="bg-red-950/40 border border-red-700/70 rounded-lg px-4 py-2.5 text-xs text-red-200 flex items-center justify-between gap-3">
          <span>Aviso vMix: {playout.lastError}</span>
        </div>
      )}

      {/* Background Independent Schedule Clock Panel */}
      {virtualNow && bgClockPrefs && onUpdateBgClockPrefs && onSyncToWallClockNow && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Clock className={`w-3.5 h-3.5 shrink-0 ${bgClockPrefs.enabled ? 'text-emerald-400' : 'text-slate-500'}`} />
              <span className="font-semibold text-white">
                Parrilla en Segundo Plano: {bgClockPrefs.enabled ? 'Activa' : 'Inactiva'}
              </span>
              <span className="font-mono text-slate-400 tabular-nums">
                ({virtualNow.wallTimeStr})
              </span>
              {!vmixConnected && vmixConfig.connectionMode !== 'simulator' && (
                <span className="text-amber-300 text-[11px]">
                  · vMix desconectado (0 órdenes enviadas)
                </span>
              )}
            </div>
            <div className="text-xs text-slate-300 truncate">
              {virtualNow.block ? (
                <>
                  Corresponde ahora:{' '}
                  <strong className="text-white font-medium">{virtualNow.block.title}</strong>{' '}
                  <span className="font-mono text-emerald-300 tabular-nums">
                    (+{secondsToTimecode(virtualNow.elapsedSec)})
                  </span>
                  {virtualNow.nextBlock && (
                    <span className="text-slate-400">
                      {' '}· Sigue {virtualNow.nextBlock.title} ({virtualNow.nextBlock.startTime.slice(0, 5)})
                    </span>
                  )}
                </>
              ) : virtualNow.isWaitingForFirst && virtualNow.nextBlock ? (
                <>
                  En espera del primer programa de hoy:{' '}
                  <strong className="text-white font-medium">{virtualNow.nextBlock.title}</strong> a las{' '}
                  <span className="font-mono text-amber-300">{virtualNow.nextBlock.startTime.slice(0, 5)}</span>
                </>
              ) : virtualNow.dayEnded ? (
                <span className="text-slate-400">La programación de hoy ya finalizó según la hora actual.</span>
              ) : (
                <span className="text-slate-400">No hay bloques programados para la fecha actual ({virtualNow.dateKey}).</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={bgClockPrefs.enabled}
                onChange={(e) => onUpdateBgClockPrefs({ enabled: e.target.checked })}
                className="accent-emerald-500 rounded"
              />
              Correr en fondo
            </label>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={bgClockPrefs.autoSyncOnReconnect}
                disabled={!bgClockPrefs.enabled}
                onChange={(e) => onUpdateBgClockPrefs({ autoSyncOnReconnect: e.target.checked })}
                className="accent-emerald-500 rounded disabled:opacity-40"
              />
              Entrar al reconectar vMix
            </label>
            <button
              type="button"
              disabled={!virtualNow.block}
              onClick={onSyncToWallClockNow}
              className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Zap className="w-3.5 h-3.5" />
              Entrar en Horario Actual
            </button>
          </div>
        </div>
      )}

      {preflightReport && (
        <div className={`rounded-xl border p-4 space-y-2 text-xs ${
          preflightReport.issues.length === 0
            ? 'bg-emerald-950/25 border-emerald-700/60 text-emerald-200'
            : 'bg-amber-950/25 border-amber-700/60 text-amber-100'
        }`}>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-semibold">
              {preflightReport.issues.length === 0 ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <span>
                Auditoría Pre-Emisión ({preflightReport.mode === 'desktop' ? 'Verificación real en disco' : 'Revisión de rutas en navegador'}):{' '}
                {preflightReport.okCount}/{preflightReport.checkedCount} listos
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPreflightReport(null)}
              className="text-slate-300 hover:text-white underline"
            >
              Cerrar
            </button>
          </div>
          {preflightReport.issues.length > 0 && (
            <div className="max-h-36 overflow-y-auto divide-y divide-amber-800/40 pt-1">
              {preflightReport.issues.map((iss, i) => (
                <div key={`${iss.path}_${i}`} className="py-1.5 flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-amber-300 shrink-0">{iss.time}</span>
                  <span className="text-white font-medium truncate flex-1">{iss.label}</span>
                  <span className="text-red-300 shrink-0">{iss.reason}</span>
                  <span className="font-mono text-[11px] text-slate-400 w-full truncate">{iss.path}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Dual Broadcast Monitors: PROGRAM (PGM) & PREVIEW / NEXT (PST) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* PGM Monitor */}
        <div className="lg:col-span-7 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5 text-xs font-medium">
              <span className={playout.isRunning ? 'text-red-400 font-semibold' : 'text-slate-400'}>
                PROGRAMA (AL AIRE)
              </span>
              <span className="text-slate-600">/</span>
              <span className="font-mono text-slate-400">
                Input:{' '}
                {interrupted
                  ? `Ad #${vmixConfig.adInputNumber}`
                  : currentBlock?.sourceType === 'live'
                  ? `LIVE:${currentBlock.liveInputRef || currentBlock.vmixInputName || '1'}`
                  : currentBlock?.vmixInputName || 'N/A'}
              </span>
            </div>
            <div className="font-mono text-xs text-slate-300 tabular-nums">
              Restante -{secondsToTimecode(pgmRemaining)}
            </div>
          </div>

          {/* Simulated Broadcast Video Frame */}
          <div className="relative aspect-video w-full bg-[#06080D] border border-slate-800/90 rounded-lg overflow-hidden flex flex-col justify-between p-5">
            {/* Subtle Broadcast Grid Overlay */}
            <div
              className="absolute inset-0 opacity-20 pointer-events-none"
              style={{
                backgroundImage:
                  'radial-gradient(circle at 50% 45%, rgba(217, 119, 6, 0.22), transparent 65%)',
              }}
            />

            <div className="relative z-10 flex items-center justify-between">
              <span
                className={`font-mono text-xs px-2.5 py-1 rounded ${
                  currentBlock?.sourceType === 'live' && !interrupted && !playout.emergencyActive
                    ? 'bg-red-600/80 text-white font-semibold'
                    : 'text-slate-300 bg-black/60'
                }`}
              >
                {playout.emergencyActive
                  ? 'EMERGENCIA EN BUCLE'
                  : interrupted
                  ? 'PAUSA PUBLICITARIA'
                  : currentBlock?.sourceType === 'live'
                  ? 'SEÑAL EN VIVO'
                  : currentBlock?.isFixedTime
                  ? 'HORARIO FIJO'
                  : 'PLAYOUT CONTINUO'}
              </span>
              <span className="font-mono text-xs text-amber-300 bg-black/60 px-2.5 py-1 rounded">
                HD 1080p · {vmixConfig.defaultTransition} {vmixConfig.transitionMs}ms
              </span>
            </div>

            <div className="relative z-10 space-y-1.5">
              <div className="text-xs text-slate-400 font-mono truncate">
                {interrupted
                  ? activeAd?.filePath
                  : currentBlock?.sourceType === 'live'
                  ? `Entrada directa vMix: ${currentBlock.liveInputRef || currentBlock.vmixInputName || '1'}`
                  : currentBlock?.filePath || 'Sin ruta de archivo'}
              </div>
              <h2 className="font-display text-2xl font-semibold text-white leading-tight text-balance">
                {pgmTitle}
              </h2>
              <p className="text-sm text-slate-300">{pgmSubtitle}</p>
            </div>

            <div className="relative z-10 flex items-end justify-between gap-4 pt-3 border-t border-white/10">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  Tiempo restante
                </div>
                <div className="font-mono text-3xl sm:text-4xl font-bold text-white tabular-nums leading-none mt-0.5">
                  -{secondsToTimecode(pgmRemaining)}
                </div>
              </div>
              <div className="text-right space-y-0.5">
                <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                  Transcurrido {secondsToTimecode(pgmElapsed)}
                </div>
                <div className="font-mono text-xs text-slate-300 tabular-nums">
                  Total {secondsToTimecode(pgmDuration)}
                </div>
              </div>
            </div>
          </div>

          {/* Scrub & Progress Bar */}
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={Math.max(1, pgmDuration)}
                value={pgmElapsed}
                disabled={Boolean(interrupted) || !currentBlock}
                onChange={(e) => onScrubPosition(Number(e.target.value))}
                aria-label="Posición de reproducción actual"
                className="w-full accent-amber-500 cursor-pointer disabled:opacity-50"
              />
              <span className="font-mono text-xs text-slate-400 w-10 text-right tabular-nums">
                {pgmPercent}%
              </span>
            </div>
          </div>
        </div>

        {/* Right Column: Commercial Break Interrupt/Resume + Next Up Preview */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          {/* Mid-Program Ad Insertion & Exact Resume Controller */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-amber-400" />
                <h3 className="font-display text-sm font-semibold text-white">
                  Publicidad en Medio de Programación
                </h3>
              </div>
              <span className="text-xs font-mono text-slate-400">
                Retorno -{vmixConfig.autoResumePrerollSec}s
              </span>
            </div>

            {interrupted ? (
              <div className="bg-[#0B0F17] border border-amber-700/60 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-amber-300 font-medium">
                    Programa Pausado en Memoria
                  </span>
                  <span className="font-mono text-white tabular-nums">
                    Retorno en {secondsToTimecode(interrupted.pausedAtSec)}
                  </span>
                </div>
                <div className="text-sm font-medium text-white truncate">
                  {interrupted.title}
                </div>
                <div className="text-xs text-slate-400">
                  Al finalizar la tanda ({interrupted.adQueue.length} elementos), vMix ejecutará{' '}
                  <span className="font-mono text-slate-200">SetPosition</span> y reanudará automáticamente.
                </div>

                {/* Ad Queue list */}
                <div className="space-y-1 pt-2 border-t border-slate-800">
                  {interrupted.adQueue.map((item, idx) => {
                    const isCurrent = idx === interrupted.currentAdIndex;
                    const isDone = idx < interrupted.currentAdIndex;
                    return (
                      <div
                        key={`${item.id}_${idx}`}
                        className={`flex items-center justify-between text-xs py-1 px-2 rounded ${
                          isCurrent
                            ? 'bg-amber-950/50 text-amber-200'
                            : isDone
                            ? 'text-slate-500 line-through'
                            : 'text-slate-300'
                        }`}
                      >
                        <span className="truncate">{item.title}</span>
                        <span className="font-mono tabular-nums ml-2 shrink-0">
                          {isCurrent
                            ? `${secondsToTimecode(Math.max(0, item.durationSec - interrupted.currentAdElapsedSec))}`
                            : `${item.durationSec}s`}
                        </span>
                      </div>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={onResumeProgram}
                  className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Retornar al Programa Ahora
                </button>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-slate-400 leading-relaxed">
                  Inserta una tanda comercial al instante o espera un corte programado. El sistema guarda el timecode exacto del programa actual y lo reanuda al terminar la publicidad.
                </p>
                <div className="flex items-center gap-2">
                  <select
                    value={effectivePodId}
                    onChange={(e) => setSelectedAdPodId(e.target.value)}
                    aria-label="Seleccionar tanda publicitaria"
                    className="flex-1 bg-[#0B0F17] border border-slate-700 text-slate-200 text-xs rounded-lg px-3 py-2.5 focus:outline-none focus:border-amber-500"
                  >
                    {adPods.map((pod) => (
                      <option key={pod.id} value={pod.id}>
                        {pod.name} ({pod.spotIds.length} spots)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!currentBlock || !effectivePodId}
                    onClick={() => onTriggerAdBreak(effectivePodId)}
                    className="px-4 py-2.5 bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-xs font-semibold rounded-lg transition-colors whitespace-nowrap"
                  >
                    Insertar Pausa Ahora
                  </button>
                </div>

                {currentBlock && currentBlock.adBreaks.length > 0 && (
                  <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                    <div className="text-[11px] text-slate-400">
                      Cortes automáticos programados en este bloque:
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono text-slate-300">
                      {currentBlock.adBreaks.map((cue, idx) => {
                        const wallSec = timecodeToSeconds(currentBlock.startTime) + cue.offsetSec;
                        const podName = adPods.find((p) => p.id === cue.adPodId)?.name || 'Tanda';
                        return (
                          <span key={cue.id} className="tabular-nums">
                            #{idx + 1} · {secondsToTimecode(wallSec)} (min {secondsToTimecode(cue.offsetSec)}) · {podName}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* PREVIEW / NEXT UP */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex-1 flex flex-col justify-between space-y-3">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="text-emerald-400 font-medium">
                SIGUIENTE EN ESCALETA (PST)
                {nextBlock && playout.preloadedBlockId === nextBlock.id && (
                  <span className="ml-2 text-[11px] font-mono text-sky-300">
                    · Pre-cargado en Preview
                  </span>
                )}
              </span>
              {nextBlock && (
                <span className="font-mono text-slate-400 tabular-nums">
                  Inicio {nextBlock.startTime}
                </span>
              )}
            </div>

            {nextBlock ? (
              <div className="space-y-3">
                <div className="space-y-1">
                  <div className="text-base font-display font-semibold text-white">
                    {nextBlock.title}
                  </div>
                  <div className="text-xs text-slate-400">
                    {nextBlock.subtitle} · {formatDurationCompact(nextBlock.durationSec)} ·{' '}
                    {nextBlock.isFixedTime ? 'Horario Fijo' : 'Secuencial'}
                  </div>
                </div>

                {activeDay && (() => {
                  const idx = activeDay.blocks.findIndex((b) => b.id === nextBlock.id);
                  const queue = idx >= 0 ? activeDay.blocks.slice(idx + 1, idx + 4) : [];
                  if (queue.length === 0) return null;
                  return (
                    <div className="border-t border-slate-800/80 pt-2 space-y-1.5">
                      <div className="text-[10px] uppercase tracking-wider text-slate-500">
                        Después en fila
                      </div>
                      {queue.map((qb) => (
                        <div
                          key={qb.id}
                          className="flex items-center justify-between gap-2 text-xs text-slate-300"
                        >
                          <span className="truncate">
                            <span className="font-mono text-slate-500 mr-2">
                              {qb.startTime.slice(0, 5)}
                            </span>
                            {qb.title}
                          </span>
                          <span className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                            {formatDurationCompact(qb.durationSec)}
                          </span>
                        </div>
                      ))}
                    </div>
                  );
                })()}

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => onTakeBlock(nextBlock)}
                    className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium rounded-lg transition-colors flex items-center gap-2 whitespace-nowrap"
                  >
                    <FastForward className="w-3.5 h-3.5 text-emerald-400" />
                    Enviar Siguiente Al Aire
                  </button>
                </div>
              </div>
            ) : (
              <div className="text-xs text-slate-500">
                Fin de la escaleta del día seleccionado.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Optional vMix API Command Log Drawer */}
      {showLogs && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-200">
              Registro de Comandos API vMix (HTTP Web Controller)
            </h3>
            <span className="text-xs font-mono text-slate-400">
              Modo: {vmixConfig.connectionMode}
            </span>
          </div>
          <div className="max-h-48 overflow-y-auto divide-y divide-slate-800/70 font-mono text-xs">
            {commandLogs.length === 0 ? (
              <div className="py-4 text-slate-500">
                Aún no se han enviado comandos a vMix en esta sesión.
              </div>
            ) : (
              commandLogs.map((log) => (
                <div key={log.id} className="py-2 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-slate-500 shrink-0 tabular-nums">{log.timestamp}</span>
                    <span className={log.ok ? 'text-emerald-400 shrink-0' : 'text-red-400 shrink-0'}>
                      {log.command}
                    </span>
                    <span className="text-slate-300 truncate">{log.params}</span>
                  </div>
                  <span className="text-slate-400 shrink-0 truncate max-w-xs">{log.detail}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Daily Rundown Table */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-white">
            Escaleta Activa del Día
          </h3>
          <span className="text-xs text-slate-400 font-mono tabular-nums">
            Total emitido:{' '}
            {activeDay
              ? formatDurationCompact(
                  activeDay.blocks.reduce(
                    (acc, b) =>
                      acc +
                      computeBlockTotalDurationWithAds(
                        b,
                        new Map(adPods.map((p) => [p.id, p])),
                        new Map(mediaItems.map((m) => [m.id, m]))
                      ),
                    0
                  )
                )
              : '0s'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="py-2.5 px-4">Inicio → Fin</th>
                <th className="py-2.5 px-4">Regla</th>
                <th className="py-2.5 px-4">Programa / Bloque</th>
                <th className="py-2.5 px-4">Input vMix</th>
                <th className="py-2.5 px-4 text-right">Cortes Pub.</th>
                <th className="py-2.5 px-4 text-right">Duración Total</th>
                <th className="py-2.5 px-4 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-xs">
              {!activeDay || activeDay.blocks.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-500 space-y-3">
                    <div>
                      No hay bloques programados para este día. Usa el Generador o programa ahora mismo hasta el cierre.
                    </div>
                    {onOpenInstantDay && (
                      <button
                        type="button"
                        onClick={onOpenInstantDay}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg"
                      >
                        <Zap className="w-3.5 h-3.5" />
                        En Hora Actual: Programar y Enviar a vMix
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                activeDay.blocks.map((blk) => {
                  const isActive = currentBlock?.id === blk.id;
                  const podMap = new Map(adPods.map((p) => [p.id, p]));
                  const medMap = new Map(mediaItems.map((m) => [m.id, m]));
                  const endWithAds = computeBlockEndTimeWithAds(blk, podMap, medMap);
                  const totalWithAds = computeBlockTotalDurationWithAds(blk, podMap, medMap);
                  return (
                    <tr
                      key={blk.id}
                      className={`transition-colors ${
                        isActive ? 'bg-amber-950/25' : 'hover:bg-slate-800/35'
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono text-slate-200 tabular-nums whitespace-nowrap">
                        {blk.startTime} <span className="text-slate-500">→</span> {endWithAds}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        {blk.isFixedTime ? (
                          <span className="inline-flex items-center gap-1.5 text-amber-400 font-medium">
                            <Lock className="w-3 h-3" />
                            Fijo
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 text-slate-400">
                            <Clock className="w-3 h-3" />
                            Secuencial
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4">
                        <div className="font-medium text-slate-100">{blk.title}</div>
                        <div className="text-slate-400 text-[11px]">{blk.subtitle}</div>
                      </td>
                      <td className="py-2.5 px-4 font-mono text-slate-400 whitespace-nowrap">
                        {blk.vmixInputName || 'Auto'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-slate-300 tabular-nums">
                        {blk.adBreaks.length > 0 ? (
                          <div>
                            <div>{blk.adBreaks.length} cortes</div>
                            <div className="text-[10px] text-amber-400/90">
                              {blk.adBreaks
                                .map((c) =>
                                  secondsToTimecode(timecodeToSeconds(blk.startTime) + c.offsetSec).slice(0, 5)
                                )
                                .join(' · ')}
                            </div>
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                        {secondsToTimecode(totalWithAds)}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => onTakeBlock(blk)}
                          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
                            isActive
                              ? 'bg-red-600/90 text-white'
                              : 'bg-slate-800 hover:bg-slate-700 text-slate-200'
                          }`}
                        >
                          {isActive ? 'Al Aire' : 'Emitir'}
                          {!isActive && <ArrowRight className="w-3 h-3" />}
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
