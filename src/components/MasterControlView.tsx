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
  Shield,
  ShieldAlert,
  Square,
  Terminal,
  Trash2,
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
  getBroadcastDateKey,
  secondsToTimecode,
  timecodeToSeconds,
} from '../utils/timecode';
import { getLiturgicalDayInfo, LiturgicalColorId } from '../utils/liturgicalCalendar';
import { loadV3Settings } from '../utils/v3WorkspacePrefs';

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
  onToggleLiveHold?: () => void;
  onConfirmPendingFixed?: () => void;
  onDismissPendingFixed?: () => void;
  onDeleteDay?: (dateKey: string) => void;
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
  onToggleLiveHold,
  onConfirmPendingFixed,
  onDismissPendingFixed,
  onDeleteDay,
}) => {
  const [selectedAdPodId, setSelectedAdPodId] = useState<string>(adPods[0]?.id || '');
  const [showLogs, setShowLogs] = useState(false);
  const [confirmDeleteDayKey, setConfirmDeleteDayKey] = useState<string | null>(null);
  const [preflightBusy, setPreflightBusy] = useState(false);
  const [preflightReport, setPreflightReport] = useState<PreflightReport | null>(null);

  const dayStartHour = loadV3Settings().broadcastDayStartHour;
  const liturgical = getLiturgicalDayInfo(
    activeDay?.dateKey || getBroadcastDateKey(new Date(), dayStartHour)
  );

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
    <div className="space-y-5">
      {/* Top Action Strip */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-white/[0.07]">
        <div className="flex flex-wrap items-center gap-4 min-w-0">
          <div className="min-w-0">
            <h1 className="font-display text-[22px] font-semibold tracking-tight text-white">
              Control Maestro
            </h1>
            <p className="text-xs text-slate-400 mt-0.5">
              {activeDay ? formatDateSpanish(activeDay.dateKey) : 'Sin fecha activa'} ·{' '}
              {activeDay?.blocks.length || 0} bloques programados
            </p>
            <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
              <span
                className={`inline-block w-1.5 h-1.5 rounded-full shrink-0 ${LITURGICAL_DOT_CLASS[liturgical.color]}`}
                aria-hidden="true"
              />
              <span className="font-medium text-slate-200">{liturgical.seasonLabel}</span>
              {liturgical.feastName && (
                <span className="text-amber-300 font-medium">· {liturgical.feastName}</span>
              )}
              <span>· {liturgical.rosaryMysteries}</span>
            </div>
          </div>
          {scheduleDays.length > 0 && (
            <div className="flex items-center gap-2">
              <select
                value={activeDay?.dateKey || ''}
                onChange={(e) => {
                  setConfirmDeleteDayKey(null);
                  onSelectDateKey(e.target.value);
                }}
                aria-label="Seleccionar día de emisión"
                className="bg-[#101218] border border-white/[0.1] text-slate-200 text-xs rounded-lg px-3 py-2 focus:outline-none focus:border-amber-500"
              >
                {scheduleDays.map((d) => (
                  <option key={d.dateKey} value={d.dateKey}>
                    {d.dateKey} ({d.blocks.length} bloques)
                  </option>
                ))}
              </select>
              {activeDay && onDeleteDay && (
                confirmDeleteDayKey === activeDay.dateKey ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onDeleteDay(activeDay.dateKey);
                        setConfirmDeleteDayKey(null);
                      }}
                      className="px-2.5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold whitespace-nowrap shrink-0"
                    >
                      ¿Borrar día?
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteDayKey(null)}
                      className="px-2 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-300 text-xs whitespace-nowrap shrink-0"
                    >
                      No
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteDayKey(activeDay.dateKey)}
                    title={`Eliminar parrilla del ${activeDay.dateKey}`}
                    aria-label={`Eliminar parrilla del ${activeDay.dateKey}`}
                    className="p-2 rounded-lg bg-[#101218] hover:bg-rose-950/50 border border-white/[0.08] hover:border-rose-500/40 text-slate-400 hover:text-rose-300 transition-colors shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onToggleOverlay}
            className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              playout.overlayActive
                ? 'bg-amber-950/40 border-amber-500/50 text-amber-300'
                : 'bg-[#101218] border-white/[0.08] text-slate-300 hover:bg-white/[0.05] hover:text-white'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            Logo C{vmixConfig.overlayChannel}: {playout.overlayActive ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={onToggleAutoFollow}
            className={`px-3 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
              playout.autoFollow
                ? 'bg-emerald-950/40 border-emerald-500/40 text-emerald-300'
                : 'bg-[#101218] border-white/[0.08] text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
            }`}
          >
            Auto-Continuar: {playout.autoFollow ? 'Activo' : 'Manual'}
          </button>

          {(currentBlock?.sourceType === 'live' || playout.liveHoldActive) && onToggleLiveHold && (
            <button
              type="button"
              onClick={onToggleLiveHold}
              title="Impide que un programa fijo corte automáticamente la señal en vivo actual"
              className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                playout.liveHoldActive
                  ? 'bg-rose-950/60 border-rose-500/60 text-rose-200'
                  : 'bg-[#101218] border-white/[0.08] text-slate-300 hover:bg-white/[0.05]'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              {playout.liveHoldActive ? 'En Vivo Protegido' : 'Proteger En Vivo'}
            </button>
          )}

          <button
            type="button"
            onClick={() => void runPreflightCheck()}
            disabled={preflightBusy}
            className="px-3 py-2 rounded-lg text-xs font-medium bg-[#101218] border border-white/[0.08] text-slate-300 hover:bg-white/[0.05] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <FileSearch className="w-3.5 h-3.5 text-sky-400" />
            {preflightBusy ? 'Verificando...' : 'Verificar Archivos'}
          </button>

          <button
            type="button"
            onClick={onTriggerEmergency}
            className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              playout.emergencyActive
                ? 'bg-rose-600 border-rose-500 text-white'
                : 'bg-[#101218] border-rose-500/35 text-rose-300 hover:bg-rose-950/40'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            Emergencia
          </button>

          <button
            type="button"
            onClick={() => setShowLogs((prev) => !prev)}
            className="px-3 py-2 rounded-lg text-xs font-medium bg-[#101218] border border-white/[0.08] text-slate-300 hover:bg-white/[0.05] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Terminal className="w-3.5 h-3.5" />
            vMix ({commandLogs.length})
          </button>

          {onOpenInstantDay && (
            <button
              type="button"
              onClick={onOpenInstantDay}
              className="px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-950/40 hover:bg-emerald-900/50 border border-emerald-500/40 text-emerald-300 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Zap className="w-3.5 h-3.5" />
              En Hora Actual
            </button>
          )}
        </div>
      </div>

      {/* Transport Deck */}
      <div className="bg-[#101218] border border-white/[0.07] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
          <span
            className={`font-mono text-[11px] font-semibold uppercase tracking-[0.12em] ${
              playout.emergencyActive
                ? 'text-rose-400'
                : playout.isRunning
                ? interrupted
                  ? 'text-amber-400'
                  : 'text-rose-400'
                : 'text-slate-400'
            }`}
          >
            {playout.emergencyActive
              ? 'EMERGENCIA'
              : playout.isRunning
              ? interrupted
                ? 'TANDA AL AIRE'
                : currentBlock?.sourceType === 'live'
                ? 'EN VIVO'
                : 'ON AIR'
              : 'EN ESPERA'}
          </span>
          <span className="text-slate-700">·</span>
          <span className="font-mono text-slate-300">
            {vmixConfig.connectionMode === 'simulator'
              ? 'Simulador local'
              : vmixConnected
              ? `vMix ${vmixConfig.host}:${vmixConfig.port}`
              : 'vMix sin enlace'}
          </span>
          <span className="text-slate-700">·</span>
          <span className="font-mono text-slate-400">
            {vmixConfig.defaultTransition} {vmixConfig.transitionMs}ms
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onStartBroadcast && (
            <button
              type="button"
              onClick={onStartBroadcast}
              disabled={playout.isRunning && !playout.emergencyActive}
              title="Entrar al aire en vMix en el minuto exacto de la parrilla en segundo plano"
              className="px-4 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white"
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
            className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-40 ${
              playout.isRunning
                ? 'bg-amber-600 hover:bg-amber-500 text-white'
                : 'bg-sky-600 hover:bg-sky-500 text-white'
            }`}
          >
            {playout.isRunning ? (
              <>
                <Pause className="w-3.5 h-3.5" />
                Pausar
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
              className="px-4 py-2 rounded-lg text-xs font-semibold transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white"
            >
              <Square className="w-3.5 h-3.5" />
              Detener
            </button>
          )}
        </div>
      </div>

      {/* Live Silence Guard Notice */}
      {playout.isRunning && !interrupted && currentBlock?.sourceType === 'live' && (
        <div className="bg-emerald-950/30 border border-emerald-500/35 rounded-xl px-4 py-2.5 text-xs text-emerald-200 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Shield className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>
              <strong className="font-semibold text-white">Modo En Vivo silencioso activo:</strong>{' '}
              toda interacción y consulta automática con vMix está detenida (sin títulos, precargas ni sondeo) para no afectar tu transmisión en vivo.
            </span>
          </div>
        </div>
      )}

      {/* Signal QC Alert Banner */}
      {playout.qcAlert && (
        <div className="bg-rose-950/45 border border-rose-500/50 rounded-xl px-4 py-3 text-xs text-rose-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
            <span>
              <strong className="font-semibold text-white">Alerta de Señal (QC):</strong>{' '}
              {playout.qcAlert}
            </span>
          </div>
          <span className="font-mono text-[11px] text-rose-300 shrink-0">Revisar vMix</span>
        </div>
      )}

      {/* Protected Live Broadcast Confirmation Prompt */}
      {playout.pendingFixedBlock && (
        <div className="bg-amber-950/40 border border-amber-500/50 rounded-xl px-4 py-3 text-xs text-amber-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            <Shield className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <strong className="font-semibold text-white">En Vivo protegido:</strong> el bloque fijo{' '}
              <strong className="text-amber-200">{playout.pendingFixedBlock.title}</strong> ({playout.pendingFixedBlock.startTime}) está listo para entrar.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onDismissPendingFixed && (
              <button
                type="button"
                onClick={onDismissPendingFixed}
                className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-slate-200 font-medium whitespace-nowrap shrink-0"
              >
                Mantener En Vivo
              </button>
            )}
            {onConfirmPendingFixed && (
              <button
                type="button"
                onClick={onConfirmPendingFixed}
                className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold whitespace-nowrap shrink-0"
              >
                Cortar Ahora
              </button>
            )}
          </div>
        </div>
      )}

      {autoStartWaiting && (
        <div className="bg-amber-950/35 border border-amber-500/40 rounded-xl px-4 py-2.5 text-xs text-amber-200 flex items-center justify-between gap-3">
          <span>
            Auto-inicio armado: esperando que vMix responda en {vmixConfig.host}:{vmixConfig.port} para entrar automáticamente con la programación de hoy.
          </span>
          {onCancelAutoStart && (
            <button
              type="button"
              onClick={onCancelAutoStart}
              className="px-2.5 py-1 bg-amber-900/50 hover:bg-amber-800/70 rounded text-amber-100 font-medium whitespace-nowrap shrink-0"
            >
              Cancelar espera
            </button>
          )}
        </div>
      )}

      {playout.lastError && (
        <div className="bg-rose-950/35 border border-rose-500/40 rounded-xl px-4 py-2.5 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>Aviso vMix: {playout.lastError}</span>
        </div>
      )}

      {/* Background Independent Schedule Clock Panel */}
      {virtualNow && bgClockPrefs && onUpdateBgClockPrefs && onSyncToWallClockNow && (
        <div className="bg-[#101218] border border-white/[0.07] rounded-xl px-4 py-3.5 flex flex-wrap items-center justify-between gap-4">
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
        <div className="lg:col-span-7 bg-[#101218] border border-white/[0.07] rounded-xl p-5 flex flex-col justify-between space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 text-xs font-medium min-w-0">
              <span
                className={`flex items-center gap-1.5 font-semibold tracking-wide shrink-0 ${
                  playout.isRunning
                    ? interrupted
                      ? 'text-amber-400'
                      : 'text-rose-400'
                    : 'text-slate-400'
                }`}
              >
                <span
                  className={`inline-block w-2 h-2 rounded-full ${
                    playout.isRunning
                      ? interrupted
                        ? 'bg-amber-400'
                        : 'bg-rose-500 animate-pulse'
                      : 'bg-slate-600'
                  }`}
                />
                PGM · PROGRAMA
              </span>
              <span className="text-slate-700">/</span>
              <span className="font-mono text-slate-400 truncate">
                Input{' '}
                {interrupted
                  ? `Ad #${vmixConfig.adInputNumber}`
                  : currentBlock?.sourceType === 'live'
                  ? `LIVE:${currentBlock.liveInputRef || currentBlock.vmixInputName || '1'}`
                  : currentBlock?.vmixInputName || 'Auto'}
              </span>
            </div>
            <div className="font-mono text-xs text-slate-300 tabular-nums shrink-0">
              -{secondsToTimecode(pgmRemaining)}
            </div>
          </div>

          {/* MCR Video Frame with Safe-Area Reticle */}
          <div className="mcr-reticle relative aspect-video w-full bg-[#07080B] border border-white/[0.08] rounded-lg overflow-hidden flex flex-col justify-between p-6">
            <div
              className="absolute inset-0 opacity-30 pointer-events-none"
              style={{
                backgroundImage: playout.isRunning
                  ? interrupted
                    ? 'radial-gradient(circle at 50% 42%, rgba(217, 119, 6, 0.22), transparent 62%)'
                    : 'radial-gradient(circle at 50% 42%, rgba(225, 29, 72, 0.16), transparent 62%)'
                  : 'radial-gradient(circle at 50% 42%, rgba(148, 163, 184, 0.08), transparent 62%)',
              }}
            />

            <div className="relative z-10 flex items-center justify-between gap-2">
              <span
                className={`font-mono text-[11px] uppercase tracking-[0.12em] font-semibold ${
                  playout.emergencyActive || (currentBlock?.sourceType === 'live' && !interrupted)
                    ? 'text-rose-400'
                    : interrupted
                    ? 'text-amber-300'
                    : 'text-slate-300'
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
              <span className="font-mono text-[11px] text-slate-400">
                1080p · {vmixConfig.defaultTransition} {vmixConfig.transitionMs}ms
              </span>
            </div>

            <div className="relative z-10 space-y-1.5">
              <div className="text-[11px] text-slate-500 font-mono truncate">
                {interrupted
                  ? activeAd?.filePath
                  : currentBlock?.sourceType === 'live'
                  ? `Entrada directa vMix: ${currentBlock.liveInputRef || currentBlock.vmixInputName || '1'}`
                  : currentBlock?.filePath || 'Sin ruta de archivo'}
              </div>
              <h2 className="font-display text-2xl sm:text-[26px] font-semibold text-white leading-tight text-balance">
                {pgmTitle}
              </h2>
              <p className="text-sm text-slate-300">{pgmSubtitle}</p>
            </div>

            <div className="relative z-10 flex items-end justify-between gap-4 pt-3 border-t border-white/[0.08]">
              <div>
                <div className="text-[10px] uppercase tracking-[0.14em] text-slate-500">
                  Tiempo restante
                </div>
                <div className="font-mono text-3xl sm:text-4xl font-bold text-white tabular-nums leading-none mt-1">
                  -{secondsToTimecode(pgmRemaining)}
                </div>
              </div>
              <div className="text-right space-y-0.5">
                <div className="text-[11px] text-slate-400 font-mono tabular-nums">
                  {secondsToTimecode(pgmElapsed)} transcurrido
                </div>
                <div className="font-mono text-xs text-slate-500 tabular-nums">
                  Total {secondsToTimecode(pgmDuration)}
                </div>
              </div>
            </div>
          </div>

          {/* Scrub & Progress Bar */}
          <div className="space-y-1.5">
            <div className="flex items-center gap-3">
              <input
                type="range"
                min={0}
                max={Math.max(1, pgmDuration)}
                value={pgmElapsed}
                disabled={Boolean(interrupted) || !currentBlock}
                onChange={(e) => onScrubPosition(Number(e.target.value))}
                aria-label="Posición de reproducción actual"
                className="w-full accent-amber-500 cursor-pointer disabled:opacity-45"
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
          <div className="bg-[#101218] border border-white/[0.07] rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-amber-400" />
                <h3 className="font-display text-sm font-semibold text-white">
                  Publicidad en Medio de Programación
                </h3>
              </div>
              <span className="text-xs font-mono text-slate-500">
                Retorno -{vmixConfig.autoResumePrerollSec}s
              </span>
            </div>

            {interrupted ? (
              <div className="bg-[#090A0D] border border-amber-500/40 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-amber-300 font-medium">
                    Programa Pausado en Memoria
                  </span>
                  <span className="font-mono text-white tabular-nums">
                    Retorno {secondsToTimecode(interrupted.pausedAtSec)}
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
                      Cortes automáticos programados en este bloque
                      {currentBlock.adCueEstimated && (
                        <span className="text-amber-400/90"> (intervalo estimado)</span>
                      )}:
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs font-mono text-slate-300">
                      {currentBlock.adBreaks.map((cue, idx) => {
                        const wallSec = timecodeToSeconds(currentBlock.startTime) + cue.offsetSec;
                        const podName = adPods.find((p) => p.id === cue.adPodId)?.name || 'Tanda';
                        const isPreloaded = playout.preloadedAdBreakId === cue.id;
                        return (
                          <span key={cue.id} className="tabular-nums">
                            #{idx + 1} · {secondsToTimecode(wallSec)} (min {secondsToTimecode(cue.offsetSec)}) · {podName}
                            {isPreloaded && (
                              <span className="text-sky-400 ml-1">· Pre-cargada</span>
                            )}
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
          <div className="bg-[#101218] border border-white/[0.07] rounded-xl p-5 flex-1 flex flex-col justify-between space-y-3">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="text-emerald-400 font-medium">
                PST · SIGUIENTE EN ESCALETA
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
        <div className="bg-[#101218] border border-white/[0.07] rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-200">
              Registro de Comandos API vMix (HTTP Web Controller)
            </h3>
            <span className="text-xs font-mono text-slate-400">
              Modo: {vmixConfig.connectionMode}
            </span>
          </div>
          <div className="max-h-48 overflow-y-auto divide-y divide-white/[0.05] font-mono text-xs">
            {commandLogs.length === 0 ? (
              <div className="py-4 text-slate-500">
                Aún no se han enviado comandos a vMix en esta sesión.
              </div>
            ) : (
              commandLogs.map((log) => (
                <div key={log.id} className="py-2 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-slate-500 shrink-0 tabular-nums">{log.timestamp}</span>
                    <span className={log.ok ? 'text-emerald-400 shrink-0' : 'text-rose-400 shrink-0'}>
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
      <div className="bg-[#101218] border border-white/[0.07] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-white/[0.07] flex items-center justify-between">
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
              <tr className="border-b border-white/[0.07] text-[11px] font-medium text-slate-500">
                <th className="py-2.5 px-4">Inicio → Fin</th>
                <th className="py-2.5 px-4">Regla</th>
                <th className="py-2.5 px-4">Programa / Bloque</th>
                <th className="py-2.5 px-4">Input vMix</th>
                <th className="py-2.5 px-4 text-right">Cortes Pub.</th>
                <th className="py-2.5 px-4 text-right">Duración Total</th>
                <th className="py-2.5 px-4 text-right">Acción</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05] text-xs">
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
                        isActive ? 'bg-rose-950/20' : 'hover:bg-white/[0.025]'
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono text-slate-200 tabular-nums whitespace-nowrap">
                        {blk.startTime} <span className="text-slate-600">→</span> {endWithAds}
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
                        <div className="text-slate-500 text-[11px]">{blk.subtitle}</div>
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
                          className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                            isActive
                              ? 'bg-rose-600 text-white'
                              : 'bg-white/[0.06] hover:bg-white/[0.11] text-slate-200'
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
