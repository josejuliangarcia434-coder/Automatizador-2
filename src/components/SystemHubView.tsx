import React, { useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  FolderSearch,
  HardDrive,
  History,
  KeyRound,
  Layers,
  Lock,
  Monitor,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Trash2,
  Undo2,
  AlertTriangle,
} from 'lucide-react';
import { MediaItem, Series } from '../types/broadcast';
import {
  ActivityEntry,
  AudioCategoryPresets,
  clearActivityLog,
  clearAdminPin,
  clearAllTrash,
  DiskCheckItem,
  hasAdminPin,
  loadActivityLog,
  loadTrashEntries,
  loadV3Settings,
  OverlayAutoRules,
  removeTrashEntry,
  setAdminPin,
  TrashEntry,
  updateAudioCategoryPresets,
  updateBroadcastDayStartHour,
  updateOverlayRules,
  verifyWorkspaceFilesOnDisk,
} from '../utils/v3WorkspacePrefs';

interface SystemHubViewProps {
  mediaItems: MediaItem[];
  seriesList: Series[];
  onRestoreTrashEntry: (entry: TrashEntry) => Promise<void>;
  onRelinkMediaPath: (mediaId: string, newPath: string, newDurationSec?: number) => Promise<void>;
  onRelinkSeriesEpisodePath: (
    seriesId: string,
    episodeId: string,
    newPath: string,
    newDurationSec?: number
  ) => Promise<void>;
  onPinChanged?: () => void;
  onOperationalPrefsChanged?: () => void;
}

const KIND_LABELS: Record<TrashEntry['kind'], string> = {
  media: 'Video / Audio',
  playlist: 'Playlist',
  adPod: 'Tanda Publicitaria',
  series: 'Serie',
  dayTemplate: 'Plantilla',
  scheduleDay: 'Parrilla',
};

function formatRelativeTime(tsMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 60) return 'hace unos segundos';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `hace ${min} min`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `hace ${hr} h`;
  const days = Math.floor(hr / 24);
  return `hace ${days} día${days === 1 ? '' : 's'}`;
}

