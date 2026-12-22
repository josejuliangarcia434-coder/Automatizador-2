import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  CalendarClock,
  CalendarDays,
  CalendarRange,
  CheckCircle2,
  Clapperboard,
  Clock,
  Eraser,
  Film,
  ListMusic,
  Megaphone,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { AdsManagerView } from './AdsManagerView';
import { AutoSchedulerView } from './AutoSchedulerView';
import { CleanupAuditView } from './CleanupAuditView';
import { InstantDayModal } from './InstantDayModal';
import { MediaLibraryView } from './MediaLibraryView';
import { PlaylistsView } from './PlaylistsView';
import { ScheduleGridView } from './ScheduleGridView';
import { SeriesManagerView } from './SeriesManagerView';
import { VmixConnectionModal } from './VmixConnectionModal';
import { useBroadcastStore } from '../hooks/useBroadcastStore';
import {
  AdBreakCue,
  AdPod,
  DayTemplate,
  MediaCategory,
  MediaItem,
  Playlist,
  RemoteCommandAction,
  RemoteLiveStatus,
  ScheduleBlock,
  ScheduleDay,
  Series,
} from '../types/broadcast';
import { sortSeriesEpisodes } from '../utils/seriesOrder';
import {
  addDaysToDateKey,
  formatDateSpanish,
  formatDurationCompact,
  generateId,
  getDateKey,
  normalizeHHMMSS,
  secondsToTimecode,
  timecodeToSeconds,
} from '../utils/timecode';
import {
  loadTrafficConfig,
  saveTrafficConfig,
  TrafficConfig,
} from '../utils/trafficConfig';

import {
  loadLocalBroadcastPrefs,
  saveLocalBroadcastPrefs,
} from '../utils/operatorPrefs';

export type MobileStudioModule =
  | 'hub'
  | 'quick_rundown'
  | 'schedule'
  | 'generator'
  | 'ads'
  | 'series'
  | 'playlists'
  | 'media'
  | 'cleanup';

interface MobileStudioViewProps {
  mode: 'rundown' | 'studio';
  activeModule: MobileStudioModule;
  onSelectModule: (mod: MobileStudioModule) => void;
  remoteStatus: RemoteLiveStatus | null;
  sending: boolean;
  onSendCommand: (
    action: RemoteCommandAction,
    label: string,
    targetId?: string
  ) => Promise<boolean | undefined>;
  onJumpToControl: () => void;
}

const MODULE_TITLES: Record<MobileStudioModule, string> = {
  hub: 'Estudio de Programación',
  quick_rundown: 'Escaleta',
  schedule: 'Parrilla Completa',
  generator: 'Generador Semanal/Mes',
  ads: 'Publicidad y Tandas',
  series: 'Series por Capítulos',
  playlists: 'Playlists por Horario',
  media: 'Catálogo Media',
  cleanup: 'Limpieza y Remanentes',
};

function recalcTotalDuration(blocks: ScheduleBlock[]): number {
  return Math.min(
    172800,
    Math.max(
      0,
      blocks.reduce((acc, b) => acc + Math.max(1, Math.round(b.durationSec || 0)), 0)
    )
  );
}

function rechainBlockStartTimes(blocks: ScheduleBlock[]): ScheduleBlock[] {
  if (blocks.length === 0) return [];
  let cursorSec = timecodeToSeconds(blocks[0].startTime);
  return blocks.map((blk, idx) => {
    if (idx === 0 || blk.isFixedTime) {
      cursorSec = timecodeToSeconds(blk.startTime) + Math.max(1, Math.round(blk.durationSec));
      return blk;
    }
    const nextStart = secondsToTimecode(cursorSec % 86400);
    cursorSec += Math.max(1, Math.round(blk.durationSec));
    return { ...blk, startTime: nextStart };
  });
}

