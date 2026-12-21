import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarX2,
  CheckCircle2,
  Copy,
  Eraser,
  Film,
  FolderX,
  RefreshCw,
  Search,
  Tag,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  AdPod,
  DayTemplate,
  MediaItem,
  Playlist,
  ScheduleDay,
  Series,
} from '../types/broadcast';
import { auditWorkspaceIntegrity } from '../utils/integrityAudit';
import { getItemCategoryLabel } from '../utils/mediaCategories';
import { formatDateSpanish, getBroadcastDateKey, secondsToTimecode } from '../utils/timecode';
import { TrafficConfig } from '../utils/trafficConfig';
import { loadV3Settings } from '../utils/v3WorkspacePrefs';

interface CleanupAuditViewProps {
  mediaItems: MediaItem[];
  mediaCategories: string[];
  seriesList: Series[];
  playlists: Playlist[];
  adPods: AdPod[];
  dayTemplates: DayTemplate[];
  scheduleDays: ScheduleDay[];
  trafficConfig: TrafficConfig;
  autoPrunePastDays: boolean;
  onToggleAutoPrunePastDays: (enabled: boolean) => void;
  onPrunePastScheduleDays: (referenceTodayKey?: string) => Promise<string[]>;
  onDeleteAllScheduleDays?: () => Promise<string[]>;
  onResetLocalWorkspace?: () => Promise<string[]>;
  onCleanWorkspaceReferences: () => Promise<{
    cleanedPlaylists: number;
    cleanedPods: number;
    cleanedTemplates: number;
    cleanedDays: number;
    fixedSeries: number;
  }>;
  onDeleteMediaItemsBatch: (itemIds: string[]) => Promise<number>;
  onDeletePlaylist: (
    playlistId: string,
    options?: { deleteExclusiveMedia?: boolean }
  ) => Promise<void>;
  onDeleteCategory: (
    categoryName: string,
    options?: { mode?: 'reassign' | 'delete_items'; targetCategory?: string }
  ) => Promise<void>;
  onAddCategory: (categoryName: string) => Promise<void>;
  onChangeTrafficConfig: (next: TrafficConfig) => void;
  onWorkspaceMutated?: (label: string) => void;
}

