import React, { useMemo, useRef, useState } from 'react';
import {
  Film,
  FolderOpen,
  FolderPlus,
  ListPlus,
  Plus,
  RefreshCw,
  Scissors,
  Search,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { AdPod, MediaCategory, MediaItem, Playlist } from '../types/broadcast';
import {
  isElectronDesktop,
  pickDesktopFolderPath,
  scanBrowserFolderFiles,
  scanDesktopFolderWithMeta,
  scanFromBrowserFileList,
  scanFromDesktopDialog,
} from '../utils/localMediaScanner';
import { getItemCategoryLabel, inferBaseCategoryFromLabel } from '../utils/mediaCategories';
import { formatDurationCompact, generateId, secondsToTimecode } from '../utils/timecode';
import {
  getEffectiveTrimmedDuration,
  getMediaTrim,
  loadV3Settings,
  setMediaTrim,
} from '../utils/v3WorkspacePrefs';

interface MediaLibraryViewProps {
  mediaItems: MediaItem[];
  mediaCategories: string[];
  ownerId: string;
  onAddCategory: (name: string) => Promise<void>;
  onDeleteCategory: (
    name: string,
    options?: { mode?: 'reassign' | 'delete_items'; targetCategory?: string }
  ) => Promise<void>;
  onSaveMedia: (item: MediaItem, isNew: boolean) => Promise<void>;
  onSaveMediaBatch: (items: MediaItem[]) => Promise<MediaItem[]>;
  onDeleteMedia: (id: string) => Promise<void>;
  onSavePlaylist: (pl: Playlist, isNew: boolean) => Promise<void>;
  onSaveAdPod: (pod: AdPod, isNew: boolean) => Promise<void>;
  onReplaceDailyMedia: (
    mediaId: string,
    newFilePath: string,
    newDurationSec: number
  ) => Promise<number>;
  onRefreshDailyMedia: () => Promise<{
    scannedCount: number;
    updatedMediaCount: number;
    updatedDaysCount: number;
  }>;
  onOperationalPrefsChanged?: () => void;
}

const CATEGORY_LABELS: Record<MediaCategory, string> = {
  program: 'Programa',
  movie: 'Película',
  ad: 'Spot Publicitario',
  bumper: 'Corto / Cortinilla',
};

export const MediaLibraryView: React.FC<MediaLibraryViewProps> = ({
  mediaItems,
  mediaCategories,
  ownerId,
  onAddCategory,
  onDeleteCategory,
  onSaveMedia,
  onSaveMediaBatch,
  onDeleteMedia,
  onSavePlaylist,
  onSaveAdPod,
  onReplaceDailyMedia,
  onRefreshDailyMedia,
  onOperationalPrefsChanged,
}) => {
  const [search, setSearch] = useState('');
  const [activeCategoryTab, setActiveCategoryTab] = useState<string>('all');
  const [filterCat, setFilterCat] = useState<MediaCategory | 'all'>('all');
  const [scanning, setScanning] = useState(false);
  const [refreshingDaily, setRefreshingDaily] = useState(false);
  const [scanMsg, setScanMsg] = useState<string | null>(null);

  const [newCategoryOpen, setNewCategoryOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [pendingDeleteCat, setPendingDeleteCat] = useState<string | null>(null);
  const [reassignTargetCat, setReassignTargetCat] = useState<string>('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetRef = useRef<MediaItem | null>(null);
  const inDesktop = isElectronDesktop();

  const [title, setTitle] = useState('');
  const [categoryLabel, setCategoryLabel] = useState<string>(mediaCategories[0] || 'Música');
  const [category, setCategory] = useState<MediaCategory>('program');
  const [filePath, setFilePath] = useState('C:\\vMixMedia\\');
  const [durationSec, setDurationSec] = useState(1800);
  const [vmixInputName, setVmixInputName] = useState('Auto');
  const [allowAdInterrupt, setAllowAdInterrupt] = useState(true);
  const [trimSettings, setTrimSettings] = useState(() => loadV3Settings());
  const [trimItem, setTrimItem] = useState<MediaItem | null>(null);
  const [trimStartDraft, setTrimStartDraft] = useState('0');
  const [trimEndDraft, setTrimEndDraft] = useState('0');
  const [isDailyReplaceable, setIsDailyReplaceable] = useState(false);
  const [dailyWatchFolder, setDailyWatchFolder] = useState('');

  const categoryCounts = useMemo(() => {
    const counts = new Map<string, number>();
    mediaItems.forEach((m) => {
      const lbl = getItemCategoryLabel(m);
      counts.set(lbl, (counts.get(lbl) || 0) + 1);
    });
    return counts;
  }, [mediaItems]);

  const effectiveCategories = useMemo(() => {
    const set = new Set<string>(mediaCategories);
    mediaItems.forEach((m) => set.add(getItemCategoryLabel(m)));
    return Array.from(set);
  }, [mediaCategories, mediaItems]);

  const filtered = useMemo(() => {
    return mediaItems.filter((item) => {
      const matchesTab =
        activeCategoryTab === 'all' || getItemCategoryLabel(item) === activeCategoryTab;
      const matchesCat = filterCat === 'all' || item.category === filterCat;
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        item.title.toLowerCase().includes(q) ||
        item.filePath.toLowerCase().includes(q) ||
        getItemCategoryLabel(item).toLowerCase().includes(q) ||
        (item.dailyWatchFolder || '').toLowerCase().includes(q);
      return matchesTab && matchesCat && matchesSearch;
    });
  }, [activeCategoryTab, filterCat, mediaItems, search]);

  const dailyCount = useMemo(
    () => mediaItems.filter((m) => m.isDailyReplaceable).length,
    [mediaItems]
  );

  const selectCategoryTab = (catName: string) => {
    setActiveCategoryTab(catName);
    if (catName !== 'all') {
      setCategoryLabel(catName);
      const inferred = inferBaseCategoryFromLabel(catName);
      setCategory(inferred);
      setAllowAdInterrupt(inferred === 'program' || inferred === 'movie');
    }
  };

  const targetImportCategory =
    activeCategoryTab !== 'all' ? activeCategoryTab : categoryLabel || 'Programas';
  const targetImportBaseType =
    activeCategoryTab !== 'all'
      ? inferBaseCategoryFromLabel(activeCategoryTab)
      : category;

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newCategoryName.trim();
    if (!cleaned) return;
    await onAddCategory(cleaned);
    selectCategoryTab(cleaned);
    setNewCategoryName('');
    setNewCategoryOpen(false);
    setScanMsg(`Categoría "${cleaned}" agregada. Ya puedes jalar videos sueltos o carpetas completas dentro de ella.`);
  };

  const importScannedItems = async (
    scanned: { title: string; filePath: string; durationSec: number }[],
    assignedLabel: string,
    assignedBaseType: MediaCategory
  ) => {
    if (scanned.length === 0) return;
    const toBatch: MediaItem[] = scanned.map((item) => ({
      id: generateId('med'),
      ownerId,
      title: item.title,
      category: assignedBaseType,
      categoryLabel: assignedLabel,
      filePath: item.filePath,
      durationSec: Math.max(1, item.durationSec),
      vmixInputName: assignedBaseType === 'ad' ? 'Tanda_Ads' : vmixInputName.trim() || 'Auto',
      allowAdInterrupt: assignedBaseType === 'program' || assignedBaseType === 'movie',
      isDailyReplaceable,
      dailyWatchFolder: dailyWatchFolder.trim(),
    }));
    await onSaveMediaBatch(toBatch);
    setScanMsg(
      `Importados ${scanned.length} archivos en la categoría "${assignedLabel}" con duración real detectada.`
    );
  };

  const handleDesktopScan = async (mode: 'files' | 'folder') => {
    setScanning(true);
    setScanMsg(null);
    try {
      const scanned = await scanFromDesktopDialog(mode);
      await importScannedItems(scanned, targetImportCategory, targetImportBaseType);
    } finally {
      setScanning(false);
    }
  };

  const handleBrowserFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setScanning(true);
    setScanMsg(null);
    try {
      const scanned = await scanFromBrowserFileList(files, filePath || 'C:\\vMixMedia\\');
      await importScannedItems(scanned, targetImportCategory, targetImportBaseType);
    } finally {
      setScanning(false);
      e.target.value = '';
    }
  };

  const handleBrowserFolder = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setScanning(true);
    setScanMsg(null);
    try {
      const res = await scanBrowserFolderFiles(
        files,
        filePath && filePath !== 'C:\\vMixMedia\\' ? filePath : 'C:\\vMixMedia\\'
      );
      if (res && res.files.length > 0) {
        await importScannedItems(res.files, targetImportCategory, targetImportBaseType);
      }
    } finally {
      setScanning(false);
      e.target.value = '';
    }
  };

  const handleCreatePlaylistFromActiveCategory = async () => {
    if (activeCategoryTab === 'all') return;
    const itemsInCat = mediaItems.filter((m) => getItemCategoryLabel(m) === activeCategoryTab);
    if (itemsInCat.length === 0) {
      setScanMsg(`La categoría "${activeCategoryTab}" aún no tiene videos.`);
      return;
    }

    const baseType = inferBaseCategoryFromLabel(activeCategoryTab);
    if (baseType === 'ad') {
      const pod: AdPod = {
        id: generateId('pod'),
        ownerId,
        name: `Tanda ${activeCategoryTab}`,
        introMediaId: '',
        outroMediaId: '',
        spotIds: itemsInCat.map((m) => m.id).slice(0, 50),
        prerollOverlapSec: 2,
      };
      await onSaveAdPod(pod, true);
      setScanMsg(
        `Tanda publicitaria "${pod.name}" creada con ${pod.spotIds.length} spots de esta categoría.`
      );
      return;
    }

    const pl: Playlist = {
      id: generateId('pl'),
      ownerId,
      name: `Playlist ${activeCategoryTab}`,
      mode:
        activeCategoryTab.toLowerCase().includes('música') ||
        activeCategoryTab.toLowerCase().includes('musica') ||
        activeCategoryTab.toLowerCase().includes('corto')
          ? 'shuffle'
          : 'sequential',
      cutMode: baseType === 'movie' ? 'finish_current' : 'hard_cut',
      targetSlotStart: '06:00',
      targetSlotEnd: '23:50',
      mediaIds: itemsInCat.map((m) => m.id).slice(0, 200),
    };
    await onSavePlaylist(pl, true);
    setScanMsg(
      `Playlist "${pl.name}" creada con ${pl.mediaIds.length} videos lista para usarse en la programación semanal o diaria.`
    );
  };

  const handlePickWatchFolder = async () => {
    const picked = await pickDesktopFolderPath();
    if (picked) {
      setDailyWatchFolder(picked);
      setIsDailyReplaceable(true);
    }
  };

  const handleManualDailyRefresh = async () => {
    setRefreshingDaily(true);
    setScanMsg(null);
    try {
      if (!inDesktop) {
        setScanMsg(
          'En la app de PC (.exe) este botón escanea tus carpetas vigiladas automáticamente. En navegador web usa "Reemplazar hoy" en cada video diario.'
        );
        return;
      }
      const res = await onRefreshDailyMedia();
      if (res.scannedCount === 0) {
        setScanMsg('Marca primero tus programas diarios con "Video diario" para actualizarlos automáticamente.');
      } else {
        setScanMsg(
          `Revisados ${res.scannedCount} videos diarios: ${res.updatedMediaCount} cambiaron en disco y se actualizaron ${res.updatedDaysCount} parrillas próximas.`
        );
      }
    } finally {
      setRefreshingDaily(false);
    }
  };

  const handleReplaceSingleDailyClick = async (item: MediaItem) => {
    if (inDesktop) {
      setScanning(true);
      try {
        const scanned = await scanFromDesktopDialog('files');
        if (scanned[0]) {
          const daysUpdated = await onReplaceDailyMedia(
            item.id,
            scanned[0].filePath,
            scanned[0].durationSec
          );
          setScanMsg(
            `"${item.title}" actualizado (${secondsToTimecode(scanned[0].durationSec)}) y aplicado a ${daysUpdated} parrillas futuras.`
          );
        }
      } finally {
        setScanning(false);
      }
      return;
    }

    replaceTargetRef.current = item;
    replaceInputRef.current?.click();
  };

  const handleBrowserReplaceFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const target = replaceTargetRef.current;
    const files = e.target.files;
    if (!target || !files || files.length === 0) return;

    setScanning(true);
    try {
      const folderBase = target.filePath.includes('\\')
        ? target.filePath.slice(0, target.filePath.lastIndexOf('\\') + 1)
        : 'C:\\vMixMedia\\';
      const scanned = await scanFromBrowserFileList(files, folderBase);
      if (scanned[0]) {
        const daysUpdated = await onReplaceDailyMedia(
          target.id,
          scanned[0].filePath,
          scanned[0].durationSec
        );
        setScanMsg(
          `"${target.title}" reemplazado (${secondsToTimecode(scanned[0].durationSec)}) y sincronizado en ${daysUpdated} parrillas.`
        );
      }
    } finally {
      setScanning(false);
      replaceTargetRef.current = null;
      e.target.value = '';
    }
  };

  const handleToggleDailyFlag = async (item: MediaItem) => {
    await onSaveMedia(
      {
        ...item,
        isDailyReplaceable: !item.isDailyReplaceable,
      },
      false
    );
  };

  const handleChangeItemCategory = async (item: MediaItem, newLabel: string) => {
    const nextBase = inferBaseCategoryFromLabel(newLabel);
    await onSaveMedia(
      {
        ...item,
        categoryLabel: newLabel,
        category: nextBase,
      },
      false
    );
  };

  const handleAddMedia = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !filePath.trim()) return;
    await onSaveMedia(
      {
        id: generateId('med'),
        ownerId,
        title: title.trim(),
        category,
        categoryLabel: targetImportCategory,
        filePath: filePath.trim(),
        durationSec: Math.max(1, durationSec),
        vmixInputName: vmixInputName.trim(),
        allowAdInterrupt,
        isDailyReplaceable,
        dailyWatchFolder: dailyWatchFolder.trim(),
      },
      true
    );
    setTitle('');
  };

  return (
    <div className="space-y-5">
      <div className="pb-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">
            Catálogo Media por Categorías
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Organiza tus videos en categorías (Música, Películas, Infantil, Liturgia de las Horas, Prédicas, Cortos, Publicidad o las que agregues) jalando videos sueltos o carpetas completas.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="video/*,audio/*"
            onChange={(e) => void handleBrowserFiles(e)}
            className="hidden"
          />
          <input
            ref={(el) => {
              folderInputRef.current = el;
              if (el) el.setAttribute('webkitdirectory', '');
            }}
            type="file"
            multiple
            accept="video/*,audio/*"
            onChange={(e) => void handleBrowserFolder(e)}
            className="hidden"
          />
          <input
            ref={replaceInputRef}
            type="file"
            accept="video/*,audio/*"
            onChange={(e) => void handleBrowserReplaceFile(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={refreshingDaily}
            onClick={() => void handleManualDailyRefresh()}
            className="px-3 py-2 bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-300 text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshingDaily ? 'animate-spin' : ''}`} />
            {refreshingDaily ? 'Sincronizando...' : `Actualizar Diarios (${dailyCount})`}
          </button>
          <button
            type="button"
            onClick={() => setNewCategoryOpen((v) => !v)}
            className="px-3 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Tag className="w-3.5 h-3.5" />
            + Agregar Categoría
          </button>
        </div>
      </div>

      {/* Add Custom Category Bar */}
      {newCategoryOpen && (
        <form
          onSubmit={handleCreateCategory}
          className="bg-[#111827] border border-amber-500/40 rounded-xl p-4 flex flex-wrap items-center gap-3"
        >
          <input
            type="text"
            required
            maxLength={60}
            value={newCategoryName}
            onChange={(e) => setNewCategoryName(e.target.value)}
            placeholder="Nombre de nueva categoría (ej. Santo Rosario, Noticiero, Documentales)"
            className="flex-1 min-w-[240px] bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
          />
          <button
            type="submit"
            className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
          >
            Crear Categoría
          </button>
          <button
            type="button"
            onClick={() => setNewCategoryOpen(false)}
            className="px-3 py-2 text-xs text-slate-400 hover:text-white"
          >
            Cancelar
          </button>
        </form>
      )}

      {/* Category Tabs Bar */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-3 space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => selectCategoryTab('all')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
              activeCategoryTab === 'all'
                ? 'bg-amber-600 border-amber-500 text-white'
                : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700'
            }`}
          >
            Todas ({mediaItems.length})
          </button>

          {effectiveCategories.map((catName) => {
            const count = categoryCounts.get(catName) || 0;
            const active = activeCategoryTab === catName;
            const isSaved = mediaCategories.some(
              (c) => c.trim().toLowerCase() === catName.trim().toLowerCase()
            );
            return (
              <div key={catName} className="inline-flex items-center">
                <button
                  type="button"
                  onClick={() => selectCategoryTab(catName)}
                  className={`px-3 py-1.5 text-xs font-medium border border-r-0 rounded-l-lg transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-amber-600 border-amber-500 text-white'
                      : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {catName}{' '}
                  <span className={active ? 'text-amber-100' : 'text-slate-500'}>
                    ({count})
                  </span>
                  {!isSaved && (
                    <span className="ml-1 text-[10px] text-amber-400" title="Solo existe por videos asignados">
                      •
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const others = mediaCategories.filter(
                      (c) => c.trim().toLowerCase() !== catName.trim().toLowerCase()
                    );
                    setReassignTargetCat(others[0] || '');
                    setPendingDeleteCat(catName);
                  }}
                  title={`Eliminar categoría ${catName}`}
                  aria-label={`Eliminar categoría ${catName}`}
                  className={`px-1.5 py-1.5 rounded-r-lg border transition-colors ${
                    active
                      ? 'bg-amber-700/60 border-amber-500 text-amber-100 hover:bg-red-600 hover:border-red-500 hover:text-white'
                      : 'border-slate-800 bg-[#0B0F17] text-slate-500 hover:text-red-400'
                  }`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
        </div>

        {/* Inline Category Delete Confirmation */}
        {pendingDeleteCat && (() => {
          const count = categoryCounts.get(pendingDeleteCat) || 0;
          const remainingCats = mediaCategories.filter(
            (c) => c.trim().toLowerCase() !== pendingDeleteCat.trim().toLowerCase()
          );
          return (
            <div className="bg-red-950/30 border border-red-700/60 rounded-lg p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="space-y-1 min-w-[220px]">
                <div className="text-red-200 font-semibold">
                  ¿Eliminar la categoría "{pendingDeleteCat}"?
                </div>
                {count > 0 ? (
                  <p className="text-[11px] text-red-200/80">
                    Tiene <strong>{count}</strong> {count === 1 ? 'archivo' : 'archivos'}. Elige qué hacer con ellos:
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-300">
                    Esta categoría está vacía y se eliminará sin afectar tus videos.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {count > 0 && remainingCats.length > 0 && (
                  <>
                    <select
                      value={reassignTargetCat || remainingCats[0]}
                      onChange={(e) => setReassignTargetCat(e.target.value)}
                      className="bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                    >
                      {remainingCats.map((c) => (
                        <option key={c} value={c}>
                          Mover a: {c}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={async () => {
                        const target = pendingDeleteCat;
                        setPendingDeleteCat(null);
                        if (activeCategoryTab === target) selectCategoryTab('all');
                        await onDeleteCategory(target, {
                          mode: 'reassign',
                          targetCategory: reassignTargetCat || remainingCats[0],
                        });
                        setScanMsg(`Categoría "${target}" eliminada y ${count} archivos movidos a "${reassignTargetCat || remainingCats[0]}".`);
                      }}
                      className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white rounded-lg font-medium"
                    >
                      Mover y quitar
                    </button>
                  </>
                )}

                {count > 0 ? (
                  <button
                    type="button"
                    onClick={async () => {
                      const target = pendingDeleteCat;
                      setPendingDeleteCat(null);
                      if (activeCategoryTab === target) selectCategoryTab('all');
                      await onDeleteCategory(target, { mode: 'delete_items' });
                      setScanMsg(`Categoría "${target}" y sus ${count} archivos eliminados definitivamente.`);
                    }}
                    className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg font-semibold"
                  >
                    Borrar categoría + {count} videos
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      const target = pendingDeleteCat;
                      setPendingDeleteCat(null);
                      if (activeCategoryTab === target) selectCategoryTab('all');
                      await onDeleteCategory(target);
                      setScanMsg(`Categoría "${target}" eliminada.`);
                    }}
                    className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg font-semibold"
                  >
                    Confirmar eliminación
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setPendingDeleteCat(null)}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg"
                >
                  Cancelar
                </button>
              </div>
            </div>
          );
        })()}

        {/* Active Category Import & Playlist Action Strip */}
        <div className="pt-2.5 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-slate-300">
            Destino de importación:{' '}
            <strong className="text-amber-300">{targetImportCategory}</strong>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {inDesktop ? (
              <>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleDesktopScan('folder')}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                  {scanning ? 'Escaneando...' : `Jalar Carpeta a ${targetImportCategory}`}
                </button>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleDesktopScan('files')}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 text-emerald-400" />
                  Jalar Videos Sueltos
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => folderInputRef.current?.click()}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                >
                  <FolderPlus className="w-3.5 h-3.5 text-amber-400" />
                  {scanning ? 'Leyendo carpeta...' : `Jalar Carpeta a ${targetImportCategory}`}
                </button>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5 text-emerald-400" />
                  {scanning ? 'Leyendo...' : 'Jalar Videos Sueltos'}
                </button>
              </>
            )}

            {activeCategoryTab !== 'all' && (
              <button
                type="button"
                onClick={() => void handleCreatePlaylistFromActiveCategory()}
                className="px-3 py-1.5 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap"
              >
                <ListPlus className="w-3.5 h-3.5" />
                {inferBaseCategoryFromLabel(activeCategoryTab) === 'ad'
                  ? `Crear Tanda de ${activeCategoryTab}`
                  : `Crear Playlist de ${activeCategoryTab}`}
              </button>
            )}
          </div>
        </div>
      </div>

      {scanMsg && (
        <div className="bg-emerald-950/30 border border-emerald-700/60 rounded-lg px-4 py-2.5 text-xs text-emerald-300">
          {scanMsg}
        </div>
      )}

      {/* Search & Technical Type Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar título, ruta o categoría..."
            className="w-full bg-[#111827] border border-slate-700 rounded-lg pl-8 pr-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
          />
        </div>
        <div className="flex items-center gap-1 p-1 bg-[#111827] border border-slate-800 rounded-lg">
          {(['all', 'program', 'movie', 'ad', 'bumper'] as const).map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setFilterCat(cat)}
              className={`px-2.5 py-1 rounded text-xs font-medium transition-colors whitespace-nowrap ${
                filterCat === cat
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {cat === 'all' ? 'Todos' : CATEGORY_LABELS[cat]}
            </button>
          ))}
        </div>
      </div>

      {/* Add Media Form */}
      <form
        onSubmit={handleAddMedia}
        className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3"
      >
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-3 space-y-1">
            <label className="text-[11px] text-slate-400 block">Título (Video suelto)</label>
            <input
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej. Liturgia Laudes / Video 9 PM"
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="md:col-span-2 space-y-1">
            <label className="text-[11px] text-slate-400 block">Categoría</label>
            <select
              value={targetImportCategory}
              onChange={(e) => selectCategoryTab(e.target.value)}
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"
            >
              {effectiveCategories.map((catName) => (
                <option key={catName} value={catName}>
                  {catName}
                </option>
              ))}
            </select>
          </div>
          <div className="md:col-span-2 space-y-1">
            <label className="text-[11px] text-slate-400 block">Comportamiento</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as MediaCategory)}
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"
            >
              <option value="program">Programa</option>
              <option value="movie">Película</option>
              <option value="ad">Spot Publicitario</option>
              <option value="bumper">Corto / Cortinilla</option>
            </select>
          </div>
          <div className="md:col-span-2 space-y-1">
            <label className="text-[11px] text-slate-400 block">Ruta en PC vMix</label>
            <input
              type="text"
              required
              value={filePath}
              onChange={(e) => setFilePath(e.target.value)}
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono text-white"
            />
          </div>
          <div className="md:col-span-1 space-y-1">
            <label className="text-[11px] text-slate-400 block">Dur. (s)</label>
            <input
              type="number"
              min={1}
              value={durationSec}
              onChange={(e) => setDurationSec(Number(e.target.value) || 30)}
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-2 text-xs font-mono text-white"
            />
          </div>
          <div className="md:col-span-2 flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300">
              <input
                type="checkbox"
                checked={allowAdInterrupt}
                onChange={(e) => setAllowAdInterrupt(e.target.checked)}
                className="accent-amber-500"
              />
              Cortes
            </label>
            <button
              type="submit"
              className="px-3.5 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Añadir
            </button>
          </div>
        </div>

        <div className="pt-2 border-t border-slate-800/80 flex flex-wrap items-center gap-4 text-xs">
          <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={isDailyReplaceable}
              onChange={(e) => setIsDailyReplaceable(e.target.checked)}
              className="accent-amber-500"
            />
            Video fijo diario (reemplazable cada día tras la emisión de las 21:00)
          </label>
          {isDailyReplaceable && (
            <div className="flex items-center gap-2 flex-1 min-w-[260px]">
              <input
                type="text"
                value={dailyWatchFolder}
                onChange={(e) => setDailyWatchFolder(e.target.value)}
                placeholder="Carpeta vigilada opcional (ej. C:\VideosDiarios\Liturgia\) — toma el archivo más nuevo"
                className="flex-1 bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white"
              />
              {inDesktop && (
                <button
                  type="button"
                  onClick={() => void handlePickWatchFolder()}
                  className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-[11px] whitespace-nowrap"
                >
                  Elegir carpeta
                </button>
              )}
            </div>
          )}
        </div>
      </form>

      {/* Media Table */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                <th className="py-3 px-4">Título</th>
                <th className="py-3 px-4">Categoría</th>
                <th className="py-3 px-4">Ruta del Archivo</th>
                <th className="py-3 px-4">Video Diario</th>
                <th className="py-3 px-4">Cortes Pub.</th>
                <th className="py-3 px-4 text-right">Duración</th>
                <th className="py-3 px-4 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No hay archivos en esta categoría todavía. Usa "Jalar Carpeta" o "Jalar Videos Sueltos" arriba para llenarla.
                  </td>
                </tr>
              ) : (
                filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-4 font-medium text-white">
                      <div className="flex items-center gap-2">
                        <Film className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        <span>{item.title}</span>
                      </div>
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <select
                        value={getItemCategoryLabel(item)}
                        onChange={(e) => void handleChangeItemCategory(item, e.target.value)}
                        aria-label={`Categoría de ${item.title}`}
                        className="bg-[#0B0F17] border border-slate-700/80 rounded px-2 py-1 text-[11px] text-slate-200"
                      >
                        {effectiveCategories.map((catName) => (
                          <option key={catName} value={catName}>
                            {catName}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-[11px] text-slate-400 max-w-[240px] truncate">
                      {item.dailyWatchFolder ? `📁 ${item.dailyWatchFolder}` : item.filePath}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <label className="inline-flex items-center gap-1.5 text-slate-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(item.isDailyReplaceable)}
                            onChange={() => void handleToggleDailyFlag(item)}
                            className="accent-amber-500"
                          />
                          <span className={item.isDailyReplaceable ? 'text-amber-300 font-medium' : 'text-slate-500'}>
                            {item.isDailyReplaceable ? 'Diario' : 'Fijo'}
                          </span>
                        </label>
                        {item.isDailyReplaceable && (
                          <button
                            type="button"
                            onClick={() => void handleReplaceSingleDailyClick(item)}
                            className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[11px] whitespace-nowrap"
                          >
                            Reemplazar hoy
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 px-4 text-slate-400 whitespace-nowrap">
                      {item.allowAdInterrupt ? 'Permitidos' : 'No'}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                      {(() => {
                        const trim = getMediaTrim(item.id, trimSettings);
                        const hasTrim = trim.trimStartSec > 0 || trim.trimEndSec > 0;
                        const eff = getEffectiveTrimmedDuration(item.durationSec, trim);
                        return (
                          <div className="inline-flex flex-col items-end">
                            <span>
                              {secondsToTimecode(eff)} ({formatDurationCompact(eff)})
                            </span>
                            {hasTrim && (
                              <span className="text-[10px] text-amber-400">
                                In +{trim.trimStartSec}s · Out -{trim.trimEndSec}s
                              </span>
                            )}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="py-2.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => {
                          const cur = getMediaTrim(item.id, trimSettings);
                          setTrimStartDraft(String(cur.trimStartSec));
                          setTrimEndDraft(String(cur.trimEndSec));
                          setTrimItem(item);
                        }}
                        title="Recortar inicio/fin (In/Out)"
                        aria-label={`Recortar ${item.title}`}
                        className="p-1 text-slate-400 hover:text-amber-400 mr-1"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void onDeleteMedia(item.id)}
                        aria-label={`Eliminar ${item.title}`}
                        className="p-1 text-slate-500 hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {trimItem && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setTrimItem(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const s = Math.max(0, Math.min(trimItem.durationSec - 1, Number(trimStartDraft) || 0));
              const end = Math.max(
                0,
                Math.min(trimItem.durationSec - s - 1, Number(trimEndDraft) || 0)
              );
              const updated = setMediaTrim(trimItem.id, s, end);
              setTrimSettings(updated);
              setTrimItem(null);
              onOperationalPrefsChanged?.();
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm bg-[#111827] border border-slate-700 rounded-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Scissors className="w-4 h-4 text-amber-400" />
                Puntos In / Out
              </div>
              <button
                type="button"
                onClick={() => setTrimItem(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="text-xs text-slate-300">
              <div className="font-medium text-white truncate">{trimItem.title}</div>
              <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                Duración original: {secondsToTimecode(trimItem.durationSec)}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">Saltar inicio (seg)</label>
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, trimItem.durationSec - 1)}
                  value={trimStartDraft}
                  onChange={(e) => setTrimStartDraft(e.target.value)}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 font-mono text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">Cortar final (seg)</label>
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, trimItem.durationSec - 1)}
                  value={trimEndDraft}
                  onChange={(e) => setTrimEndDraft(e.target.value)}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 font-mono text-xs text-white"
                />
              </div>
            </div>
            <div className="text-xs text-emerald-400 font-mono">
              Duración efectiva:{' '}
              {secondsToTimecode(
                getEffectiveTrimmedDuration(trimItem.durationSec, {
                  trimStartSec: Math.max(0, Number(trimStartDraft) || 0),
                  trimEndSec: Math.max(0, Number(trimEndDraft) || 0),
                })
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const updated = setMediaTrim(trimItem.id, 0, 0);
                  setTrimSettings(updated);
                  setTrimItem(null);
                  onOperationalPrefsChanged?.();
                }}
                className="px-3 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs"
              >
                Restablecer
              </button>
              <button
                type="submit"
                className="flex-1 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
              >
                Guardar recorte
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