export const MobileStudioView: React.FC<MobileStudioViewProps> = ({
  mode,
  activeModule,
  onSelectModule,
  remoteStatus,
  sending,
  onSendCommand,
  onJumpToControl,
}) => {
  const store = useBroadcastStore({ forceCloudMode: true });
  const [trafficConfig, setTrafficConfig] = useState<TrafficConfig>(() => loadTrafficConfig());
  const [autoPrunePastDays, setAutoPrunePastDays] = useState<boolean>(
    () => loadLocalBroadcastPrefs().autoPrunePastDays
  );
  const [vmixModalOpen, setVmixModalOpen] = useState(false);
  const [instantDayOpen, setInstantDayOpen] = useState(false);
  const [instantDayTab, setInstantDayTab] = useState<'now' | 'calendar'>('calendar');
  const [instantDayDateKey, setInstantDayDateKey] = useState<string>(() => getDateKey(new Date()));

  const todayKey = getDateKey(new Date());
  const activePlayoutDateKey = remoteStatus?.dateKey || todayKey;
  const [selectedDateKey, setSelectedDateKey] = useState<string>(activePlayoutDateKey);
  const [confirmBlockId, setConfirmBlockId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [savingRundown, setSavingRundown] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [editingBlock, setEditingBlock] = useState<ScheduleBlock | null>(null);
  const [isNewBlock, setIsNewBlock] = useState(false);
  const [addSourceMode, setAddSourceMode] = useState<'media' | 'series' | 'live' | 'manual'>('media');
  const [draftPodId, setDraftPodId] = useState('');
  const [draftOffsetMin, setDraftOffsetMin] = useState('10');
  const lastSyncPingRef = useRef(0);

  // Auto-dismiss transient notices and 2-tap confirmations
  useEffect(() => {
    if (!syncNotice) return;
    const t = window.setTimeout(() => setSyncNotice(null), 4000);
    return () => window.clearTimeout(t);
  }, [syncNotice]);

  useEffect(() => {
    if (!confirmBlockId) return;
    const t = window.setTimeout(() => setConfirmBlockId(null), 5000);
    return () => window.clearTimeout(t);
  }, [confirmBlockId]);

  useEffect(() => {
    if (!confirmDeleteId) return;
    const t = window.setTimeout(() => setConfirmDeleteId(null), 5000);
    return () => window.clearTimeout(t);
  }, [confirmDeleteId]);

  const notifyPcWorkspaceChanged = useCallback(
    async (label = 'Sincronizar programación', force = false) => {
      const now = Date.now();
      if (!force && now - lastSyncPingRef.current < 1500) return;
      lastSyncPingRef.current = now;
      setSyncNotice('Guardado en la nube · Enviando actualización a la PC...');
      await onSendCommand('REQUEST_REFRESH', label, 'workspace');
    },
    [onSendCommand]
  );

  const handleSaveTrafficConfig = useCallback((next: TrafficConfig) => {
    setTrafficConfig(next);
    saveTrafficConfig(next);
  }, []);

  const handleToggleAutoPrunePastDays = useCallback((next: boolean) => {
    setAutoPrunePastDays(next);
    const cur = loadLocalBroadcastPrefs();
    saveLocalBroadcastPrefs({ ...cur, autoPrunePastDays: next });
  }, []);

  // Wrapped store savers so EVERY edit from mobile pushes live to the PC cabin
  const wrappedSaveDay = useCallback(
    async (day: ScheduleDay) => {
      await store.saveScheduleDay(day);
      void notifyPcWorkspaceChanged(`Parrilla ${day.dateKey}`);
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedSaveGeneratedRange = useCallback(
    async (days: ScheduleDay[]) => {
      await store.saveGeneratedScheduleRange(days);
      void notifyPcWorkspaceChanged(`Programación (${days.length} días)`);
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedClearRange = useCallback(
    async (startDateKey: string, endDateKey: string, _stopActivePlayout: boolean) => {
      const removed = await store.deleteScheduleDaysRange(startDateKey, endDateKey);
      void notifyPcWorkspaceChanged('Limpiar días de parrilla');
      return removed;
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedSaveTemplate = useCallback(
    async (tpl: DayTemplate, isNew: boolean) => {
      await store.saveDayTemplate(tpl, isNew);
      void notifyPcWorkspaceChanged(`Plantilla: ${tpl.name}`);
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedDeleteTemplate = useCallback(
    async (id: string) => {
      await store.deleteDayTemplate(id);
      void notifyPcWorkspaceChanged('Eliminar plantilla');
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedSaveAdPod = useCallback(
    async (pod: AdPod, isNew: boolean) => {
      await store.saveAdPod(pod, isNew);
      void notifyPcWorkspaceChanged(`Tanda: ${pod.name}`);
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedDeleteAdPod = useCallback(
    async (id: string) => {
      await store.deleteAdPod(id);
      void notifyPcWorkspaceChanged('Eliminar tanda');
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedSaveSeries = useCallback(
    async (s: Series, isNew: boolean) => {
      await store.saveSeries(s, isNew);
      void notifyPcWorkspaceChanged(`Serie: ${s.title}`);
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedDeleteSeries = useCallback(
    async (id: string) => {
      await store.deleteSeries(id);
      void notifyPcWorkspaceChanged('Eliminar serie');
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedSavePlaylist = useCallback(
    async (pl: Playlist, isNew: boolean) => {
      await store.savePlaylist(pl, isNew);
      void notifyPcWorkspaceChanged(`Playlist: ${pl.name}`);
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedDeletePlaylist = useCallback(
    async (id: string, options?: { deleteExclusiveMedia?: boolean }) => {
      await store.deletePlaylist(id, options);
      void notifyPcWorkspaceChanged('Eliminar playlist');
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedSaveMedia = useCallback(
    async (item: MediaItem, isNew: boolean) => {
      await store.saveMediaItem(item, isNew);
      void notifyPcWorkspaceChanged(`Media: ${item.title}`);
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedSaveMediaBatch = useCallback(
    async (items: MediaItem[]) => {
      const saved = await store.saveMediaItemsBatch(items);
      void notifyPcWorkspaceChanged(`Catálogo (${saved.length} archivos)`);
      return saved;
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedDeleteMedia = useCallback(
    async (id: string) => {
      await store.deleteMediaItem(id);
      void notifyPcWorkspaceChanged('Eliminar archivo');
    },
    [notifyPcWorkspaceChanged, store]
  );

  const wrappedSaveVmixConfig = useCallback(
    async (cfg: typeof store.vmixConfig) => {
      const res = await store.saveVmixConfig(cfg);
      if (res.ok) {
        void notifyPcWorkspaceChanged('Configuración vMix');
      }
      return res;
    },
    [notifyPcWorkspaceChanged, store]
  );

  const selectedDay = useMemo(
    () => store.scheduleDays.find((d) => d.dateKey === selectedDateKey) || null,
    [selectedDateKey, store.scheduleDays]
  );

  const dayBlocks = selectedDay?.blocks || [];
  const totalDayDuration = selectedDay?.totalDurationSec || recalcTotalDuration(dayBlocks);

  const persistDayBlocks = async (nextBlocks: ScheduleBlock[], label: string) => {
    const capped = nextBlocks.slice(0, 250);
    const updated: ScheduleDay = {
      id: selectedDateKey,
      ownerId: store.user?.uid || 'local_operator',
      dateKey: selectedDateKey,
      blocks: capped,
      totalDurationSec: recalcTotalDuration(capped),
    };
    setSavingRundown(true);
    try {
      await store.saveScheduleDay(updated);
      void notifyPcWorkspaceChanged(label, true);
    } finally {
      setSavingRundown(false);
    }
  };

  const openAddBlockModal = () => {
    const last = dayBlocks[dayBlocks.length - 1];
    const defaultStart = last
      ? secondsToTimecode((timecodeToSeconds(last.startTime) + Math.max(1, last.durationSec)) % 86400)
      : '06:00:00';
    const firstMedia = store.mediaItems[0];
    setAddSourceMode(firstMedia ? 'media' : 'manual');
    setIsNewBlock(true);
    setDraftPodId(store.adPods[0]?.id || '');
    setDraftOffsetMin('10');
    setEditingBlock({
      id: generateId('blk'),
      startTime: defaultStart,
      durationSec: firstMedia?.durationSec || 1800,
      title: firstMedia?.title || 'Nuevo programa',
      subtitle: firstMedia?.categoryLabel || '',
      category: firstMedia?.category || 'program',
      sourceType: firstMedia ? 'media' : 'media',
      isFixedTime: false,
      timingMode: 'soft',
      filePath: firstMedia?.filePath || '',
      vmixInputName: firstMedia?.vmixInputName || '',
      mediaId: firstMedia?.id,
      allowAdInterrupt: firstMedia ? firstMedia.allowAdInterrupt : true,
      adBreaks: [],
    });
  };

  const openEditBlockModal = (blk: ScheduleBlock) => {
    setIsNewBlock(false);
    setDraftPodId(store.adPods[0]?.id || '');
    setDraftOffsetMin('10');
    setEditingBlock({
      ...blk,
      adBreaks: Array.isArray(blk.adBreaks) ? blk.adBreaks.map((c) => ({ ...c })) : [],
    });
  };

  const handleApplyBlockModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBlock) return;
    const cleanBlock: ScheduleBlock = {
      ...editingBlock,
      title: editingBlock.title.trim().slice(0, 120) || 'Bloque sin título',
      subtitle: editingBlock.subtitle.trim().slice(0, 160),
      startTime: normalizeHHMMSS(editingBlock.startTime),
      durationSec: Math.max(1, Math.min(86400, Math.round(Number(editingBlock.durationSec) || 60))),
      filePath: editingBlock.filePath.trim().slice(0, 300),
      vmixInputName: editingBlock.vmixInputName.trim().slice(0, 100),
    };

    const next = isNewBlock
      ? [...dayBlocks, cleanBlock].sort(
          (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
        )
      : dayBlocks.map((b) => (b.id === cleanBlock.id ? cleanBlock : b));

    setEditingBlock(null);
    await persistDayBlocks(
      next,
      isNewBlock ? `Bloque agregado: ${cleanBlock.title}` : `Bloque editado: ${cleanBlock.title}`
    );
  };

  const handleMoveBlock = async (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= dayBlocks.length) return;
    const copy = [...dayBlocks];
    const [moved] = copy.splice(index, 1);
    copy.splice(target, 0, moved);
    const rechained = rechainBlockStartTimes(copy);
    await persistDayBlocks(rechained, 'Reordenar escaleta');
  };

  const handleDeleteBlock = async (blockId: string) => {
    const next = dayBlocks.filter((b) => b.id !== blockId);
    setConfirmDeleteId(null);
    await persistDayBlocks(next, 'Eliminar bloque de escaleta');
  };

  if (store.loadingCloud) {
    return (
      <div className="bg-[#111827] border border-slate-800 rounded-2xl p-6 text-center space-y-2">
        <RefreshCw className="w-5 h-5 text-amber-400 animate-spin mx-auto" />
        <p className="text-sm font-medium text-white">Cargando tu programación completa...</p>
        <p className="text-xs text-slate-400">
          Sincronizando parrillas, series, playlists, publicidad y catálogo desde la nube.
        </p>
      </div>
    );
  }

  const effectiveView: MobileStudioModule = mode === 'rundown' ? 'quick_rundown' : activeModule;

  const renderSyncBanner = () =>
    (syncNotice || store.syncError) && (
      <div
        className={`rounded-xl px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 border ${
          store.syncError
            ? 'bg-red-950/40 border-red-700/70 text-red-200'
            : 'bg-emerald-950/40 border-emerald-700/70 text-emerald-200'
        }`}
      >
        <span className="flex items-center gap-2 min-w-0 truncate">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{store.syncError || syncNotice}</span>
        </span>
        <button
          type="button"
          onClick={() => setSyncNotice(null)}
          className="text-[11px] underline opacity-80 shrink-0"
        >
          OK
        </button>
      </div>
    );

  // =========================================================================
  // 1. QUICK MULTI-DAY RUNDOWN EDITOR (Default for bottom "Escaleta" tab)
  // =========================================================================
  if (effectiveView === 'quick_rundown') {
    const yesterdayKey = addDaysToDateKey(todayKey, -1);
    const tomorrowKey = addDaysToDateKey(todayKey, 1);
    const isViewingActiveDay = selectedDateKey === activePlayoutDateKey;

    return (
      <div className="space-y-3">
        {renderSyncBanner()}

        {/* Date Selector Strip */}
        <div className="bg-[#111827] border border-slate-800 rounded-2xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-white truncate">
              {formatDateSpanish(selectedDateKey)}
            </div>
            <span className="text-[11px] font-mono text-slate-400 shrink-0 tabular-nums">
              {dayBlocks.length} blq · {formatDurationCompact(totalDayDuration)}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {[
              { label: 'Ayer', key: yesterdayKey },
              { label: 'Hoy', key: todayKey },
              { label: 'Mañana', key: tomorrowKey },
            ].map((btn) => (
              <button
                key={btn.key}
                type="button"
                onClick={() => setSelectedDateKey(btn.key)}
                className={`min-h-[38px] rounded-lg text-xs font-medium border transition ${
                  selectedDateKey === btn.key
                    ? 'bg-amber-600 border-amber-500 text-white'
                    : 'bg-[#0B0F17] border-slate-800 text-slate-300'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <input
              type="date"
              value={selectedDateKey}
              onChange={(e) => e.target.value && setSelectedDateKey(e.target.value)}
              aria-label="Elegir fecha de escaleta"
              className="flex-1 min-h-[40px] bg-[#0B0F17] border border-slate-700 rounded-xl px-3 text-xs text-slate-100 focus:outline-none focus:border-amber-500"
            />
            <button
              type="button"
              onClick={openAddBlockModal}
              disabled={savingRundown}
              className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 shrink-0 disabled:opacity-50"
            >
              <Plus className="w-4 h-4" />
              Agregar
            </button>
          </div>
        </div>

        {/* Block List */}
        {dayBlocks.length === 0 ? (
          <div className="bg-[#111827] border border-slate-800 rounded-2xl p-6 text-center space-y-3">
            <p className="text-xs text-slate-400">
              No hay programación guardada para el {selectedDateKey}.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={openAddBlockModal}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar bloque
              </button>
              <button
                type="button"
                onClick={() => {
                  setInstantDayTab('calendar');
                  setInstantDayDateKey(selectedDateKey);
                  setInstantDayOpen(true);
                }}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                Armar día rápido
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {dayBlocks.map((blk, idx) => {
              const isActive = isViewingActiveDay && remoteStatus?.currentBlockId === blk.id;
              const isConfirming = confirmBlockId === blk.id;
              const isDeleting = confirmDeleteId === blk.id;

              return (
                <div
                  key={blk.id}
                  className={`rounded-xl border p-3.5 space-y-2.5 ${
                    isActive
                      ? 'bg-amber-950/30 border-amber-600/70'
                      : 'bg-[#111827] border-slate-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 tabular-nums">
                        <span>{blk.startTime.slice(0, 5)}</span>
                        {blk.isFixedTime && (
                          <span className="text-amber-400 font-sans font-medium">Fijo</span>
                        )}
                        {blk.sourceType === 'live' && (
                          <span className="text-red-400 font-sans font-medium">En Vivo</span>
                        )}
                        {blk.adBreaks?.length > 0 && (
                          <span className="text-amber-300 font-sans">
                            {blk.adBreaks.length} {blk.adBreaks.length === 1 ? 'corte' : 'cortes'}
                          </span>
                        )}
                      </div>
                      <div className="text-sm font-semibold text-white truncate mt-0.5">
                        {blk.title}
                      </div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {secondsToTimecode(blk.durationSec)}
                        {blk.subtitle ? ` · ${blk.subtitle}` : ''}
                      </div>
                    </div>

                    {isViewingActiveDay && (
                      <button
                        type="button"
                        disabled={sending}
                        onClick={() => {
                          if (isActive) {
                            void onSendCommand('TAKE_BLOCK', `Reiniciar: ${blk.title}`, blk.id);
                            return;
                          }
                          if (remoteStatus?.isRunning && !isConfirming) {
                            setConfirmBlockId(blk.id);
                            return;
                          }
                          setConfirmBlockId(null);
                          void onSendCommand('TAKE_BLOCK', `Emitir: ${blk.title}`, blk.id);
                        }}
                        className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold shrink-0 transition ${
                          isActive
                            ? 'bg-red-600 text-white'
                            : isConfirming
                            ? 'bg-amber-600 text-white'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-100'
                        }`}
                      >
                        {isActive ? 'Al Aire' : isConfirming ? 'Confirmar' : 'Emitir'}
                      </button>
                    )}
                  </div>

                  {/* Quick Edit Row */}
                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={savingRundown || idx === 0}
                        onClick={() => void handleMoveBlock(idx, -1)}
                        aria-label="Subir bloque"
                        className="p-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-slate-300 disabled:opacity-30"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={savingRundown || idx === dayBlocks.length - 1}
                        onClick={() => void handleMoveBlock(idx, 1)}
                        aria-label="Bajar bloque"
                        className="p-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-slate-300 disabled:opacity-30"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={savingRundown}
                        onClick={() => openEditBlockModal(blk)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-[11px] font-medium inline-flex items-center gap-1"
                      >
                        <Pencil className="w-3 h-3" />
                        Editar
                      </button>
                      <button
                        type="button"
                        disabled={savingRundown}
                        onClick={() => {
                          if (!isDeleting) {
                            setConfirmDeleteId(blk.id);
                            return;
                          }
                          void handleDeleteBlock(blk.id);
                        }}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium inline-flex items-center gap-1 ${
                          isDeleting
                            ? 'bg-red-600 text-white'
                            : 'bg-[#0B0F17] border border-slate-800 text-red-300'
                        }`}
                      >
                        <Trash2 className="w-3 h-3" />
                        {isDeleting ? '¿Borrar?' : ''}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Block Add / Edit Sheet */}
        {editingBlock && (
          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4">
            <form
              onSubmit={(e) => void handleApplyBlockModal(e)}
              className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[#111827] border border-slate-700 rounded-t-2xl sm:rounded-2xl p-4 space-y-3.5"
            >
              <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                <h3 className="font-display text-base font-semibold text-white">
                  {isNewBlock ? 'Agregar bloque' : 'Editar bloque'}
                </h3>
                <button
                  type="button"
                  onClick={() => setEditingBlock(null)}
                  className="p-1.5 rounded-lg bg-slate-800 text-slate-300"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {isNewBlock && (
                <div className="space-y-2">
                  <div className="grid grid-cols-4 gap-1 text-[11px]">
                    {(
                      [
                        { id: 'media', label: 'Media' },
                        { id: 'series', label: 'Serie' },
                        { id: 'live', label: 'En Vivo' },
                        { id: 'manual', label: 'Manual' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setAddSourceMode(opt.id);
                          if (opt.id === 'live') {
                            setEditingBlock((prev) =>
                              prev
                                ? {
                                    ...prev,
                                    sourceType: 'live',
                                    title: 'Transmisión en Vivo',
                                    vmixInputName: prev.vmixInputName || '1',
                                    filePath: '',
                                    allowAdInterrupt: false,
                                    isFixedTime: true,
                                    timingMode: 'hard',
                                  }
                                : prev
                            );
                          }
                        }}
                        className={`py-2 rounded-lg font-medium border ${
                          addSourceMode === opt.id
                            ? 'bg-amber-600 border-amber-500 text-white'
                            : 'bg-[#0B0F17] border-slate-800 text-slate-300'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  {addSourceMode === 'media' && store.mediaItems.length > 0 && (
                    <select
                      value={editingBlock.mediaId || ''}
                      onChange={(e) => {
                        const m = store.mediaItems.find((item) => item.id === e.target.value);
                        if (!m) return;
                        setEditingBlock((prev) =>
                          prev
                            ? {
                                ...prev,
                                mediaId: m.id,
                                sourceType: 'media',
                                title: m.title,
                                subtitle: m.categoryLabel || '',
                                category: m.category,
                                filePath: m.filePath,
                                vmixInputName: m.vmixInputName,
                                durationSec: m.durationSec,
                                allowAdInterrupt: m.allowAdInterrupt,
                              }
                            : prev
                        );
                      }}
                      className="w-full min-h-[42px] bg-[#0B0F17] border border-slate-700 rounded-xl px-3 text-xs text-white"
                    >
                      {store.mediaItems.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.title} ({secondsToTimecode(m.durationSec)})
                        </option>
                      ))}
                    </select>
                  )}

                  {addSourceMode === 'series' && store.seriesList.length > 0 && (
                    <select
                      defaultValue=""
                      onChange={(e) => {
                        const s = store.seriesList.find((item) => item.id === e.target.value);
                        if (!s) return;
                        const sorted = sortSeriesEpisodes(s.episodes);
                        const ep = sorted[s.nextEpisodeIndex % Math.max(1, sorted.length)];
                        if (!ep) return;
                        setEditingBlock((prev) =>
                          prev
                            ? {
                                ...prev,
                                sourceType: 'series_episode',
                                seriesId: s.id,
                                episodeIndex: s.nextEpisodeIndex,
                                title: `${s.title} - T${ep.season}E${ep.episodeNumber}`,
                                subtitle: ep.title,
                                category: 'program',
                                filePath: ep.filePath,
                                vmixInputName: ep.vmixInputName,
                                durationSec: ep.durationSec,
                                allowAdInterrupt: true,
                              }
                            : prev
                        );
                      }}
                      className="w-full min-h-[42px] bg-[#0B0F17] border border-slate-700 rounded-xl px-3 text-xs text-white"
                    >
                      <option value="">Selecciona una serie...</option>
                      {store.seriesList.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.title} (Sig. ep #{(s.nextEpisodeIndex || 0) + 1})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}

              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">Título del bloque</label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={editingBlock.title}
                  onChange={(e) =>
                    setEditingBlock((prev) => (prev ? { ...prev, title: e.target.value } : prev))
                  }
                  className="w-full min-h-[42px] bg-[#0B0F17] border border-slate-700 rounded-xl px-3 text-xs text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400">Hora inicio (HH:MM:SS)</label>
                  <input
                    type="text"
                    value={editingBlock.startTime}
                    onChange={(e) =>
                      setEditingBlock((prev) =>
                        prev ? { ...prev, startTime: e.target.value } : prev
                      )
                    }
                    className="w-full min-h-[42px] bg-[#0B0F17] border border-slate-700 rounded-xl px-3 font-mono text-xs text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400">Duración (segundos)</label>
                  <input
                    type="number"
                    min={1}
                    max={86400}
                    value={editingBlock.durationSec}
                    onChange={(e) =>
                      setEditingBlock((prev) =>
                        prev
                          ? { ...prev, durationSec: Math.max(1, Number(e.target.value) || 1) }
                          : prev
                      )
                    }
                    className="w-full min-h-[42px] bg-[#0B0F17] border border-slate-700 rounded-xl px-3 font-mono text-xs text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400">Categoría</label>
                  <select
                    value={editingBlock.category}
                    onChange={(e) =>
                      setEditingBlock((prev) =>
                        prev ? { ...prev, category: e.target.value as MediaCategory } : prev
                      )
                    }
                    className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 rounded-xl px-2.5 text-xs text-white"
                  >
                    <option value="program">Programa</option>
                    <option value="movie">Película</option>
                    <option value="bumper">Corto / Relleno</option>
                    <option value="ad">Publicidad</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400">Entrada vMix (opcional)</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={editingBlock.vmixInputName}
                    onChange={(e) =>
                      setEditingBlock((prev) =>
                        prev ? { ...prev, vmixInputName: e.target.value } : prev
                      )
                    }
                    placeholder="Ej. 1 o Cámara 1"
                    className="w-full min-h-[40px] bg-[#0B0F17] border border-slate-700 rounded-xl px-3 text-xs text-white"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-3 pt-1 text-xs text-slate-200">
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editingBlock.isFixedTime}
                    onChange={(e) =>
                      setEditingBlock((prev) =>
                        prev
                          ? {
                              ...prev,
                              isFixedTime: e.target.checked,
                              timingMode: e.target.checked ? 'hard' : 'soft',
                            }
                          : prev
                      )
                    }
                    className="accent-amber-500"
                  />
                  Horario fijo
                </label>
                <label className="inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={editingBlock.allowAdInterrupt}
                    onChange={(e) =>
                      setEditingBlock((prev) =>
                        prev ? { ...prev, allowAdInterrupt: e.target.checked } : prev
                      )
                    }
                    className="accent-amber-500"
                  />
                  Permite cortes comerciales
                </label>
              </div>

              {/* Quick Ad Break Editor */}
              {editingBlock.allowAdInterrupt && store.adPods.length > 0 && (
                <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-3 space-y-2">
                  <div className="text-[11px] font-semibold text-amber-300">
                    Cortes publicitarios en este bloque ({editingBlock.adBreaks.length})
                  </div>
                  {editingBlock.adBreaks.length > 0 && (
                    <div className="space-y-1.5">
                      {editingBlock.adBreaks.map((cue) => {
                        const podName =
                          store.adPods.find((p) => p.id === cue.adPodId)?.name || 'Tanda';
                        return (
                          <div
                            key={cue.id}
                            className="flex items-center justify-between text-[11px] bg-[#111827] border border-slate-800 rounded-lg px-2.5 py-1.5"
                          >
                            <span className="truncate text-slate-200">
                              <Clock className="w-3 h-3 inline mr-1 text-slate-400" />
                              {secondsToTimecode(cue.offsetSec)} · {podName}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setEditingBlock((prev) =>
                                  prev
                                    ? {
                                        ...prev,
                                        adBreaks: prev.adBreaks.filter((c) => c.id !== cue.id),
                                      }
                                    : prev
                                )
                              }
                              className="text-red-400 pl-2"
                            >
                              Quitar
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex items-center gap-1.5">
                    <select
                      value={draftPodId || store.adPods[0]?.id || ''}
                      onChange={(e) => setDraftPodId(e.target.value)}
                      className="flex-1 min-w-0 min-h-[36px] bg-[#111827] border border-slate-700 rounded-lg px-2 text-[11px] text-white"
                    >
                      {store.adPods.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="number"
                      min={0}
                      max={240}
                      value={draftOffsetMin}
                      onChange={(e) => setDraftOffsetMin(e.target.value)}
                      aria-label="Minuto del corte"
                      className="w-16 min-h-[36px] bg-[#111827] border border-slate-700 rounded-lg px-2 font-mono text-[11px] text-white"
                    />
                    <span className="text-[10px] text-slate-400 shrink-0">min</span>
                    <button
                      type="button"
                      onClick={() => {
                        const podId = draftPodId || store.adPods[0]?.id;
                        if (!podId) return;
                        const offsetSec = Math.max(0, Math.round((Number(draftOffsetMin) || 0) * 60));
                        const cue: AdBreakCue = {
                          id: generateId('cue'),
                          offsetSec,
                          adPodId: podId,
                        };
                        setEditingBlock((prev) =>
                          prev
                            ? {
                                ...prev,
                                adBreaks: [...prev.adBreaks, cue].sort(
                                  (a, b) => a.offsetSec - b.offsetSec
                                ),
                              }
                            : prev
                        );
                      }}
                      className="min-h-[36px] px-2.5 rounded-lg bg-amber-600 text-white text-[11px] font-semibold shrink-0"
                    >
                      +
                    </button>
                  </div>
                </div>
              )}

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingBlock(null)}
                  className="flex-1 min-h-[46px] rounded-xl bg-slate-800 text-slate-200 text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="flex-1 min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                >
                  Guardar y Sincronizar
                </button>
              </div>
            </form>
          </div>
        )}

        <InstantDayModal
          open={instantDayOpen}
          onClose={() => setInstantDayOpen(false)}
          ownerId={store.user?.uid || 'local_operator'}
          mediaItems={store.mediaItems}
          mediaCategories={store.mediaCategories}
          playlists={store.playlists}
          adPods={store.adPods}
          scheduleDays={store.scheduleDays}
          todayDay={store.scheduleDays.find((d) => d.dateKey === todayKey) || null}
          initialTab={instantDayTab}
          initialDateKey={instantDayDateKey}
          onImportFolderMedia={wrappedSaveMediaBatch}
          onSavePlaylist={wrappedSavePlaylist}
          onSaveAdPod={wrappedSaveAdPod}
          onSaveDay={wrappedSaveDay}
          onLaunchOnAir={async (day, firstBlock) => {
            await wrappedSaveDay(day);
            void onSendCommand('TAKE_BLOCK', `Al aire: ${firstBlock.title}`, firstBlock.id);
            setInstantDayOpen(false);
            onJumpToControl();
          }}
          onOpenDayInSchedule={(dk) => {
            setSelectedDateKey(dk);
            setInstantDayOpen(false);
          }}
        />
      </div>
    );
  }

  // =========================================================================
  // 2. FULL PROGRAMMING HUB ("Programar" tab home)
  // =========================================================================
  if (effectiveView === 'hub') {
    const tiles: {
      id: MobileStudioModule | 'instant' | 'vmix';
      title: string;
      desc: string;
      count?: string;
      icon: React.ComponentType<{ className?: string }>;
      accent: string;
    }[] = [
      {
        id: 'schedule',
        title: 'Parrilla Completa',
        desc: 'Auditoría 24/7, rellenar huecos, copiar día y borrar rangos',
        count: `${store.scheduleDays.length} días`,
        icon: CalendarClock,
        accent: 'text-amber-400',
      },
      {
        id: 'generator',
        title: 'Generador Mensual',
        desc: 'Plantillas semanales y creación automática de semanas/meses',
        count: `${store.dayTemplates.length} plant.`,
        icon: CalendarRange,
        accent: 'text-emerald-400',
      },
      {
        id: 'instant',
        title: 'Día Instantáneo',
        desc: 'Arma un día rápido o planea en el calendario visual',
        icon: CalendarDays,
        accent: 'text-sky-400',
      },
      {
        id: 'ads',
        title: 'Publicidad y Tandas',
        desc: 'Spots, intro/outro, reglas de separación y pausa en vivo',
        count: `${store.adPods.length} tandas`,
        icon: Megaphone,
        accent: 'text-amber-300',
      },
      {
        id: 'series',
        title: 'Series por Capítulos',
        desc: 'Días de emisión, capítulos, Ordenar (T/E) y cursor',
        count: `${store.seriesList.length} series`,
        icon: Clapperboard,
        accent: 'text-purple-400',
      },
      {
        id: 'playlists',
        title: 'Playlists por Horario',
        desc: 'Bloques secuenciales/aleatorios y listas de relleno',
        count: `${store.playlists.length} listas`,
        icon: ListMusic,
        accent: 'text-teal-400',
      },
      {
        id: 'media',
        title: 'Catálogo Media',
        desc: 'Agregar, editar o eliminar videos y categorías',
        count: `${store.mediaItems.length} ítems`,
        icon: Film,
        accent: 'text-rose-400',
      },
      {
        id: 'cleanup',
        title: 'Limpieza y Remanentes',
        desc: 'Días pasados, referencias rotas, duplicados y archivos sin uso',
        icon: Eraser,
        accent: 'text-amber-400',
      },
      {
        id: 'vmix',
        title: 'Configurar vMix',
        desc: 'Conexión, transiciones, logo, emergencia y respaldos',
        icon: Settings,
        accent: 'text-slate-300',
      },
    ];

    return (
      <div className="space-y-4">
        {renderSyncBanner()}

        <div className="bg-[#111827] border border-slate-800 rounded-2xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-base font-bold text-white">
              Programación Completa
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">
              Cada cambio se guarda en la nube y se envía automáticamente a la PC de cabina.
            </p>
          </div>
          <button
            type="button"
            disabled={sending}
            onClick={() => void notifyPcWorkspaceChanged('Sincronizar cambios con PC', true)}
            className="min-h-[40px] px-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white inline-flex items-center gap-1.5 shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${sending ? 'animate-spin' : ''}`} />
            Sincronizar
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3">
          {tiles.map((tile) => {
            const Icon = tile.icon;
            return (
              <button
                key={tile.id}
                type="button"
                onClick={() => {
                  if (tile.id === 'instant') {
                    setInstantDayTab('calendar');
                    setInstantDayDateKey(selectedDateKey);
                    setInstantDayOpen(true);
                    return;
                  }
                  if (tile.id === 'vmix') {
                    setVmixModalOpen(true);
                    return;
                  }
                  onSelectModule(tile.id);
                }}
                className="text-left bg-[#111827] hover:bg-slate-800/80 border border-slate-800 rounded-2xl p-3.5 space-y-2 transition active:scale-[0.99]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="w-9 h-9 rounded-xl bg-[#0B0F17] border border-slate-800 flex items-center justify-center shrink-0">
                    <Icon className={`w-4 h-4 ${tile.accent}`} />
                  </div>
                  {tile.count && (
                    <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                      {tile.count}
                    </span>
                  )}
                </div>
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-white leading-tight">
                    {tile.title}
                  </div>
                  <div className="text-[11px] text-slate-400 leading-snug line-clamp-2">
                    {tile.desc}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <InstantDayModal
          open={instantDayOpen}
          onClose={() => setInstantDayOpen(false)}
          ownerId={store.user?.uid || 'local_operator'}
          mediaItems={store.mediaItems}
          mediaCategories={store.mediaCategories}
          playlists={store.playlists}
          adPods={store.adPods}
          scheduleDays={store.scheduleDays}
          todayDay={store.scheduleDays.find((d) => d.dateKey === todayKey) || null}
          initialTab={instantDayTab}
          initialDateKey={instantDayDateKey}
          onImportFolderMedia={wrappedSaveMediaBatch}
          onSavePlaylist={wrappedSavePlaylist}
          onSaveAdPod={wrappedSaveAdPod}
          onSaveDay={wrappedSaveDay}
          onLaunchOnAir={async (day, firstBlock) => {
            await wrappedSaveDay(day);
            void onSendCommand('TAKE_BLOCK', `Al aire: ${firstBlock.title}`, firstBlock.id);
            setInstantDayOpen(false);
            onJumpToControl();
          }}
          onOpenDayInSchedule={(dk) => {
            setSelectedDateKey(dk);
            setInstantDayOpen(false);
            onSelectModule('schedule');
          }}
        />

        <VmixConnectionModal
          open={vmixModalOpen}
          onClose={() => setVmixModalOpen(false)}
          stationName={store.stationName}
          onUpdateStationName={async (name) => {
            await store.updateStationName(name);
            void notifyPcWorkspaceChanged('Nombre del canal');
          }}
          config={store.vmixConfig}
          status={{
            connected: Boolean(remoteStatus?.vmixConnected),
            inputs: [],
          }}
          onSaveConfig={wrappedSaveVmixConfig}
          onTestConnection={async () => {
            await onSendCommand('REQUEST_REFRESH', 'Verificar vMix en cabina');
            return {
              connected: Boolean(remoteStatus?.vmixConnected),
              inputs: [],
            };
          }}
          onExportBackup={store.exportWorkspaceBackup}
          onImportBackup={async (raw) => {
            const res = await store.importWorkspaceBackup(raw);
            if (res.ok) {
              void notifyPcWorkspaceChanged('Respaldo importado', true);
            }
            return res;
          }}
        />
      </div>
    );
  }

  // =========================================================================
  // 3. FULL WORKSPACE MODULE RENDERER (Wrapped for smooth mobile scrolling)
  // =========================================================================
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 bg-[#111827] border border-slate-800 rounded-xl px-3 py-2">
        <button
          type="button"
          onClick={() => onSelectModule('hub')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400 hover:text-amber-300 shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          Menú
        </button>
        <span className="text-xs font-semibold text-white truncate">
          {MODULE_TITLES[effectiveView]}
        </span>
        <button
          type="button"
          disabled={sending}
          onClick={() => void notifyPcWorkspaceChanged('Sincronizar con PC', true)}
          className="p-2 rounded-lg bg-slate-800 text-slate-200 disabled:opacity-50 shrink-0"
          aria-label="Sincronizar cambios con PC"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${sending ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {renderSyncBanner()}

      <div className="min-w-0 overflow-x-auto pb-4">
        {effectiveView === 'schedule' && (
          <ScheduleGridView
            scheduleDays={store.scheduleDays}
            mediaItems={store.mediaItems}
            mediaCategories={store.mediaCategories}
            seriesList={store.seriesList}
            playlists={store.playlists}
            adPods={store.adPods}
            ownerId={store.user?.uid || 'local_operator'}
            initialDateKey={selectedDateKey}
            activePlayoutDateKey={activePlayoutDateKey}
            isPlayoutRunning={Boolean(remoteStatus?.isRunning)}
            onSaveDay={wrappedSaveDay}
            onClearScheduleRange={wrappedClearRange}
            onSendBlockOnAir={(blk) => {
              void onSendCommand('TAKE_BLOCK', `Emitir: ${blk.title}`, blk.id);
              onJumpToControl();
            }}
            onOpenInstantDay={() => {
              setInstantDayTab('now');
              setInstantDayDateKey(todayKey);
              setInstantDayOpen(true);
            }}
            onOpenCalendarPlanner={(dk) => {
              setInstantDayTab('calendar');
              setInstantDayDateKey(dk);
              setInstantDayOpen(true);
            }}
            trafficConfig={trafficConfig}
            onAdvanceSeriesEpisode={(seriesId, nextIdx) => {
              void store.advanceSeriesEpisodeCursor(seriesId, nextIdx).then(() => {
                void notifyPcWorkspaceChanged('Avanzar capítulo');
              });
            }}
          />
        )}

        {effectiveView === 'generator' && (
          <AutoSchedulerView
            ownerId={store.user?.uid || 'local_operator'}
            templates={store.dayTemplates}
            mediaItems={store.mediaItems}
            mediaCategories={store.mediaCategories}
            seriesList={store.seriesList}
            playlists={store.playlists}
            adPods={store.adPods}
            existingDays={store.scheduleDays}
            trafficConfig={trafficConfig}
            onSaveTemplate={wrappedSaveTemplate}
            onDeleteTemplate={wrappedDeleteTemplate}
            onSaveGeneratedDays={wrappedSaveGeneratedRange}
            onOpenScheduleDay={(dk) => {
              setSelectedDateKey(dk);
              onSelectModule('schedule');
            }}
            onImportFolderMedia={wrappedSaveMediaBatch}
            onSavePlaylist={wrappedSavePlaylist}
            onSaveAdPod={wrappedSaveAdPod}
            onApplyCatholicPreset={async (daysCount, options) => {
              const res = await store.applyCatholicPreset(daysCount, options);
              void notifyPcWorkspaceChanged('Plantilla regular unificada aplicada', true);
              return res;
            }}
          />
        )}

        {effectiveView === 'ads' && (
          <AdsManagerView
            adPods={store.adPods}
            mediaItems={store.mediaItems}
            scheduleDays={store.scheduleDays}
            activeDateKey={activePlayoutDateKey}
            ownerId={store.user?.uid || 'local_operator'}
            trafficConfig={trafficConfig}
            onChangeTrafficConfig={handleSaveTrafficConfig}
            onSaveAdPod={wrappedSaveAdPod}
            onDeleteAdPod={wrappedDeleteAdPod}
            onTriggerAdBreakNow={(podId) => {
              const podName = store.adPods.find((p) => p.id === podId)?.name || 'Tanda';
              void onSendCommand('TRIGGER_AD_BREAK', `Pausa: ${podName}`, podId);
              onJumpToControl();
            }}
            onImportFolderMedia={wrappedSaveMediaBatch}
          />
        )}

        {effectiveView === 'series' && (
          <SeriesManagerView
            seriesList={store.seriesList}
            ownerId={store.user?.uid || 'local_operator'}
            onSaveSeries={wrappedSaveSeries}
            onAdvanceEpisode={async (seriesId, nextIdx) => {
              await store.advanceSeriesEpisodeCursor(seriesId, nextIdx);
              void notifyPcWorkspaceChanged('Avanzar capítulo');
            }}
            onDeleteSeries={wrappedDeleteSeries}
          />
        )}

        {effectiveView === 'playlists' && (
          <PlaylistsView
            playlists={store.playlists}
            mediaItems={store.mediaItems}
            mediaCategories={store.mediaCategories}
            ownerId={store.user?.uid || 'local_operator'}
            onSavePlaylist={wrappedSavePlaylist}
            onDeletePlaylist={wrappedDeletePlaylist}
            onImportFolderMedia={wrappedSaveMediaBatch}
          />
        )}

        {effectiveView === 'media' && (
          <MediaLibraryView
            mediaItems={store.mediaItems}
            mediaCategories={store.mediaCategories}
            ownerId={store.user?.uid || 'local_operator'}
            onAddCategory={async (name) => {
              await store.addMediaCategory(name);
              void notifyPcWorkspaceChanged('Nueva categoría');
            }}
            onDeleteCategory={async (name, options) => {
              await store.deleteMediaCategory(name, options);
              void notifyPcWorkspaceChanged('Eliminar categoría');
            }}
            onSaveMedia={wrappedSaveMedia}
            onSaveMediaBatch={wrappedSaveMediaBatch}
            onDeleteMedia={wrappedDeleteMedia}
            onSavePlaylist={wrappedSavePlaylist}
            onSaveAdPod={wrappedSaveAdPod}
            onReplaceDailyMedia={async (mediaId, newFilePath, newDurationSec) => {
              const res = await store.replaceDailyMediaAndSync(mediaId, newFilePath, newDurationSec);
              void notifyPcWorkspaceChanged('Actualizar video diario');
              return res;
            }}
            onRefreshDailyMedia={async () => {
              const res = await store.refreshDailyMediaAndSync();
              void notifyPcWorkspaceChanged('Actualizar videos diarios');
              return res;
            }}
          />
        )}

        {effectiveView === 'cleanup' && (
          <CleanupAuditView
            mediaItems={store.mediaItems}
            mediaCategories={store.mediaCategories}
            seriesList={store.seriesList}
            playlists={store.playlists}
            adPods={store.adPods}
            dayTemplates={store.dayTemplates}
            scheduleDays={store.scheduleDays}
            trafficConfig={trafficConfig}
            autoPrunePastDays={autoPrunePastDays}
            onToggleAutoPrunePastDays={handleToggleAutoPrunePastDays}
            onPrunePastScheduleDays={store.prunePastScheduleDays}
            onCleanWorkspaceReferences={store.cleanWorkspaceReferences}
            onDeleteMediaItemsBatch={store.deleteMediaItemsBatch}
            onDeletePlaylist={wrappedDeletePlaylist}
            onDeleteCategory={async (name, options) => {
              await store.deleteMediaCategory(name, options);
              void notifyPcWorkspaceChanged('Eliminar categoría');
            }}
            onAddCategory={async (name) => {
              await store.addMediaCategory(name);
              void notifyPcWorkspaceChanged('Nueva categoría');
            }}
            onChangeTrafficConfig={handleSaveTrafficConfig}
            onWorkspaceMutated={(label) => void notifyPcWorkspaceChanged(label, true)}
          />
        )}
      </div>

      <InstantDayModal
        open={instantDayOpen}
        onClose={() => setInstantDayOpen(false)}
        ownerId={store.user?.uid || 'local_operator'}
        mediaItems={store.mediaItems}
        mediaCategories={store.mediaCategories}
        playlists={store.playlists}
        adPods={store.adPods}
        scheduleDays={store.scheduleDays}
        todayDay={store.scheduleDays.find((d) => d.dateKey === todayKey) || null}
        initialTab={instantDayTab}
        initialDateKey={instantDayDateKey}
        onImportFolderMedia={wrappedSaveMediaBatch}
        onSavePlaylist={wrappedSavePlaylist}
        onSaveAdPod={wrappedSaveAdPod}
        onSaveDay={wrappedSaveDay}
        onLaunchOnAir={async (day, firstBlock) => {
          await wrappedSaveDay(day);
          void onSendCommand('TAKE_BLOCK', `Al aire: ${firstBlock.title}`, firstBlock.id);
          setInstantDayOpen(false);
          onJumpToControl();
        }}
        onOpenDayInSchedule={(dk) => {
          setSelectedDateKey(dk);
          setInstantDayOpen(false);
          onSelectModule('schedule');
        }}
      />
    </div>
  );
};