export const CleanupAuditView: React.FC<CleanupAuditViewProps> = ({
  mediaItems,
  mediaCategories,
  seriesList,
  playlists,
  adPods,
  dayTemplates,
  scheduleDays,
  trafficConfig,
  autoPrunePastDays,
  onToggleAutoPrunePastDays,
  onPrunePastScheduleDays,
  onDeleteAllScheduleDays,
  onResetLocalWorkspace,
  onCleanWorkspaceReferences,
  onDeleteMediaItemsBatch,
  onDeletePlaylist,
  onDeleteCategory,
  onAddCategory,
  onChangeTrafficConfig,
  onWorkspaceMutated,
}) => {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [unusedSearch, setUnusedSearch] = useState('');
  const [unusedCatFilter, setUnusedCatFilter] = useState('all');
  const [selectedUnusedIds, setSelectedUnusedIds] = useState<Set<string>>(new Set());
  const [confirmDeleteUnused, setConfirmDeleteUnused] = useState(false);
  const [confirmDeleteDuplicates, setConfirmDeleteDuplicates] = useState(false);
  const [confirmDeleteEmptyCats, setConfirmDeleteEmptyCats] = useState(false);
  const [confirmDeleteAllDays, setConfirmDeleteAllDays] = useState(false);
  const [confirmResetAllLocal, setConfirmResetAllLocal] = useState(false);
  const [confirmDeletePlaylistId, setConfirmDeletePlaylistId] = useState<string | null>(null);

  const todayKey = getBroadcastDateKey(new Date(), loadV3Settings().broadcastDayStartHour);
  const activeOrFutureDays = useMemo(
    () =>
      scheduleDays
        .filter((d) => d.dateKey >= todayKey)
        .sort((a, b) => a.dateKey.localeCompare(b.dateKey)),
    [scheduleDays, todayKey]
  );

  const report = useMemo(
    () =>
      auditWorkspaceIntegrity({
        mediaItems,
        mediaCategories,
        seriesList,
        playlists,
        adPods,
        dayTemplates,
        scheduleDays,
        trafficConfig,
        todayKey,
      }),
    [
      adPods,
      dayTemplates,
      mediaCategories,
      mediaItems,
      playlists,
      scheduleDays,
      seriesList,
      todayKey,
      trafficConfig,
    ]
  );

  const hasTrafficOrphans =
    report.orphanTrafficSpotRuleIds.length > 0 ||
    report.orphanTrafficFillerIds.length > 0 ||
    Boolean(report.orphanTrafficIdentId);

  const totalDuplicateCount = useMemo(
    () => report.duplicateMediaGroups.reduce((acc, g) => acc + g.duplicateItems.length, 0),
    [report.duplicateMediaGroups]
  );

  const totalBrokenRefSections =
    report.playlistRemnants.length +
    report.adPodRemnants.length +
    report.templateRemnants.length +
    report.scheduleRemnants.filter((s) => !s.isPast).length +
    report.seriesRemnants.length +
    (hasTrafficOrphans ? 1 : 0);

  const unusedCategoryOptions = useMemo(() => {
    const set = new Set<string>();
    report.unusedMediaItems.forEach((m) => set.add(getItemCategoryLabel(m)));
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [report.unusedMediaItems]);

  const filteredUnusedItems = useMemo(() => {
    const q = unusedSearch.trim().toLowerCase();
    return report.unusedMediaItems.filter((m) => {
      const cat = getItemCategoryLabel(m);
      if (unusedCatFilter !== 'all' && cat !== unusedCatFilter) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.filePath.toLowerCase().includes(q) ||
        cat.toLowerCase().includes(q)
      );
    });
  }, [report.unusedMediaItems, unusedCatFilter, unusedSearch]);

  const selectedFilteredCount = useMemo(
    () => filteredUnusedItems.filter((m) => selectedUnusedIds.has(m.id)).length,
    [filteredUnusedItems, selectedUnusedIds]
  );

  const cleanOrphanTrafficConfig = (): number => {
    if (!hasTrafficOrphans) return 0;
    const mediaIds = new Set(mediaItems.map((m) => m.id));
    const nextSpotRules: TrafficConfig['spotRules'] = {};
    Object.entries(trafficConfig.spotRules || {}).forEach(([id, rule]) => {
      if (mediaIds.has(id)) nextSpotRules[id] = rule;
    });
    const nextFillers = (trafficConfig.topUpFillerIds || []).filter((id) => mediaIds.has(id));
    const nextIdent =
      trafficConfig.stationIdentId && mediaIds.has(trafficConfig.stationIdentId)
        ? trafficConfig.stationIdentId
        : '';
    const count =
      report.orphanTrafficSpotRuleIds.length +
      report.orphanTrafficFillerIds.length +
      (report.orphanTrafficIdentId ? 1 : 0);
    onChangeTrafficConfig({
      ...trafficConfig,
      spotRules: nextSpotRules,
      topUpFillerIds: nextFillers,
      stationIdentId: nextIdent,
    });
    return count;
  };

  const handleCleanTrafficOnly = () => {
    const count = cleanOrphanTrafficConfig();
    if (count > 0) {
      setNotice(`Se limpiaron ${count} referencia(s) huérfana(s) en reglas de tráfico y publicidad.`);
      onWorkspaceMutated?.('Limpieza de reglas de tráfico');
    }
  };

  const handlePrunePastDays = async () => {
    setBusy(true);
    try {
      const removed = await onPrunePastScheduleDays(todayKey);
      setNotice(
        removed.length > 0
          ? `Se eliminaron ${removed.length} parrilla(s) de días ya emitidos.`
          : 'No hay parrillas de días pasados pendientes de eliminar.'
      );
      if (removed.length > 0) onWorkspaceMutated?.('Eliminar parrillas pasadas');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAllDays = async () => {
    if (!onDeleteAllScheduleDays) return;
    if (!confirmDeleteAllDays) {
      setConfirmDeleteAllDays(true);
      return;
    }
    setConfirmDeleteAllDays(false);
    setBusy(true);
    try {
      const removed = await onDeleteAllScheduleDays();
      setNotice(
        removed.length > 0
          ? `Se eliminaron todas las parrillas del calendario (${removed.length} día(s)).`
          : 'No había parrillas para eliminar.'
      );
      if (removed.length > 0) onWorkspaceMutated?.('Vaciar todas las parrillas');
    } finally {
      setBusy(false);
    }
  };

  const handleRepairReferences = async () => {
    setBusy(true);
    try {
      const res = await onCleanWorkspaceReferences();
      const trafficCleaned = cleanOrphanTrafficConfig();
      const total =
        res.cleanedPlaylists +
        res.cleanedPods +
        res.cleanedTemplates +
        res.cleanedDays +
        res.fixedSeries +
        trafficCleaned;
      setNotice(
        total > 0
          ? `Referencias reparadas: ${res.cleanedPlaylists} playlists, ${res.cleanedPods} tandas, ${res.cleanedTemplates} plantillas, ${res.cleanedDays} parrillas, ${res.fixedSeries} series y ${trafficCleaned} reglas de tráfico.`
          : 'No se encontraron referencias rotas por reparar.'
      );
      if (total > 0) onWorkspaceMutated?.('Reparar referencias rotas');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDuplicates = async () => {
    const ids = report.duplicateMediaGroups.flatMap((g) => g.duplicateItems.map((m) => m.id));
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const deleted = await onDeleteMediaItemsBatch(ids);
      setConfirmDeleteDuplicates(false);
      setNotice(`Se eliminaron ${deleted} registro(s) duplicado(s) del catálogo media.`);
      onWorkspaceMutated?.('Eliminar videos duplicados');
    } finally {
      setBusy(false);
    }
  };

  const handleSafeCleanAll = async () => {
    setBusy(true);
    try {
      const parts: string[] = [];
      if (report.pastScheduleDays.length > 0) {
        const removedDays = await onPrunePastScheduleDays(todayKey);
        if (removedDays.length > 0) parts.push(`${removedDays.length} días pasados`);
      }
      const refRes = await onCleanWorkspaceReferences();
      const refSum =
        refRes.cleanedPlaylists +
        refRes.cleanedPods +
        refRes.cleanedTemplates +
        refRes.cleanedDays +
        refRes.fixedSeries;
      if (refSum > 0) parts.push(`${refSum} referencias reparadas`);

      const trafficCleaned = cleanOrphanTrafficConfig();
      if (trafficCleaned > 0) parts.push(`${trafficCleaned} reglas huérfanas`);

      const dupIds = report.duplicateMediaGroups.flatMap((g) => g.duplicateItems.map((m) => m.id));
      if (dupIds.length > 0) {
        const dupDeleted = await onDeleteMediaItemsBatch(dupIds);
        if (dupDeleted > 0) parts.push(`${dupDeleted} duplicados`);
      }

      setNotice(
        parts.length > 0
          ? `Limpieza segura completada: ${parts.join(', ')}.`
          : 'Todo está limpio. No hay remanentes seguros pendientes.'
      );
      if (parts.length > 0) onWorkspaceMutated?.('Limpieza integral segura');
    } finally {
      setBusy(false);
    }
  };

  const toggleUnusedSelection = (id: string) => {
    setConfirmDeleteUnused(false);
    setSelectedUnusedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleSelectAllFiltered = () => {
    setConfirmDeleteUnused(false);
    setSelectedUnusedIds((prev) => {
      const next = new Set(prev);
      const allSelected =
        filteredUnusedItems.length > 0 && filteredUnusedItems.every((m) => next.has(m.id));
      if (allSelected) {
        filteredUnusedItems.forEach((m) => next.delete(m.id));
      } else {
        filteredUnusedItems.forEach((m) => next.add(m.id));
      }
      return next;
    });
  };

  const handleDeleteSelectedUnused = async () => {
    const validUnusedIds = new Set(report.unusedMediaItems.map((m) => m.id));
    const ids = Array.from(selectedUnusedIds).filter((id) => validUnusedIds.has(id));
    if (ids.length === 0) return;
    setBusy(true);
    try {
      const deleted = await onDeleteMediaItemsBatch(ids);
      setSelectedUnusedIds(new Set());
      setConfirmDeleteUnused(false);
      setNotice(`Se eliminaron ${deleted} archivo(s) sin uso del catálogo media.`);
      onWorkspaceMutated?.('Eliminar archivos sin uso');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAllEmptyCategories = async () => {
    if (report.emptyCategories.length === 0) return;
    setBusy(true);
    try {
      for (const cat of report.emptyCategories) {
        await onDeleteCategory(cat);
      }
      setConfirmDeleteEmptyCats(false);
      setNotice(`Se eliminaron ${report.emptyCategories.length} categoría(s) vacía(s).`);
      onWorkspaceMutated?.('Eliminar categorías vacías');
    } finally {
      setBusy(false);
    }
  };

  const handleRegisterMissingCategories = async () => {
    if (report.missingCategoryLabels.length === 0) return;
    setBusy(true);
    try {
      for (const lbl of report.missingCategoryLabels) {
        await onAddCategory(lbl);
      }
      setNotice(
        `Se agregaron ${report.missingCategoryLabels.length} categoría(s) faltante(s) a tu lista.`
      );
      onWorkspaceMutated?.('Registrar categorías faltantes');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteEmptyPlaylist = async (playlistId: string, name: string) => {
    setBusy(true);
    try {
      await onDeletePlaylist(playlistId, { deleteExclusiveMedia: false });
      setConfirmDeletePlaylistId(null);
      setNotice(`Playlist vacía "${name}" eliminada.`);
      onWorkspaceMutated?.(`Eliminar playlist vacía: ${name}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header & Summary Card */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <Eraser className="w-5 h-5 text-amber-400 shrink-0" />
            <h1 className="font-display text-xl font-bold text-white">
              Limpieza y Remanentes
            </h1>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl leading-relaxed">
            Revisa en un solo lugar parrillas de días pasados, referencias a videos o playlists ya
            eliminadas, duplicados, archivos huérfanos que quedaron al borrar carpetas y categorías
            vacías.
          </p>
        </div>

        <button
          type="button"
          disabled={busy || report.totalCriticalIssues === 0}
          onClick={() => void handleSafeCleanAll()}
          className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:bg-slate-800 disabled:text-slate-500 text-white text-xs font-semibold inline-flex items-center justify-center gap-2 shrink-0 transition-colors"
        >
          {busy ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Wrench className="w-4 h-4" />}
          Limpiar Todo lo Seguro ({report.totalCriticalIssues})
        </button>
      </div>

      {notice && (
        <div className="bg-emerald-950/40 border border-emerald-700/70 rounded-lg px-4 py-3 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            {notice}
          </span>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-300 hover:text-white underline shrink-0"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Quick KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] text-slate-400">Días ya emitidos</div>
          <div
            className={`font-mono text-2xl font-bold mt-1 tabular-nums ${
              report.pastScheduleDays.length > 0 ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {report.pastScheduleDays.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Antes del {todayKey}</div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] text-slate-400">Secciones con remanentes</div>
          <div
            className={`font-mono text-2xl font-bold mt-1 tabular-nums ${
              totalBrokenRefSections > 0 ? 'text-red-400' : 'text-emerald-400'
            }`}
          >
            {totalBrokenRefSections}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Enlaces a ítems borrados</div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] text-slate-400">Videos duplicados</div>
          <div
            className={`font-mono text-2xl font-bold mt-1 tabular-nums ${
              totalDuplicateCount > 0 ? 'text-amber-400' : 'text-emerald-400'
            }`}
          >
            {totalDuplicateCount}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">
            En {report.duplicateMediaGroups.length} ruta(s) repetida(s)
          </div>
        </div>

        <div className="bg-[#111827] border border-slate-800 rounded-xl p-4">
          <div className="text-[11px] text-slate-400">Archivos sin uso</div>
          <div
            className={`font-mono text-2xl font-bold mt-1 tabular-nums ${
              report.unusedMediaItems.length > 0 ? 'text-sky-400' : 'text-emerald-400'
            }`}
          >
            {report.unusedMediaItems.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-0.5">Fuera de listas y parrillas</div>
        </div>
      </div>

      {/* 1. Past Schedule Days Auto-Prune */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <CalendarX2 className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Parrillas de días ya emitidos
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Las parrillas anteriores a hoy ({formatDateSpanish(todayKey)}) pueden borrarse
                automáticamente para mantener el calendario limpio.
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2.5 text-xs text-slate-200 cursor-pointer shrink-0 select-none">
            <input
              type="checkbox"
              checked={autoPrunePastDays}
              onChange={(e) => onToggleAutoPrunePastDays(e.target.checked)}
              className="w-4 h-4 accent-amber-500 rounded"
            />
            Eliminar automáticamente días pasados
          </label>
        </div>

        {report.pastScheduleDays.length === 0 ? (
          <div className="text-xs text-emerald-400 flex items-center gap-2 bg-[#0B0F17] border border-slate-800 rounded-lg px-3.5 py-3">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            No hay parrillas vencidas en el calendario.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
              {report.pastScheduleDays.map((d) => (
                <div
                  key={d.dateKey}
                  className="px-2.5 py-1.5 rounded-md bg-[#111827] border border-slate-800 text-[11px] font-mono text-slate-300"
                >
                  {d.dateKey}{' '}
                  <span className="text-slate-500">({d.blocks.length} blq)</span>
                </div>
              ))}
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePrunePastDays()}
              className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-2"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Eliminar {report.pastScheduleDays.length} día(s) pasado(s) ahora
            </button>
          </div>
        )}

        {activeOrFutureDays.length > 0 && (
          <div className="pt-4 border-t border-white/[0.07] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-white">
                  Parrillas vigentes o futuras en el calendario ({activeOrFutureDays.length})
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Estas fechas siguen guardadas (incluidas en la nube) y aparecen en Control Maestro aunque el catálogo esté vacío.
                </p>
              </div>
              {onDeleteAllScheduleDays && (
                <div className="flex items-center gap-2 shrink-0">
                  {confirmDeleteAllDays && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmDeleteAllDays(false)}
                      className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-300 text-xs font-medium whitespace-nowrap shrink-0"
                    >
                      Cancelar
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDeleteAllDays()}
                    className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 ${
                      confirmDeleteAllDays
                        ? 'bg-rose-600 hover:bg-rose-500 text-white'
                        : 'bg-rose-950/45 hover:bg-rose-900/60 border border-rose-500/40 text-rose-200'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    {confirmDeleteAllDays
                      ? `Confirmar: borrar ${scheduleDays.length} día(s)`
                      : `Vaciar todas las parrillas (${scheduleDays.length})`}
                  </button>
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-2 max-h-40 overflow-y-auto bg-[#090A0D] border border-white/[0.07] rounded-lg p-3">
              {activeOrFutureDays.map((d) => (
                <div
                  key={d.dateKey}
                  className="px-2.5 py-1.5 rounded-md bg-[#101218] border border-white/[0.07] text-[11px] font-mono text-slate-200"
                >
                  {d.dateKey}{' '}
                  <span className="text-slate-500">({d.blocks.length} blq)</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* 2. Broken References Across Workspace */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className={`w-5 h-5 shrink-0 mt-0.5 ${
                totalBrokenRefSections > 0 ? 'text-red-400' : 'text-emerald-400'
              }`}
            />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Referencias rotas a elementos eliminados
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Detecta IDs fantasma en playlists, tandas publicitarias, plantillas semanales,
                parrillas futuras, series y reglas de tráfico.
              </p>
            </div>
          </div>

          {totalBrokenRefSections > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRepairReferences()}
              className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
            >
              <Wrench className="w-3.5 h-3.5" />
              Reparar referencias
            </button>
          )}
        </div>

        {totalBrokenRefSections === 0 ? (
          <div className="text-xs text-emerald-400 flex items-center gap-2 bg-[#0B0F17] border border-slate-800 rounded-lg px-3.5 py-3">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            Todas las playlists, tandas, plantillas, parrillas y series apuntan a contenido válido.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {report.playlistRemnants.length > 0 && (
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-2">
                <div className="text-xs font-semibold text-amber-300">
                  Playlists con problemas ({report.playlistRemnants.length})
                </div>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {report.playlistRemnants.map((pl) => {
                    const isConfirm = confirmDeletePlaylistId === pl.playlistId;
                    return (
                      <div
                        key={pl.playlistId}
                        className="flex items-center justify-between gap-2 text-xs bg-[#111827] border border-slate-800 rounded-lg px-3 py-2"
                      >
                        <div className="min-w-0">
                          <div className="text-white font-medium truncate">{pl.name}</div>
                          <div className="text-[11px] text-slate-400">
                            {pl.missingMediaIds.length > 0 &&
                              `${pl.missingMediaIds.length} video(s) borrado(s)`}
                            {pl.missingMediaIds.length > 0 && pl.isEmpty ? ' · ' : ''}
                            {pl.isEmpty ? 'Playlist vacía' : ''}
                          </div>
                        </div>
                        {pl.isEmpty && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (!isConfirm) {
                                setConfirmDeletePlaylistId(pl.playlistId);
                                return;
                              }
                              void handleDeleteEmptyPlaylist(pl.playlistId, pl.name);
                            }}
                            className={`px-2.5 py-1 rounded text-[11px] font-medium shrink-0 ${
                              isConfirm
                                ? 'bg-red-600 text-white'
                                : 'bg-slate-800 text-red-300 hover:bg-slate-700'
                            }`}
                          >
                            {isConfirm ? '¿Borrar?' : 'Eliminar'}
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {report.adPodRemnants.length > 0 && (
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-2">
                <div className="text-xs font-semibold text-amber-300">
                  Tandas publicitarias ({report.adPodRemnants.length})
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
                  {report.adPodRemnants.map((pod) => (
                    <div
                      key={pod.podId}
                      className="bg-[#111827] border border-slate-800 rounded-lg px-3 py-2"
                    >
                      <div className="text-white font-medium truncate">{pod.name}</div>
                      <div className="text-[11px] text-slate-400">
                        {[
                          pod.missingIntro ? 'intro borrada' : '',
                          pod.missingOutro ? 'outro borrada' : '',
                          pod.missingSpotIds.length > 0
                            ? `${pod.missingSpotIds.length} spot(s) borrado(s)`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {report.templateRemnants.length > 0 && (
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-2">
                <div className="text-xs font-semibold text-amber-300">
                  Plantillas del generador ({report.templateRemnants.length})
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
                  {report.templateRemnants.map((tpl) => (
                    <div
                      key={tpl.templateId}
                      className="bg-[#111827] border border-slate-800 rounded-lg px-3 py-2"
                    >
                      <div className="text-white font-medium truncate">{tpl.name}</div>
                      <div className="text-[11px] text-slate-400">
                        {[
                          tpl.brokenAutoFill ? 'playlist de relleno eliminada' : '',
                          tpl.brokenSlots.length > 0
                            ? `${tpl.brokenSlots.length} bloque(s) roto(s)`
                            : '',
                          tpl.brokenAdWindows.length > 0
                            ? `${tpl.brokenAdWindows.length} ventana(s) pub. rota(s)`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {report.scheduleRemnants.filter((s) => !s.isPast).length > 0 && (
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-2">
                <div className="text-xs font-semibold text-amber-300">
                  Parrillas futuras ({report.scheduleRemnants.filter((s) => !s.isPast).length})
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
                  {report.scheduleRemnants
                    .filter((s) => !s.isPast)
                    .map((day) => (
                      <div
                        key={day.dateKey}
                        className="bg-[#111827] border border-slate-800 rounded-lg px-3 py-2"
                      >
                        <div className="font-mono text-white font-medium">{day.dateKey}</div>
                        <div className="text-[11px] text-slate-400">
                          {[
                            day.brokenMediaCount > 0 ? `${day.brokenMediaCount} media` : '',
                            day.brokenSeriesCount > 0 ? `${day.brokenSeriesCount} serie` : '',
                            day.brokenPlaylistCount > 0
                              ? `${day.brokenPlaylistCount} playlist`
                              : '',
                            day.brokenAdBreakCount > 0 ? `${day.brokenAdBreakCount} corte(s)` : '',
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {report.seriesRemnants.length > 0 && (
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-2">
                <div className="text-xs font-semibold text-amber-300">
                  Series con detalles ({report.seriesRemnants.length})
                </div>
                <div className="space-y-1.5 max-h-48 overflow-y-auto text-xs">
                  {report.seriesRemnants.map((s) => (
                    <div
                      key={s.seriesId}
                      className="bg-[#111827] border border-slate-800 rounded-lg px-3 py-2"
                    >
                      <div className="text-white font-medium truncate">{s.title}</div>
                      <div className="text-[11px] text-slate-400">
                        {[
                          s.isEmpty ? 'sin capítulos' : '',
                          s.cursorOutOfRange ? 'siguiente capítulo fuera de rango' : '',
                          s.missingPathEpisodes > 0
                            ? `${s.missingPathEpisodes} ep. sin ruta`
                            : '',
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {hasTrafficOrphans && (
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-semibold text-amber-300">
                    Reglas de tráfico y publicidad
                  </div>
                  <button
                    type="button"
                    onClick={handleCleanTrafficOnly}
                    className="text-[11px] text-amber-400 hover:text-amber-300 underline"
                  >
                    Limpiar
                  </button>
                </div>
                <div className="text-xs text-slate-400 space-y-1">
                  {report.orphanTrafficSpotRuleIds.length > 0 && (
                    <div>
                      • {report.orphanTrafficSpotRuleIds.length} regla(s) de spot apuntan a videos
                      eliminados
                    </div>
                  )}
                  {report.orphanTrafficFillerIds.length > 0 && (
                    <div>
                      • {report.orphanTrafficFillerIds.length} relleno(s) automático(s) eliminados
                    </div>
                  )}
                  {report.orphanTrafficIdentId && (
                    <div>• El identificador de estación configurado ya no existe</div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 3. Duplicate Media Files */}
      {report.duplicateMediaGroups.length > 0 && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <Copy className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-white">
                  Registros duplicados en Catálogo Media ({totalDuplicateCount})
                </h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Varios registros apuntan a la misma ruta de archivo. Se conservará el que esté en
                  uso y se borrarán las copias sobrantes.
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (!confirmDeleteDuplicates) {
                  setConfirmDeleteDuplicates(true);
                  return;
                }
                void handleDeleteDuplicates();
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 ${
                confirmDeleteDuplicates
                  ? 'bg-red-600 hover:bg-red-500 text-white'
                  : 'bg-amber-600 hover:bg-amber-500 text-white'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {confirmDeleteDuplicates
                ? `¿Confirmar borrado de ${totalDuplicateCount}?`
                : `Eliminar ${totalDuplicateCount} duplicados`}
            </button>
          </div>

          <div className="space-y-2 max-h-56 overflow-y-auto">
            {report.duplicateMediaGroups.map((g) => (
              <div
                key={g.normalizedPath}
                className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3.5 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="font-mono text-slate-200 truncate">{g.normalizedPath}</div>
                  <div className="text-[11px] text-slate-400">
                    {g.duplicateItems.length} copia(s) extra:{' '}
                    {g.duplicateItems.map((i) => i.title).join(', ')}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* 4. Categories Maintenance */}
      {(report.emptyCategories.length > 0 || report.missingCategoryLabels.length > 0) && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-start gap-3">
            <Tag className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-white">Categorías de Catálogo Media</h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Limpia pestañas vacías o registra categorías que existen en tus videos pero no están
                guardadas en la lista principal.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {report.emptyCategories.length > 0 && (
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">
                    Categorías sin videos ({report.emptyCategories.length})
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (!confirmDeleteEmptyCats) {
                        setConfirmDeleteEmptyCats(true);
                        return;
                      }
                      void handleDeleteAllEmptyCategories();
                    }}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                      confirmDeleteEmptyCats
                        ? 'bg-red-600 text-white'
                        : 'bg-slate-800 text-red-300 hover:bg-slate-700'
                    }`}
                  >
                    {confirmDeleteEmptyCats ? '¿Confirmar borrar todas?' : 'Eliminar vacías'}
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {report.emptyCategories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      disabled={busy}
                      onClick={() => void onDeleteCategory(cat)}
                      className="px-2.5 py-1 rounded-md bg-[#111827] hover:bg-red-950/50 border border-slate-800 hover:border-red-700/60 text-xs text-slate-300 hover:text-red-200 inline-flex items-center gap-1.5 transition-colors"
                      title={`Eliminar categoría "${cat}"`}
                    >
                      {cat}
                      <Trash2 className="w-3 h-3 opacity-70" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {report.missingCategoryLabels.length > 0 && (
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">
                    Etiquetas no registradas ({report.missingCategoryLabels.length})
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleRegisterMissingCategories()}
                    className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-medium"
                  >
                    Registrar todas
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {report.missingCategoryLabels.map((lbl) => (
                    <button
                      key={lbl}
                      type="button"
                      disabled={busy}
                      onClick={() => void onAddCategory(lbl)}
                      className="px-2.5 py-1 rounded-md bg-[#111827] hover:bg-emerald-950/50 border border-slate-800 text-xs text-slate-300 hover:text-emerald-200 inline-flex items-center gap-1.5 transition-colors"
                    >
                      {lbl}
                      <span className="text-[10px] text-emerald-400">+</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* 5. Unused Media Items (Folder/Playlist Deletion Remnants) */}
      <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <FolderX className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                Archivos sueltos sin uso en ningún lado ({report.unusedMediaItems.length})
              </h2>
              <p className="text-xs text-slate-400 mt-0.5 max-w-2xl">
                Cuando antes borrabas una playlist o carpeta importada, sus videos seguían
                guardados en Catálogo Media. Aquí puedes revisarlos y eliminar solo los que ya no
                necesites.
              </p>
            </div>
          </div>

          {selectedUnusedIds.size > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (!confirmDeleteUnused) {
                  setConfirmDeleteUnused(true);
                  return;
                }
                void handleDeleteSelectedUnused();
              }}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 ${
                confirmDeleteUnused
                  ? 'bg-red-600 hover:bg-red-500 text-white'
                  : 'bg-slate-800 hover:bg-slate-700 text-red-300 border border-red-700/50'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {confirmDeleteUnused
                ? `¿Borrar ${selectedUnusedIds.size} archivo(s)?`
                : `Eliminar seleccionados (${selectedUnusedIds.size})`}
            </button>
          )}
        </div>

        {report.unusedMediaItems.length === 0 ? (
          <div className="text-xs text-emerald-400 flex items-center gap-2 bg-[#0B0F17] border border-slate-800 rounded-lg px-3.5 py-3">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            Todos los archivos de tu Catálogo Media están asignados a al menos una playlist, tanda,
            plantilla o parrilla activa.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={unusedSearch}
                  onChange={(e) => setUnusedSearch(e.target.value)}
                  placeholder="Buscar por título, categoría o ruta..."
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg pl-9 pr-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <select
                value={unusedCatFilter}
                onChange={(e) => setUnusedCatFilter(e.target.value)}
                aria-label="Filtrar archivos sin uso por categoría"
                className="bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
              >
                <option value="all">Todas las categorías</option>
                {unusedCategoryOptions.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={handleToggleSelectAllFiltered}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 font-medium whitespace-nowrap"
              >
                {filteredUnusedItems.length > 0 &&
                selectedFilteredCount === filteredUnusedItems.length
                  ? 'Quitar selección'
                  : `Seleccionar visibles (${filteredUnusedItems.length})`}
              </button>
            </div>

            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/80 max-h-96 overflow-y-auto">
              {filteredUnusedItems.length === 0 ? (
                <div className="p-4 text-xs text-slate-500 text-center">
                  No hay archivos sin uso que coincidan con el filtro.
                </div>
              ) : (
                filteredUnusedItems.map((m) => {
                  const checked = selectedUnusedIds.has(m.id);
                  return (
                    <label
                      key={m.id}
                      className={`flex items-center gap-3 px-3.5 py-2.5 text-xs cursor-pointer transition-colors ${
                        checked ? 'bg-amber-950/20' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleUnusedSelection(m.id)}
                        className="w-4 h-4 accent-amber-500 shrink-0"
                      />
                      <Film className="w-4 h-4 text-slate-500 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="text-slate-100 font-medium truncate">{m.title}</div>
                        <div className="text-[11px] text-slate-500 font-mono truncate">
                          {getItemCategoryLabel(m)} · {secondsToTimecode(m.durationSec)} ·{' '}
                          {m.filePath || 'Sin ruta'}
                        </div>
                      </div>
                    </label>
                  );
                })
              )}
            </div>
          </div>
        )}
      </section>

      {onResetLocalWorkspace && (
        <section className="bg-[#101218] border border-rose-500/25 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1 min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-white">
              Empezar desde cero (vaciar datos locales)
            </h2>
            <p className="text-xs text-slate-400">
              Elimina todo el catálogo, series, playlists, publicidad, plantillas y parrillas guardadas en esta PC. Conserva tu configuración de vMix y el nombre del canal.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {confirmResetAllLocal && (
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmResetAllLocal(false)}
                className="px-3 py-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] text-slate-300 text-xs font-medium whitespace-nowrap shrink-0"
              >
                Cancelar
              </button>
            )}
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                if (!confirmResetAllLocal) {
                  setConfirmResetAllLocal(true);
                  return;
                }
                setConfirmResetAllLocal(false);
                setBusy(true);
                void onResetLocalWorkspace()
                  .then(() => {
                    setNotice('Espacio local reiniciado: todo está vacío y listo para empezar desde cero.');
                    onWorkspaceMutated?.('Reinicio completo local');
                  })
                  .finally(() => setBusy(false));
              }}
              className={`px-4 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50 ${
                confirmResetAllLocal
                  ? 'bg-rose-600 hover:bg-rose-500 text-white'
                  : 'bg-rose-950/45 hover:bg-rose-900/60 border border-rose-500/40 text-rose-200'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {confirmResetAllLocal ? 'Confirmar: vaciar todo' : 'Vaciar todo local'}
            </button>
          </div>
        </section>
      )}
    </div>
  );
};