export const SystemHubView: React.FC<SystemHubViewProps> = ({
  mediaItems,
  seriesList,
  onRestoreTrashEntry,
  onRelinkMediaPath,
  onRelinkSeriesEpisodePath,
  onPinChanged,
  onOperationalPrefsChanged,
}) => {
  const [subTab, setSubTab] = useState<'broadcast' | 'disk' | 'trash' | 'overlays' | 'pin' | 'activity'>('broadcast');
  const [notice, setNotice] = useState<string | null>(null);

  // Broadcast Day & Audio Presets
  const [dayStartHour, setDayStartHour] = useState<number>(() => loadV3Settings().broadcastDayStartHour);
  const [audioPresets, setAudioPresets] = useState<AudioCategoryPresets>(
    () => loadV3Settings().audioCategoryPresets
  );

  // Disk checker
  const [diskBusy, setDiskBusy] = useState(false);
  const [diskMode, setDiskMode] = useState<'desktop' | 'web' | null>(null);
  const [diskItems, setDiskItems] = useState<DiskCheckItem[] | null>(null);
  const [showOnlyMissing, setShowOnlyMissing] = useState(true);

  // Recycle bin
  const [trash, setTrash] = useState<TrashEntry[]>(() => loadTrashEntries());
  const [confirmClearTrash, setConfirmClearTrash] = useState(false);

  // Overlay rules
  const [overlayRules, setOverlayRules] = useState<OverlayAutoRules>(
    () => loadV3Settings().overlayRules
  );

  // PIN
  const [pinEnabled, setPinEnabled] = useState<boolean>(() => hasAdminPin());
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  // Activity log
  const [activity, setActivity] = useState<ActivityEntry[]>(() => loadActivityLog());
  const [activityFilter, setActivityFilter] = useState<'all' | 'PC' | 'Móvil'>('all');

  const missingDiskItems = useMemo(
    () => (diskItems || []).filter((i) => !i.exists),
    [diskItems]
  );

  const visibleDiskItems = useMemo(() => {
    const base = diskItems || [];
    return showOnlyMissing ? base.filter((i) => !i.exists) : base;
  }, [diskItems, showOnlyMissing]);

  const filteredActivity = useMemo(
    () =>
      activityFilter === 'all' ? activity : activity.filter((a) => a.source === activityFilter),
    [activity, activityFilter]
  );

  const handleRunDiskCheck = async () => {
    setDiskBusy(true);
    try {
      const res = await verifyWorkspaceFilesOnDisk(mediaItems, seriesList);
      setDiskMode(res.mode);
      setDiskItems(res.items);
      const missingCount = res.items.filter((i) => !i.exists).length;
      setNotice(
        missingCount === 0
          ? `Verificación lista: todos los archivos (${res.items.length}) tienen rutas válidas.`
          : `Se detectaron ${missingCount} archivo(s) con ruta faltante o no encontrada.`
      );
    } finally {
      setDiskBusy(false);
    }
  };

  const handleRelink = async (item: DiskCheckItem) => {
    const desktop = (
      window as unknown as {
        canalflowDesktop?: {
          pickVideoFiles?: () => Promise<
            { name: string; filePath: string; durationSec?: number }[]
          >;
        };
      }
    ).canalflowDesktop;

    let chosenPath = '';
    let chosenDur: number | undefined;
    if (desktop?.pickVideoFiles) {
      const picked = await desktop.pickVideoFiles();
      if (!picked || picked.length === 0) return;
      chosenPath = picked[0].filePath;
      chosenDur = picked[0].durationSec;
    } else {
      const manual = window.prompt('Pega la nueva ruta completa del archivo en la PC:', item.filePath);
      if (!manual || !manual.trim()) return;
      chosenPath = manual.trim();
    }

    if (item.kind === 'media') {
      await onRelinkMediaPath(item.id, chosenPath, chosenDur);
    } else if (item.seriesId && item.episodeId) {
      await onRelinkSeriesEpisodePath(item.seriesId, item.episodeId, chosenPath, chosenDur);
    }

    setDiskItems((prev) =>
      prev
        ? prev.map((it) =>
            it.id === item.id ? { ...it, filePath: chosenPath, exists: true } : it
          )
        : prev
    );
    setNotice(`Archivo reubicado: "${item.label}".`);
  };

  const handleRestore = async (entry: TrashEntry) => {
    await onRestoreTrashEntry(entry);
    const updated = removeTrashEntry(entry.trashId);
    setTrash(updated);
    setActivity(loadActivityLog());
    setNotice(`Restaurado: ${entry.title} (${KIND_LABELS[entry.kind]}).`);
  };

  const handleToggleOverlayRule = (key: keyof OverlayAutoRules) => {
    const next = updateOverlayRules({ [key]: !overlayRules[key] }).overlayRules;
    setOverlayRules(next);
    onOperationalPrefsChanged?.();
    setNotice('Regla automática de logo guardada y sincronizada.');
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    if (!/^\d{4,6}$/.test(newPin.trim())) {
      setPinError('El PIN debe tener entre 4 y 6 dígitos numéricos.');
      return;
    }
    if (newPin.trim() !== confirmPin.trim()) {
      setPinError('Los PIN no coinciden.');
      return;
    }
    await setAdminPin(newPin.trim());
    setPinEnabled(true);
    setNewPin('');
    setConfirmPin('');
    onPinChanged?.();
    setNotice('PIN de administrador configurado. Se pedirá al desbloquear la cabina.');
  };

  const handleRemovePin = () => {
    clearAdminPin();
    setPinEnabled(false);
    setPinError(null);
    onPinChanged?.();
    setNotice('PIN de administrador desactivado.');
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0" />
            <h1 className="font-display text-xl font-bold text-white">Sistema v3</h1>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">
            Verificador real de rutas en disco, papelera de reciclaje (7 días), automatización de
            logo por bloque, PIN de cabina e historial de cambios PC vs. Móvil.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'broadcast', label: 'Jornada y Audio', icon: Activity },
              { id: 'disk', label: 'Archivos PC', icon: HardDrive },
              { id: 'trash', label: `Papelera (${trash.length})`, icon: Undo2 },
              { id: 'overlays', label: 'Logo Auto', icon: Layers },
              { id: 'pin', label: 'PIN Cabina', icon: KeyRound },
              { id: 'activity', label: 'Actividad', icon: History },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSubTab(t.id);
                  if (t.id === 'trash') setTrash(loadTrashEntries());
                  if (t.id === 'activity') setActivity(loadActivityLog());
                }}
                className={`px-3 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors border ${
                  active
                    ? 'bg-amber-600/20 border-amber-500/60 text-amber-200'
                    : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {notice && (
        <div className="bg-emerald-950/40 border border-emerald-700/70 rounded-lg px-4 py-2.5 text-xs text-emerald-200 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="underline shrink-0">
            Cerrar
          </button>
        </div>
      )}

      {/* 0. Broadcast Day Rollover & Audio Category Presets (Synced PC <-> Mobile) */}
      {subTab === 'broadcast' && (
        <section className="bg-[#101218] border border-white/[0.07] rounded-xl p-5 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 pb-4 border-b border-white/[0.07]">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Jornada de emisión y balance de audio
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Sincronizado en la nube entre PC y Móvil. Permite cruzar medianoche sin cortar programas nocturnos.
              </p>
            </div>
            <span className="text-[11px] font-mono text-emerald-400 shrink-0">
              Nube PC ↔ Móvil
            </span>
          </div>

          <div className="space-y-2 max-w-md">
            <label className="text-xs font-medium text-slate-200 block">
              Hora de inicio del día de emisión
            </label>
            <select
              value={dayStartHour}
              onChange={(e) => {
                const h = Number(e.target.value) || 0;
                setDayStartHour(h);
                updateBroadcastDayStartHour(h);
                onOperationalPrefsChanged?.();
                setNotice(`Día de emisión configurado para iniciar a las ${String(h).padStart(2, '0')}:00.`);
              }}
              className="w-full bg-[#090A0D] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white"
            >
              {[0, 3, 4, 5, 6, 7, 8].map((h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00 — {String((h + 23) % 24).padStart(2, '0')}:59
                  {h === 5 ? ' (Recomendado TV)' : h === 0 ? ' (Medianoche)' : ''}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500">
              Los programas emitidos después de medianoche y antes de esta hora siguen perteneciendo a la jornada anterior.
            </p>
          </div>

          <div className="space-y-3 pt-2 border-t border-white/[0.07]">
            <div>
              <h3 className="text-xs font-semibold text-white">
                Balance de audio por categoría (0–100% en vMix)
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Ajuste automático de nivel al enviar cada tipo de contenido al aire (evita comerciales más altos que el programa).
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {(
                [
                  { key: 'program', label: 'Programas / Series' },
                  { key: 'movie', label: 'Películas' },
                  { key: 'ad', label: 'Publicidad / Spots' },
                  { key: 'bumper', label: 'Cortos / Relleno' },
                  { key: 'live', label: 'Señal En Vivo' },
                ] as const
              ).map((item) => (
                <div
                  key={item.key}
                  className="bg-[#090A0D] border border-white/[0.07] rounded-lg p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-200 font-medium">{item.label}</span>
                    <span className="font-mono text-amber-400 tabular-nums">
                      {audioPresets[item.key]}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={audioPresets[item.key]}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setAudioPresets((prev) => ({ ...prev, [item.key]: val }));
                    }}
                    onMouseUp={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      updateAudioCategoryPresets({ [item.key]: val });
                      onOperationalPrefsChanged?.();
                      setNotice(`Nivel de ${item.label} fijado en ${val}%.`);
                    }}
                    onTouchEnd={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      updateAudioCategoryPresets({ [item.key]: val });
                      onOperationalPrefsChanged?.();
                    }}
                    className="w-full accent-amber-500"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="text-[11px] text-slate-500 pt-2 border-t border-white/[0.07]">
            <strong className="text-slate-300">Sincronizado en la nube:</strong> cortes IN/OUT, reglas de logo, día de emisión, niveles por categoría y reglas de tráfico.{' '}
            <strong className="text-slate-300">Solo esta PC:</strong> PIN de cabina, verificador de rutas en disco, papelera e historial local.
          </div>
        </section>
      )}

      {/* 1. Disk Verifier */}
      {subTab === 'disk' && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-white">
                Verificador de archivos en el disco de la PC
              </h2>
              <p className="text-xs text-slate-400">
                Revisa todos los videos del Catálogo Media y capítulos de Series para detectar
                archivos movidos o borrados antes de que salgan al aire.
              </p>
            </div>
            <button
              type="button"
              disabled={diskBusy}
              onClick={() => void handleRunDiskCheck()}
              className="px-4 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-2 shrink-0"
            >
              {diskBusy ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <FolderSearch className="w-4 h-4" />
              )}
              Escanear rutas ahora
            </button>
          </div>

          {diskItems === null ? (
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-6 text-center text-xs text-slate-400">
              Pulsa <strong className="text-white">Escanear rutas ahora</strong> para comprobar{' '}
              {mediaItems.length} archivos de catálogo y{' '}
              {seriesList.reduce((acc, s) => acc + s.episodes.length, 0)} capítulos de series.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-300">
                  Modo:{' '}
                  <strong className="text-white">
                    {diskMode === 'desktop' ? 'Verificación real en disco PC' : 'Validación de formato web'}
                  </strong>{' '}
                  · {diskItems.length - missingDiskItems.length} OK ·{' '}
                  <span className={missingDiskItems.length > 0 ? 'text-red-400 font-semibold' : 'text-emerald-400'}>
                    {missingDiskItems.length} faltante(s)
                  </span>
                </span>
                <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showOnlyMissing}
                    onChange={(e) => setShowOnlyMissing(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Mostrar solo faltantes
                </label>
              </div>

              {visibleDiskItems.length === 0 ? (
                <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 text-xs text-emerald-400 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Sin archivos faltantes en este momento.
                </div>
              ) : (
                <div className="bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/80 max-h-96 overflow-y-auto">
                  {visibleDiskItems.map((it) => (
                    <div
                      key={it.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          {it.exists ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                          )}
                          <span className="font-medium text-white truncate">{it.label}</span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 truncate mt-0.5 pl-5">
                          {it.filePath || '(Sin ruta configurada)'}
                        </div>
                      </div>
                      {!it.exists && (
                        <button
                          type="button"
                          onClick={() => void handleRelink(it)}
                          className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-amber-300 text-[11px] font-medium shrink-0"
                        >
                          Reubicar
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 2. 7-Day Recycle Bin */}
      {subTab === 'trash' && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Papelera de reciclaje (conservación de 7 días)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Recupera videos, playlists, tandas, series o plantillas que se hayan borrado por
                accidente.
              </p>
            </div>
            {trash.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (!confirmClearTrash) {
                    setConfirmClearTrash(true);
                    return;
                  }
                  clearAllTrash();
                  setTrash([]);
                  setConfirmClearTrash(false);
                  setNotice('Papelera vaciada.');
                }}
                className={`px-3 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${
                  confirmClearTrash
                    ? 'bg-red-600 text-white'
                    : 'bg-slate-800 text-red-300 hover:bg-slate-700'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                {confirmClearTrash ? '¿Confirmar vaciar?' : 'Vaciar papelera'}
              </button>
            )}
          </div>

          {trash.length === 0 ? (
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-6 text-center text-xs text-slate-400">
              La papelera está vacía. Todo elemento eliminado se guardará aquí automáticamente por 7
              días.
            </div>
          ) : (
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/80 max-h-[420px] overflow-y-auto">
              {trash.map((entry) => (
                <div
                  key={entry.trashId}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-white truncate">{entry.title}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {KIND_LABELS[entry.kind]} · {entry.source} · {formatRelativeTime(entry.deletedAtMs)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRestore(entry)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restaurar
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 3. Overlay Automation Rules */}
      {subTab === 'overlays' && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Automatización de logo / mosca por tipo de bloque
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Aplica automáticamente cuando los overlays estén activos en Configurar vMix.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(
              [
                {
                  key: 'showOnPrograms',
                  title: 'Mostrar logo en programas, películas y series',
                  desc: 'Enciende el canal de overlay al entrar o retornar a contenido regular.',
                },
                {
                  key: 'hideOnAds',
                  title: 'Ocultar logo durante tandas publicitarias',
                  desc: 'Mantiene limpios los comerciales y lo vuelve a encender al terminar.',
                },
                {
                  key: 'hideOnLive',
                  title: 'Ocultar logo en transmisiones En Vivo',
                  desc: 'Útil cuando la cámara o señal en vivo (Misa/Rosario) ya trae su propio logo.',
                },
                {
                  key: 'hideOnBumpers',
                  title: 'Ocultar logo en cortos y rellenos',
                  desc: 'Evita encimar la mosca sobre identificadores de estación o cortinillas.',
                },
              ] as const
            ).map((opt) => (
              <label
                key={opt.key}
                className="flex items-start gap-3 bg-[#0B0F17] border border-slate-800 rounded-xl p-4 cursor-pointer hover:border-slate-700 transition-colors"
              >
                <input
                  type="checkbox"
                  checked={overlayRules[opt.key]}
                  onChange={() => handleToggleOverlayRule(opt.key)}
                  className="mt-0.5 w-4 h-4 accent-amber-500 shrink-0"
                />
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-white">{opt.title}</div>
                  <div className="text-[11px] text-slate-400 leading-relaxed">{opt.desc}</div>
                </div>
              </label>
            ))}
          </div>
        </section>
      )}

      {/* 4. Admin PIN Lock */}
      {subTab === 'pin' && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4 max-w-lg">
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                PIN para proteger Modo Administrador
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Cuando la cabina está protegida, se solicitará este PIN para desbloquear la edición
                de parrillas, borrados y configuración de vMix.
              </p>
            </div>
          </div>

          <div className="text-xs px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 flex items-center justify-between">
            <span className="text-slate-300">Estado actual</span>
            <span className={pinEnabled ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
              {pinEnabled ? 'PIN Activo' : 'Sin PIN (libre)'}
            </span>
          </div>

          <form onSubmit={(e) => void handleSavePin(e)} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">Nuevo PIN (4–6 dígitos)</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••"
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-white tracking-widest focus:outline-none focus:border-amber-500"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">Confirmar PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••"
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-white tracking-widest focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            {pinError && <div className="text-xs text-red-400">{pinError}</div>}

            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
              >
                {pinEnabled ? 'Cambiar PIN' : 'Activar PIN'}
              </button>
              {pinEnabled && (
                <button
                  type="button"
                  onClick={handleRemovePin}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-red-300 text-xs font-medium"
                >
                  Quitar PIN
                </button>
              )}
            </div>
          </form>
        </section>
      )}

      {/* 5. Activity Log (PC vs Mobile) */}
      {subTab === 'activity' && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <Activity className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-white">Registro de actividad</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Historial reciente de cambios, borrados, restauraciones y órdenes remotas.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {(['all', 'PC', 'Móvil'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setActivityFilter(f)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border ${
                    activityFilter === f
                      ? 'bg-slate-700 border-slate-600 text-white'
                      : 'bg-[#0B0F17] border-slate-800 text-slate-400'
                  }`}
                >
                  {f === 'all' ? 'Todos' : f}
                </button>
              ))}
              {activity.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    clearActivityLog();
                    setActivity([]);
                  }}
                  className="px-2.5 py-1.5 rounded-lg text-[11px] text-red-300 bg-[#0B0F17] border border-slate-800 hover:bg-slate-800"
                >
                  Limpiar
                </button>
              )}
            </div>
          </div>

          {filteredActivity.length === 0 ? (
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-6 text-center text-xs text-slate-400">
              Aún no hay actividad registrada con este filtro.
            </div>
          ) : (
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/80 max-h-[420px] overflow-y-auto">
              {filteredActivity.map((entry) => (
                <div key={entry.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {entry.source === 'Móvil' ? (
                      <Smartphone className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    ) : (
                      <Monitor className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-white font-medium truncate">
                        {entry.action}{' '}
                        <span className="text-slate-400 font-normal">· {entry.detail}</span>
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 shrink-0 whitespace-nowrap">
                    {formatRelativeTime(entry.timestampMs)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
