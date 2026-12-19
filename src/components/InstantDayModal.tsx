import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  FileVideo,
  FolderOpen,
  GripVertical,
  Play,
  Plus,
  Radio,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import {
  AdPod,
  AdWindowPlacementMode,
  MediaItem,
  Playlist,
  ScheduleBlock,
  ScheduleDay,
} from '../types/broadcast';
import {
  buildInstantDayFromNow,
  buildTimedFolderDaySchedule,
  CustomDayTimeSlotSpec,
} from '../utils/autoScheduler';
import {
  isElectronDesktop,
  ScannedMediaFile,
  scanBrowserFolderFiles,
  scanDesktopFolderWithMeta,
  scanFromBrowserFileList,
  scanFromDesktopDialog,
} from '../utils/localMediaScanner';
import { getItemCategoryLabel, inferBaseCategoryFromLabel } from '../utils/mediaCategories';
import {
  DAY_NAMES_SHORT,
  formatDateSpanish,
  formatDurationCompact,
  generateId,
  getDateKey,
  pad2,
  parseDateKey,
  secondsToTimecode,
  timecodeToSeconds,
} from '../utils/timecode';

interface InstantDayModalProps {
  open: boolean;
  onClose: () => void;
  ownerId: string;
  mediaItems: MediaItem[];
  mediaCategories: string[];
  playlists: Playlist[];
  adPods: AdPod[];
  scheduleDays: ScheduleDay[];
  todayDay: ScheduleDay | null;
  initialTab?: 'now' | 'calendar';
  initialDateKey?: string;
  onImportFolderMedia: (items: MediaItem[]) => Promise<MediaItem[]>;
  onSavePlaylist: (pl: Playlist, isNew: boolean) => Promise<void>;
  onSaveAdPod: (pod: AdPod, isNew: boolean) => Promise<void>;
  onSaveDay: (day: ScheduleDay) => Promise<void>;
  onLaunchOnAir: (day: ScheduleDay, firstBlock: ScheduleBlock) => Promise<void>;
  onOpenDayInSchedule?: (dateKey: string) => void;
}

interface CalendarSlotDraft {
  id: string;
  startTime: string;
  endTime: string;
  sourceRef: string; // 'cat:Música' | 'pl:id' | 'loose:selected' | 'slot_loose:id'
  looseItems: MediaItem[];
  shuffle: boolean;
  onEndShort: 'loop_slot' | 'use_filler';
  allowAds: boolean;
  hardCutAtEnd: boolean;
}

const MONTH_NAMES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

function addHoursHHMM(hhmm: string, hoursToAdd: number): string {
  const sec = Math.min(23 * 3600 + 50 * 60, timecodeToSeconds(hhmm) + hoursToAdd * 3600);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return `${pad2(h)}:${pad2(m)}`;
}

export const InstantDayModal: React.FC<InstantDayModalProps> = ({
  open,
  onClose,
  ownerId,
  mediaItems,
  mediaCategories,
  playlists,
  adPods,
  scheduleDays,
  todayDay,
  initialTab = 'now',
  initialDateKey,
  onImportFolderMedia,
  onSavePlaylist,
  onSaveAdPod,
  onSaveDay,
  onLaunchOnAir,
  onOpenDayInSchedule,
}) => {
  const [activeTab, setActiveTab] = useState<'now' | 'calendar'>(initialTab);
  const [liveNow, setLiveNow] = useState<Date>(() => new Date());

  // Tab 1: En Hora Actual
  const [useCurrentTime, setUseCurrentTime] = useState(true);
  const [customStartTime, setCustomStartTime] = useState('08:00');
  const [endTime, setEndTime] = useState('23:50');
  const [preservePast, setPreservePast] = useState(false);

  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedPlaylistIds, setSelectedPlaylistIds] = useState<string[]>([]);
  const [extraFolderItems, setExtraFolderItems] = useState<MediaItem[]>([]);
  const [selectedLooseIds, setSelectedLooseIds] = useState<string[]>([]);
  const [looseSearch, setLooseSearch] = useState('');
  const [looseCatFilter, setLooseCatFilter] = useState<string>('all');
  const [shuffleMain, setShuffleMain] = useState(false);
  const [dropTargetIndex, setDropTargetIndex] = useState<number | null>(null);
  const [isDraggingOverDropzone, setIsDraggingOverDropzone] = useState(false);
  const dragPayloadRef = useRef<{ source: 'catalog' | 'queue'; id: string; fromIndex?: number } | null>(null);

  // Tab 2: Calendario & Día Específico por Horas
  const todayKeyStr = getDateKey(new Date());
  const [calendarDateKey, setCalendarDateKey] = useState<string>(
    initialDateKey || todayKeyStr
  );
  const [calViewMonth, setCalViewMonth] = useState<{ year: number; month: number }>(() => {
    const dt = parseDateKey(initialDateKey || todayKeyStr);
    return { year: dt.getFullYear(), month: dt.getMonth() };
  });
  const [calendarSlots, setCalendarSlots] = useState<CalendarSlotDraft[]>(() => [
    {
      id: generateId('cslot'),
      startTime: '05:45',
      endTime: '08:00',
      sourceRef: 'cat:Música',
      looseItems: [],
      shuffle: true,
      onEndShort: 'loop_slot',
      allowAds: false,
      hardCutAtEnd: true,
    },
    {
      id: generateId('cslot'),
      startTime: '08:00',
      endTime: '12:00',
      sourceRef: 'cat:Documentales',
      looseItems: [],
      shuffle: false,
      onEndShort: 'use_filler',
      allowAds: true,
      hardCutAtEnd: true,
    },
  ]);
  const [fillGapsWithFiller, setFillGapsWithFiller] = useState(true);
  const [fillUntilClose, setFillUntilClose] = useState(false);
  const [calendarCloseTime, setCalendarCloseTime] = useState('23:50');

  // Shared Filler + Ads + Import states
  const [fillerSource, setFillerSource] = useState<string>(() => {
    const fillerPl = playlists.find((p) => p.isFillerOnly);
    return fillerPl ? `pl:${fillerPl.id}` : '';
  });
  const [extraFillerItems, setExtraFillerItems] = useState<MediaItem[]>([]);

  const [adSource, setAdSource] = useState<string>(adPods[0]?.id || '');
  const [adCount, setAdCount] = useState<number>(4);
  const [adMode, setAdMode] = useState<AdWindowPlacementMode>('single_spot_rotate');
  const [spotsPerBreak, setSpotsPerBreak] = useState<number>(2);

  const [importCategory, setImportCategory] = useState<string>('Películas');
  const [busyImportTag, setBusyImportTag] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const pendingFolderTargetRef = useRef<{
    kind: 'main_folder' | 'filler_folder' | 'slot_folder';
    slotId?: string;
    categoryLabel?: string;
  }>({ kind: 'main_folder' });
  const pendingFilesTargetRef = useRef<{
    kind: 'now_loose' | 'slot_loose';
    slotId?: string;
  }>({ kind: 'now_loose' });

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const looseFilesInputRef = useRef<HTMLInputElement | null>(null);
  const inDesktop = isElectronDesktop();

  useEffect(() => {
    if (!open) return;
    setActiveTab(initialTab);
    if (initialDateKey) {
      setCalendarDateKey(initialDateKey);
      const dt = parseDateKey(initialDateKey);
      setCalViewMonth({ year: dt.getFullYear(), month: dt.getMonth() });
    }
    setErrorMsg(null);
    setSuccessMsg(null);
    setLiveNow(new Date());
    const t = setInterval(() => setLiveNow(new Date()), 1000);
    return () => clearInterval(t);
  }, [initialDateKey, initialTab, open]);

  const categoryBuckets = useMemo(() => {
    const map = new Map<string, MediaItem[]>();
    mediaItems.forEach((m) => {
      const lbl = getItemCategoryLabel(m);
      const list = map.get(lbl) || [];
      list.push(m);
      map.set(lbl, list);
    });
    return map;
  }, [mediaItems]);

  const mediaMap = useMemo(() => new Map(mediaItems.map((m) => [m.id, m])), [mediaItems]);

  const scheduleDayMap = useMemo(
    () => new Map(scheduleDays.map((d) => [d.dateKey, d])),
    [scheduleDays]
  );

  // Filtered catalog list for picking loose individual videos
  const filteredCatalogForLoose = useMemo(() => {
    const q = looseSearch.trim().toLowerCase();
    return mediaItems.filter((m) => {
      if (looseCatFilter !== 'all' && getItemCategoryLabel(m) !== looseCatFilter) {
        return false;
      }
      if (
        q &&
        !m.title.toLowerCase().includes(q) &&
        !m.filePath.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [looseCatFilter, looseSearch, mediaItems]);

  const selectedLooseItems = useMemo(
    () => selectedLooseIds.map((id) => mediaMap.get(id)).filter(Boolean) as MediaItem[],
    [mediaMap, selectedLooseIds]
  );

  const mainQueuePreview = useMemo(() => {
    const seen = new Set<string>();
    const list: MediaItem[] = [];
    const pushItem = (m: MediaItem | undefined) => {
      if (!m || seen.has(m.id)) return;
      seen.add(m.id);
      list.push(m);
    };

    // 1. Loose videos picked individually (in operator's exact order)
    selectedLooseItems.forEach(pushItem);
    // 2. Scanned folders, categories & playlists
    extraFolderItems.forEach(pushItem);
    selectedCategories.forEach((cat) => {
      (categoryBuckets.get(cat) || []).forEach(pushItem);
    });
    selectedPlaylistIds.forEach((plId) => {
      const pl = playlists.find((p) => p.id === plId);
      pl?.mediaIds.forEach((id) => pushItem(mediaMap.get(id)));
    });
    return list;
  }, [
    categoryBuckets,
    extraFolderItems,
    mediaMap,
    playlists,
    selectedCategories,
    selectedLooseItems,
    selectedPlaylistIds,
  ]);

  const fillerPoolPreview = useMemo(() => {
    if (fillerSource === 'extra_folder') return extraFillerItems;
    if (fillerSource.startsWith('cat:')) {
      return categoryBuckets.get(fillerSource.slice(4)) || [];
    }
    if (fillerSource.startsWith('pl:')) {
      const pl = playlists.find((p) => p.id === fillerSource.slice(3));
      if (!pl) return [];
      return pl.mediaIds.map((id) => mediaMap.get(id)).filter(Boolean) as MediaItem[];
    }
    return [];
  }, [categoryBuckets, extraFillerItems, fillerSource, mediaMap, playlists]);

  // Monthly calendar cells (Monday first)
  const calendarCells = useMemo(() => {
    const { year, month } = calViewMonth;
    const firstOfMonth = new Date(year, month, 1, 12, 0, 0);
    const jsDay = firstOfMonth.getDay(); // 0=Sun..6=Sat
    const leadingEmpty = jsDay === 0 ? 6 : jsDay - 1;
    const daysInMonth = new Date(year, month + 1, 0).getDate();

    const cells: { dateKey: string | null; dayNum: number | null }[] = [];
    for (let i = 0; i < leadingEmpty; i++) {
      cells.push({ dateKey: null, dayNum: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        dateKey: `${year}-${pad2(month + 1)}-${pad2(d)}`,
        dayNum: d,
      });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ dateKey: null, dayNum: null });
    }
    return cells;
  }, [calViewMonth]);

  const liveStartSec =
    liveNow.getHours() * 3600 + liveNow.getMinutes() * 60 + liveNow.getSeconds();
  const effectiveStartSec = useCurrentTime ? liveStartSec : timecodeToSeconds(customStartTime);
  const effectiveEndSec = Math.max(effectiveStartSec + 60, timecodeToSeconds(endTime || '23:50'));
  const remainingWindowSec = Math.max(0, effectiveEndSec - effectiveStartSec);
  const mainTotalSec = mainQueuePreview.reduce((acc, m) => acc + m.durationSec, 0);
  const looseTotalSec = selectedLooseItems.reduce((acc, m) => acc + m.durationSec, 0);

  const looseTimeline = useMemo(() => {
    let cursor = effectiveStartSec;
    return selectedLooseItems.map((item) => {
      const startSec = cursor;
      const endSec = cursor + Math.max(1, item.durationSec);
      cursor = endSec;
      return {
        item,
        startSec,
        endSec,
        startLabel: secondsToTimecode(startSec),
        endLabel: secondsToTimecode(endSec),
        exceedsEnd: endSec > effectiveEndSec,
      };
    });
  }, [effectiveEndSec, effectiveStartSec, selectedLooseItems]);

  const fillPct = remainingWindowSec > 0 ? Math.min(100, Math.round((looseTotalSec / remainingWindowSec) * 100)) : 0;
  const remainingAfterLooseSec = Math.max(0, remainingWindowSec - looseTotalSec);
  const overflowSec = Math.max(0, looseTotalSec - remainingWindowSec);
  const lastTimelineEndSec = looseTimeline.length > 0 ? looseTimeline[looseTimeline.length - 1].endSec : effectiveStartSec;

  if (!open) return null;

  const toggleCategory = (cat: string) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat]
    );
  };

  const togglePlaylist = (id: string) => {
    setSelectedPlaylistIds((prev) =>
      prev.includes(id) ? prev.filter((p) => p !== id) : [...prev, id]
    );
  };

  const toggleLooseItem = (id: string) => {
    setSelectedLooseIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const insertLooseItemAt = (mediaId: string, targetIdx?: number) => {
    setSelectedLooseIds((prev) => {
      const without = prev.filter((x) => x !== mediaId);
      if (targetIdx === undefined || targetIdx < 0 || targetIdx > without.length) {
        return [...without, mediaId];
      }
      const next = [...without];
      next.splice(targetIdx, 0, mediaId);
      return next;
    });
  };

  const reorderLooseItem = (fromIdx: number, toIdx: number) => {
    setSelectedLooseIds((prev) => {
      if (fromIdx < 0 || fromIdx >= prev.length || toIdx < 0 || toIdx >= prev.length || fromIdx === toIdx) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIdx, 1);
      next.splice(toIdx, 0, moved);
      return next;
    });
  };

  const handleCatalogDragStart = (e: React.DragEvent, id: string) => {
    dragPayloadRef.current = { source: 'catalog', id };
    e.dataTransfer.effectAllowed = 'copyMove';
    try {
      e.dataTransfer.setData('text/plain', `catalog:${id}`);
    } catch {
      // Ignore browser dataTransfer restrictions
    }
  };

  const handleQueueDragStart = (e: React.DragEvent, id: string, fromIndex: number) => {
    dragPayloadRef.current = { source: 'queue', id, fromIndex };
    e.dataTransfer.effectAllowed = 'move';
    try {
      e.dataTransfer.setData('text/plain', `queue:${fromIndex}:${id}`);
    } catch {
      // Ignore browser dataTransfer restrictions
    }
  };

  const parseDragPayload = (e: React.DragEvent): { source: 'catalog' | 'queue'; id: string; fromIndex?: number } | null => {
    if (dragPayloadRef.current) return dragPayloadRef.current;
    try {
      const raw = e.dataTransfer.getData('text/plain') || '';
      if (raw.startsWith('catalog:')) {
        return { source: 'catalog', id: raw.slice('catalog:'.length) };
      }
      if (raw.startsWith('queue:')) {
        const parts = raw.split(':');
        const fromIdx = Number(parts[1]);
        const id = parts.slice(2).join(':');
        if (!Number.isNaN(fromIdx) && id) {
          return { source: 'queue', id, fromIndex: fromIdx };
        }
      }
    } catch {
      // Fallback ignored
    }
    return null;
  };

  const clearDragState = () => {
    dragPayloadRef.current = null;
    setDropTargetIndex(null);
    setIsDraggingOverDropzone(false);
  };

  const handleDropAtIndex = (e: React.DragEvent, targetIdx?: number) => {
    e.preventDefault();
    e.stopPropagation();
    const payload = parseDragPayload(e);
    clearDragState();
    if (!payload) return;

    if (payload.source === 'catalog') {
      insertLooseItemAt(payload.id, targetIdx);
    } else if (payload.source === 'queue' && payload.fromIndex !== undefined) {
      const finalIdx = targetIdx === undefined ? selectedLooseIds.length - 1 : Math.min(targetIdx, selectedLooseIds.length - 1);
      reorderLooseItem(payload.fromIndex, finalIdx);
    }
  };

  const moveLooseItem = (id: string, dir: -1 | 1) => {
    setSelectedLooseIds((prev) => {
      const idx = prev.indexOf(id);
      if (idx === -1) return prev;
      const target = idx + dir;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[idx], next[target]] = [next[target], next[idx]];
      return next;
    });
  };

  // Folder import handler (for Now tab, Filler, or a specific Calendar time slot)
  const handleScannedFolder = async (
    target: { kind: 'main_folder' | 'filler_folder' | 'slot_folder'; slotId?: string; categoryLabel?: string },
    folderName: string,
    scanned: ScannedMediaFile[]
  ) => {
    const label =
      target.kind === 'filler_folder'
        ? 'Relleno'
        : target.categoryLabel || (target.kind === 'slot_folder' ? folderName || 'Programas' : importCategory);
    const baseCategory =
      target.kind === 'filler_folder' ? 'bumper' : inferBaseCategoryFromLabel(label);

    const toImport: MediaItem[] = scanned.map((f) => ({
      id: generateId('med'),
      ownerId,
      title: f.title,
      category: baseCategory,
      categoryLabel: label,
      filePath: f.filePath,
      durationSec: Math.max(1, f.durationSec),
      vmixInputName: 'Auto',
      allowAdInterrupt: baseCategory === 'program' || baseCategory === 'movie',
    }));

    const resolved = await onImportFolderMedia(toImport);
    if (resolved.length === 0) return;

    const pl: Playlist = {
      id: generateId('pl'),
      ownerId,
      name: folderName || (target.kind === 'filler_folder' ? 'Carpeta Relleno' : `Carpeta ${label}`),
      mode: target.kind === 'filler_folder' || baseCategory !== 'movie' ? 'shuffle' : 'sequential',
      cutMode: baseCategory === 'movie' ? 'finish_current' : 'hard_cut',
      targetSlotStart: `${pad2(liveNow.getHours())}:${pad2(liveNow.getMinutes())}`,
      targetSlotEnd: endTime || '23:50',
      mediaIds: resolved.map((m) => m.id).slice(0, 200),
      isFillerOnly: target.kind === 'filler_folder',
    };
    await onSavePlaylist(pl, true);

    if (target.kind === 'filler_folder') {
      setExtraFillerItems(resolved);
      setFillerSource(`pl:${pl.id}`);
    } else if (target.kind === 'slot_folder' && target.slotId) {
      setCalendarSlots((prev) =>
        prev.map((s) => (s.id === target.slotId ? { ...s, sourceRef: `pl:${pl.id}` } : s))
      );
    } else {
      setExtraFolderItems((prev) => [...prev, ...resolved]);
      setSelectedPlaylistIds((prev) => (prev.includes(pl.id) ? prev : [...prev, pl.id]));
    }
  };

  // Individual loose files import handler (from ANY PC folder without loading the whole folder)
  const handleScannedLooseFiles = async (
    target: { kind: 'now_loose' | 'slot_loose'; slotId?: string },
    scanned: ScannedMediaFile[]
  ) => {
    const label = importCategory || 'Programas';
    const baseCategory = inferBaseCategoryFromLabel(label);
    const toImport: MediaItem[] = scanned.map((f) => ({
      id: generateId('med'),
      ownerId,
      title: f.title,
      category: baseCategory,
      categoryLabel: label,
      filePath: f.filePath,
      durationSec: Math.max(1, f.durationSec),
      vmixInputName: 'Auto',
      allowAdInterrupt: baseCategory === 'program' || baseCategory === 'movie',
    }));

    const resolved = await onImportFolderMedia(toImport);
    if (resolved.length === 0) return;

    if (target.kind === 'now_loose') {
      const ids = resolved.map((m) => m.id);
      setSelectedLooseIds((prev) => {
        const merged = [...prev];
        ids.forEach((id) => {
          if (!merged.includes(id)) merged.push(id);
        });
        return merged;
      });
    } else if (target.kind === 'slot_loose' && target.slotId) {
      setCalendarSlots((prev) =>
        prev.map((s) => {
          if (s.id !== target.slotId) return s;
          const existing = new Set(s.looseItems.map((m) => m.id));
          const merged = [...s.looseItems];
          resolved.forEach((m) => {
            if (!existing.has(m.id)) merged.push(m);
          });
          return {
            ...s,
            sourceRef: `slot_loose:${s.id}`,
            looseItems: merged,
          };
        })
      );
    }
  };

  const triggerPickFolder = async (target: {
    kind: 'main_folder' | 'filler_folder' | 'slot_folder';
    slotId?: string;
    categoryLabel?: string;
  }) => {
    setErrorMsg(null);
    const tag = target.slotId ? `folder_${target.slotId}` : target.kind;
    if (inDesktop) {
      setBusyImportTag(tag);
      try {
        const res = await scanDesktopFolderWithMeta();
        if (res && res.files.length > 0) {
          await handleScannedFolder(target, res.folderName, res.files);
        }
      } finally {
        setBusyImportTag(null);
      }
      return;
    }
    pendingFolderTargetRef.current = target;
    folderInputRef.current?.click();
  };

  const triggerPickLooseFiles = async (target: {
    kind: 'now_loose' | 'slot_loose';
    slotId?: string;
  }) => {
    setErrorMsg(null);
    const tag = target.slotId ? `files_${target.slotId}` : target.kind;
    if (inDesktop) {
      setBusyImportTag(tag);
      try {
        const files = await scanFromDesktopDialog('files');
        if (files.length > 0) {
          await handleScannedLooseFiles(target, files);
        }
      } finally {
        setBusyImportTag(null);
      }
      return;
    }
    pendingFilesTargetRef.current = target;
    looseFilesInputRef.current?.click();
  };

  const handleBrowserFolderChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const target = pendingFolderTargetRef.current;
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const tag = target.slotId ? `folder_${target.slotId}` : target.kind;
    setBusyImportTag(tag);
    try {
      const cat =
        target.kind === 'filler_folder'
          ? 'Relleno'
          : target.categoryLabel || importCategory || 'Programas';
      const prefix = `C:\\vMixMedia\\${cat}\\`;
      const res = await scanBrowserFolderFiles(files, prefix);
      if (res && res.files.length > 0) {
        await handleScannedFolder(target, res.folderName, res.files);
      }
    } finally {
      setBusyImportTag(null);
      e.target.value = '';
    }
  };

  const handleBrowserLooseFilesChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const target = pendingFilesTargetRef.current;
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const tag = target.slotId ? `files_${target.slotId}` : target.kind;
    setBusyImportTag(tag);
    try {
      const prefix = `C:\\vMixMedia\\${importCategory || 'Sueltos'}\\`;
      const scanned = await scanFromBrowserFileList(files, prefix);
      if (scanned.length > 0) {
        await handleScannedLooseFiles(target, scanned);
      }
    } finally {
      setBusyImportTag(null);
      e.target.value = '';
    }
  };

  const resolveOptionalAdPod = async (): Promise<AdPod | undefined> => {
    if (!adSource || adCount <= 0) return undefined;
    if (adSource.startsWith('cat:')) {
      const catName = adSource.slice(4);
      const spots = categoryBuckets.get(catName) || [];
      if (spots.length > 0) {
        const createdPod: AdPod = {
          id: generateId('pod'),
          ownerId,
          name: `Tanda ${catName}`,
          introMediaId: '',
          outroMediaId: '',
          spotIds: spots.map((m) => m.id).slice(0, 50),
          prerollOverlapSec: 2,
        };
        await onSaveAdPod(createdPod, true);
        return createdPod;
      }
      return undefined;
    }
    return adPods.find((p) => p.id === adSource);
  };

  const handleBuildNow = async (launchNow: boolean) => {
    if (mainQueuePreview.length === 0 && fillerPoolPreview.length === 0) {
      setErrorMsg(
        'Elige al menos videos sueltos, una carpeta, categoría del catálogo o playlist para generar la programación.'
      );
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    try {
      const nowMoment = new Date();
      const todayKey = getDateKey(nowMoment);
      const exactStartSec = useCurrentTime
        ? nowMoment.getHours() * 3600 + nowMoment.getMinutes() * 60 + nowMoment.getSeconds()
        : timecodeToSeconds(customStartTime);
      const exactEndSec = Math.max(exactStartSec + 60, timecodeToSeconds(endTime || '23:50'));

      const resolvedAdPod = await resolveOptionalAdPod();
      const result = buildInstantDayFromNow({
        ownerId,
        dateKey: todayKey,
        startTimeSec: exactStartSec,
        endTimeSec: exactEndSec,
        mainMediaQueue: mainQueuePreview,
        fillerMediaPool: fillerPoolPreview,
        shuffleMain,
        shuffleFiller: true,
        adPod: resolvedAdPod,
        adCount,
        adMode,
        spotsPerBreak: adMode === 'full_pod' && spotsPerBreak > 0 ? spotsPerBreak : undefined,
        allMediaItems: mediaItems,
        existingDay: todayDay,
        preservePastBlocks: preservePast,
      });

      await onSaveDay(result.day);
      if (launchNow && result.firstNewBlock) {
        await onLaunchOnAir(result.day, result.firstNewBlock);
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const resolveSlotPoolAndLabel = (
    slot: CalendarSlotDraft
  ): { mediaPool: MediaItem[]; label: string } => {
    if (slot.sourceRef === `slot_loose:${slot.id}`) {
      return {
        mediaPool: slot.looseItems,
        label: `Videos sueltos (${slot.looseItems.length})`,
      };
    }
    if (slot.sourceRef === 'loose:selected') {
      return {
        mediaPool: selectedLooseItems,
        label: `Videos sueltos (${selectedLooseItems.length})`,
      };
    }
    if (slot.sourceRef.startsWith('cat:')) {
      const cat = slot.sourceRef.slice(4);
      return {
        mediaPool: categoryBuckets.get(cat) || [],
        label: cat,
      };
    }
    if (slot.sourceRef.startsWith('pl:')) {
      const pl = playlists.find((p) => p.id === slot.sourceRef.slice(3));
      const pool = pl
        ? (pl.mediaIds.map((id) => mediaMap.get(id)).filter(Boolean) as MediaItem[])
        : [];
      return {
        mediaPool: pool,
        label: pl?.name || 'Playlist',
      };
    }
    return { mediaPool: [], label: 'Sin asignar' };
  };

  const handleBuildCalendarDay = async (launchNow: boolean, openInGrid = false) => {
    const resolvedSlots: CustomDayTimeSlotSpec[] = [];
    for (const slot of calendarSlots) {
      const { mediaPool, label } = resolveSlotPoolAndLabel(slot);
      if (mediaPool.length === 0) continue;
      resolvedSlots.push({
        id: slot.id,
        startTime: slot.startTime,
        endTime: slot.endTime,
        label,
        mediaPool,
        shuffle: slot.shuffle,
        onEndShort: slot.onEndShort,
        allowAds: slot.allowAds,
        hardCutAtEnd: slot.hardCutAtEnd,
      });
    }

    if (resolvedSlots.length === 0) {
      setErrorMsg(
        'Asigna al menos un tramo horario con una categoría/carpeta que tenga videos o carga una carpeta desde tu PC.'
      );
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const resolvedAdPod = await resolveOptionalAdPod();
      const result = buildTimedFolderDaySchedule({
        ownerId,
        dateKey: calendarDateKey,
        slots: resolvedSlots,
        fillerMediaPool: fillerPoolPreview,
        fillGapsWithFiller,
        fillUntilClose,
        closeTime: calendarCloseTime,
        adPod: resolvedAdPod,
        adCount,
        adMode,
        spotsPerBreak: adMode === 'full_pod' && spotsPerBreak > 0 ? spotsPerBreak : undefined,
        allMediaItems: mediaItems,
      });

      await onSaveDay(result.day);
      if (launchNow && result.firstBlock) {
        await onLaunchOnAir(result.day, result.firstBlock);
        onClose();
        return;
      }

      if (openInGrid && onOpenDayInSchedule) {
        onOpenDayInSchedule(calendarDateKey);
        onClose();
        return;
      }

      setSuccessMsg(
        `Programación guardada para ${formatDateSpanish(calendarDateKey)}: ${
          result.day.blocks.length
        } bloques (${formatDurationCompact(result.day.totalDurationSec)}).`
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleAddCalendarSlot = () => {
    const last = calendarSlots[calendarSlots.length - 1];
    const nextStart = last?.endTime || '12:00';
    const nextEnd = addHoursHHMM(nextStart, 2);
    const defaultCat =
      mediaCategories.find((c) => (categoryBuckets.get(c)?.length || 0) > 0) || 'Música';
    setCalendarSlots((prev) => [
      ...prev,
      {
        id: generateId('cslot'),
        startTime: nextStart,
        endTime: nextEnd,
        sourceRef: `cat:${defaultCat}`,
        looseItems: [],
        shuffle: false,
        onEndShort: 'loop_slot',
        allowAds: true,
        hardCutAtEnd: true,
      },
    ]);
  };

  const shiftCalMonth = (delta: number) => {
    setCalViewMonth((prev) => {
      const dt = new Date(prev.year, prev.month + delta, 1, 12, 0, 0);
      return { year: dt.getFullYear(), month: dt.getMonth() };
    });
  };

  const liveClockLabel = `${pad2(liveNow.getHours())}:${pad2(liveNow.getMinutes())}:${pad2(
    liveNow.getSeconds()
  )}`;

  const nonFillerPlaylists = playlists.filter((p) => !p.isFillerOnly);
  const fillerPlaylists = playlists.filter((p) => p.isFillerOnly);
  const existingForCalendarDate = scheduleDayMap.get(calendarDateKey);
  const isCalendarToday = calendarDateKey === todayKeyStr;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <input
        ref={(el) => {
          folderInputRef.current = el;
          if (el) el.setAttribute('webkitdirectory', '');
        }}
        type="file"
        multiple
        accept="video/*,audio/*"
        onChange={(e) => void handleBrowserFolderChange(e)}
        className="hidden"
      />
      <input
        ref={looseFilesInputRef}
        type="file"
        multiple
        accept="video/*,audio/*"
        onChange={(e) => void handleBrowserLooseFilesChange(e)}
        className="hidden"
      />

      <div className="bg-[#111827] border border-slate-700 rounded-2xl w-full max-w-5xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header + Mode Switch */}
        <div className="px-6 py-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-amber-600/20 border border-amber-500/40 flex items-center justify-center text-amber-400">
              {activeTab === 'now' ? (
                <Radio className="w-4 h-4" />
              ) : (
                <CalendarDays className="w-4 h-4" />
              )}
            </div>
            <div>
              <h2 className="font-display text-base font-semibold text-white">
                {activeTab === 'now'
                  ? 'Programación Rápida · En Hora Actual'
                  : 'Calendario · Programar Día Específico por Horas'}
              </h2>
              <p className="text-xs text-slate-400">
                {activeTab === 'now'
                  ? 'Combina videos sueltos de cualquier carpeta o carpetas completas y envía directo a vMix.'
                  : 'Elige una fecha en el calendario y define de qué hora a qué hora va cada carpeta o selección.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => {
                  setActiveTab('now');
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  activeTab === 'now'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <Radio className="w-3.5 h-3.5" />
                En Hora Actual (Hoy)
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('calendar');
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  activeTab === 'calendar'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                <CalendarDays className="w-3.5 h-3.5" />
                Calendario por Horas
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar"
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5 text-xs">
          {activeTab === 'now' ? (
            <>
              {/* Time Range Bar */}
              <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
                <div className="md:col-span-5 space-y-1.5">
                  <label className="inline-flex items-center gap-2 text-slate-200 font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={useCurrentTime}
                      onChange={(e) => setUseCurrentTime(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Iniciar en hora actual exacta
                  </label>
                  {useCurrentTime ? (
                    <div className="font-mono text-base font-semibold text-emerald-400 tabular-nums">
                      {liveClockLabel} (Ahora)
                    </div>
                  ) : (
                    <input
                      type="time"
                      value={customStartTime}
                      onChange={(e) => setCustomStartTime(e.target.value)}
                      className="bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-white"
                    />
                  )}
                </div>

                <div className="md:col-span-3 space-y-1">
                  <label className="text-[11px] text-slate-400 block">Cierre del Canal</label>
                  <input
                    type="time"
                    value={endTime}
                    onChange={(e) => setEndTime(e.target.value)}
                    className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-white"
                  />
                </div>

                <div className="md:col-span-4 space-y-1 text-right">
                  <div className="text-[11px] text-slate-400">Tiempo restante hasta cierre</div>
                  <div className="font-mono text-sm font-semibold text-amber-300 tabular-nums">
                    {formatDurationCompact(remainingWindowSec)}
                  </div>
                  {todayDay && todayDay.blocks.length > 0 && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-400 cursor-pointer pt-1">
                      <input
                        type="checkbox"
                        checked={preservePast}
                        onChange={(e) => setPreservePast(e.target.checked)}
                        className="accent-amber-500"
                      />
                      Conservar bloques anteriores
                    </label>
                  )}
                </div>
              </div>

              {/* 1A. Loose Videos Picker from ANY Folder or Catalog */}
              <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-white">
                      1A. Videos Sueltos a Discreción (de cualquier carpeta o del catálogo)
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Elige archivos específicos sin tener que cargar la carpeta entera ·{' '}
                      <span className="font-mono tabular-nums text-amber-300">
                        {selectedLooseItems.length} elegidos ({formatDurationCompact(looseTotalSec)})
                      </span>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={importCategory}
                      onChange={(e) => setImportCategory(e.target.value)}
                      className="bg-[#111827] border border-slate-700 rounded-lg px-2 py-1.5 text-[11px] text-white"
                    >
                      {mediaCategories
                        .filter((c) => c !== 'Publicidad' && c !== 'Relleno')
                        .map((c) => (
                          <option key={c} value={c}>
                            Tipo: {c}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={Boolean(busyImportTag)}
                      onClick={() => void triggerPickLooseFiles({ kind: 'now_loose' })}
                      className="px-3 py-1.5 bg-amber-600/20 hover:bg-amber-600/30 disabled:opacity-50 text-amber-300 border border-amber-500/40 rounded-lg text-[11px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <FileVideo className="w-3.5 h-3.5" />
                      {busyImportTag === 'now_loose'
                        ? 'Leyendo videos...'
                        : '+ Elegir Videos Sueltos del PC'}
                    </button>
                  </div>
                </div>

                {/* Filter + Search inside Catalog */}
                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                  <div className="sm:col-span-4">
                    <select
                      value={looseCatFilter}
                      onChange={(e) => setLooseCatFilter(e.target.value)}
                      aria-label="Filtrar catálogo por categoría"
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="all">Todas las categorías ({mediaItems.length})</option>
                      {mediaCategories
                        .filter((c) => (categoryBuckets.get(c)?.length || 0) > 0)
                        .map((c) => (
                          <option key={`lc_${c}`} value={c}>
                            {c} ({categoryBuckets.get(c)?.length || 0})
                          </option>
                        ))}
                    </select>
                  </div>
                  <div className="sm:col-span-8 relative">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={looseSearch}
                      onChange={(e) => setLooseSearch(e.target.value)}
                      placeholder="Buscar video suelto por nombre o carpeta..."
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-slate-500"
                    />
                  </div>
                </div>

                {/* Drag-and-drop Catalog Picker + Live Timeline Parrilla split */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  {/* Left: Draggable Catalog */}
                  <div className="md:col-span-5 border border-slate-800 rounded-lg bg-[#111827] max-h-72 overflow-y-auto divide-y divide-slate-800/70">
                    <div className="px-3 py-1.5 border-b border-slate-800 bg-[#0F172A] text-[10px] uppercase tracking-wider text-slate-400 sticky top-0 z-10 flex items-center justify-between">
                      <span>Arrastra o pulsa para añadir</span>
                      <span className="font-mono tabular-nums">{filteredCatalogForLoose.length} videos</span>
                    </div>
                    {filteredCatalogForLoose.length === 0 ? (
                      <div className="p-4 text-center text-slate-500">
                        No hay videos que coincidan. Usa &ldquo;+ Elegir Videos Sueltos del PC&rdquo; para añadir de cualquier carpeta.
                      </div>
                    ) : (
                      filteredCatalogForLoose.slice(0, 100).map((item) => {
                        const selected = selectedLooseIds.includes(item.id);
                        return (
                          <div
                            key={item.id}
                            draggable
                            onDragStart={(e) => handleCatalogDragStart(e, item.id)}
                            onDragEnd={clearDragState}
                            onClick={() => toggleLooseItem(item.id)}
                            className={`w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-grab active:cursor-grabbing select-none ${
                              selected
                                ? 'bg-amber-950/40 text-amber-200'
                                : 'hover:bg-slate-800/50 text-slate-200'
                            }`}
                          >
                            <div className="min-w-0 flex items-center gap-1.5">
                              <GripVertical className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                              <span
                                className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                                  selected
                                    ? 'bg-amber-600 border-amber-500 text-white'
                                    : 'border-slate-600'
                                }`}
                              >
                                {selected && <Check className="w-3 h-3" />}
                              </span>
                              <div className="min-w-0">
                                <div className="truncate font-medium">{item.title}</div>
                                <div className="text-[10px] text-slate-400 truncate">
                                  {getItemCategoryLabel(item)}
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                                {formatDurationCompact(item.durationSec)}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  insertLooseItemAt(item.id);
                                }}
                                title="Añadir al final de la parrilla"
                                className="p-0.5 rounded bg-slate-800 hover:bg-amber-600 text-slate-300 hover:text-white transition-colors"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Right: Visual Timeline / Rundown Builder Drop Zone */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDraggingOverDropzone(true);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                        setIsDraggingOverDropzone(false);
                        setDropTargetIndex(null);
                      }
                    }}
                    onDrop={(e) => handleDropAtIndex(e)}
                    className={`md:col-span-7 border rounded-lg bg-[#111827] max-h-72 flex flex-col overflow-hidden transition-colors ${
                      isDraggingOverDropzone
                        ? 'border-amber-400 ring-1 ring-amber-400/50 bg-amber-950/10'
                        : 'border-slate-800'
                    }`}
                  >
                    {/* Header + Live Fill Progress Bar */}
                    <div className="px-3 py-2 border-b border-slate-800 bg-[#0F172A] space-y-1.5 shrink-0">
                      <div className="flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-white">
                          Parrilla en Hora Actual — Arrastra y Suelta ({selectedLooseItems.length})
                        </span>
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-mono text-[10px] tabular-nums ${
                              overflowSec > 0
                                ? 'text-red-400'
                                : fillPct >= 95
                                  ? 'text-emerald-400'
                                  : 'text-amber-300'
                            }`}
                          >
                            {overflowSec > 0
                              ? `Excede cierre: +${formatDurationCompact(overflowSec)}`
                              : `Falta: ${formatDurationCompact(remainingAfterLooseSec)}`}
                          </span>
                          {selectedLooseItems.length > 0 && (
                            <button
                              type="button"
                              onClick={() => setSelectedLooseIds([])}
                              className="text-slate-400 hover:text-red-400"
                            >
                              Limpiar
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="space-y-1">
                        <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className={`h-full transition-all duration-300 ${
                              overflowSec > 0
                                ? 'bg-red-500'
                                : fillPct >= 95
                                  ? 'bg-emerald-500'
                                  : 'bg-amber-500'
                            }`}
                            style={{ width: `${Math.min(100, fillPct)}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono tabular-nums">
                          <span>
                            Llenado: {formatDurationCompact(looseTotalSec)} / {formatDurationCompact(remainingWindowSec)} · {fillPct}%
                          </span>
                          <span>
                            {secondsToTimecode(effectiveStartSec)} → {secondsToTimecode(effectiveEndSec)}
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* Timeline Drop Rows */}
                    <div className="overflow-y-auto flex-1">
                      {looseTimeline.length === 0 ? (
                        <div className="p-6 m-3 border-2 border-dashed border-slate-700 rounded-lg text-center space-y-1">
                          <div className="text-xs font-medium text-slate-300">
                            Arrastra videos aquí para ir llenando la parrilla
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                            Espacio disponible: {secondsToTimecode(effectiveStartSec)} → {secondsToTimecode(effectiveEndSec)} ({formatDurationCompact(remainingWindowSec)})
                          </div>
                        </div>
                      ) : (
                        <div className="divide-y divide-slate-800/60">
                          {looseTimeline.map(({ item, startLabel, endLabel, exceedsEnd }, idx) => (
                            <div
                              key={`sel_${item.id}`}
                              draggable
                              onDragStart={(e) => handleQueueDragStart(e, item.id, idx)}
                              onDragEnd={clearDragState}
                              onDragOver={(e) => {
                                e.preventDefault();
                                e.stopPropagation();
                                setDropTargetIndex(idx);
                                setIsDraggingOverDropzone(true);
                              }}
                              onDrop={(e) => handleDropAtIndex(e, idx)}
                              className={`px-2.5 py-2 flex items-center justify-between gap-2 transition-colors cursor-grab active:cursor-grabbing ${
                                dropTargetIndex === idx
                                  ? 'border-t-2 border-t-amber-400 bg-amber-950/25'
                                  : exceedsEnd
                                    ? 'bg-red-950/25'
                                    : 'hover:bg-slate-800/40'
                              }`}
                            >
                              <div className="min-w-0 flex items-center gap-2 flex-1">
                                <GripVertical className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0 w-4">
                                  {idx + 1}.
                                </span>
                                <span
                                  className={`font-mono text-[10px] px-1.5 py-0.5 rounded border tabular-nums shrink-0 ${
                                    exceedsEnd
                                      ? 'bg-red-950/60 border-red-700/70 text-red-200'
                                      : 'bg-slate-900 border-slate-700/80 text-emerald-300'
                                  }`}
                                >
                                  {startLabel} → {endLabel}
                                </span>
                                <span className="truncate text-slate-100 font-medium">
                                  {item.title}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <span className="font-mono text-[10px] text-slate-400 tabular-nums mr-1">
                                  {formatDurationCompact(item.durationSec)}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => moveLooseItem(item.id, -1)}
                                  disabled={idx === 0}
                                  aria-label="Subir"
                                  className="p-0.5 text-slate-400 hover:text-white disabled:opacity-30"
                                >
                                  <ArrowUp className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => moveLooseItem(item.id, 1)}
                                  disabled={idx === selectedLooseItems.length - 1}
                                  aria-label="Bajar"
                                  className="p-0.5 text-slate-400 hover:text-white disabled:opacity-30"
                                >
                                  <ArrowDown className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleLooseItem(item.id)}
                                  aria-label="Quitar"
                                  className="p-0.5 text-slate-500 hover:text-red-400"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            </div>
                          ))}

                          {remainingAfterLooseSec > 0 && (
                            <div
                              onDragOver={(e) => {
                                e.preventDefault();
                                setDropTargetIndex(looseTimeline.length);
                              }}
                              onDrop={(e) => handleDropAtIndex(e, looseTimeline.length)}
                              className={`m-2 px-3 py-2 border border-dashed rounded-md text-[11px] font-mono tabular-nums flex items-center justify-between gap-2 ${
                                dropTargetIndex === looseTimeline.length
                                  ? 'border-amber-400 bg-amber-950/20 text-amber-200'
                                  : 'border-slate-700/80 text-slate-400'
                              }`}
                            >
                              <span>
                                Espacio libre: {secondsToTimecode(lastTimelineEndSec)} → {secondsToTimecode(effectiveEndSec)}
                              </span>
                              <span className="text-amber-300">
                                falta {formatDurationCompact(remainingAfterLooseSec)}
                              </span>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* 1B. Main Content Picker: Whole Folders, Categories & Playlists */}
              <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-white">
                      1B. O Añadir Carpetas Completas, Categorías y Playlists
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Total combinado a emitir:{' '}
                      <strong className="text-white font-mono tabular-nums">
                        {mainQueuePreview.length}
                      </strong>{' '}
                      videos ({formatDurationCompact(mainTotalSec)})
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={Boolean(busyImportTag)}
                    onClick={() => void triggerPickFolder({ kind: 'main_folder' })}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-amber-300 border border-slate-700 rounded-lg text-[11px] font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <FolderOpen className="w-3.5 h-3.5" />
                    {busyImportTag === 'main_folder' ? 'Escaneando...' : '+ Elegir Carpeta Completa'}
                  </button>
                </div>

                {/* Catalog Categories */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {mediaCategories
                    .filter((c) => (categoryBuckets.get(c)?.length || 0) > 0 && c !== 'Publicidad')
                    .map((cat) => {
                      const count = categoryBuckets.get(cat)?.length || 0;
                      const checked = selectedCategories.includes(cat);
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => toggleCategory(cat)}
                          className={`px-3 py-2 rounded-lg border text-left transition-colors ${
                            checked
                              ? 'bg-amber-950/50 border-amber-500/70 text-amber-200'
                              : 'bg-[#111827] border-slate-800 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          <div className="font-medium truncate">{cat}</div>
                          <div className="text-[10px] font-mono tabular-nums text-slate-400">
                            {count} videos
                          </div>
                        </button>
                      );
                    })}
                </div>

                {/* Playlists */}
                {nonFillerPlaylists.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {nonFillerPlaylists.map((pl) => {
                      const checked = selectedPlaylistIds.includes(pl.id);
                      return (
                        <button
                          key={pl.id}
                          type="button"
                          onClick={() => togglePlaylist(pl.id)}
                          className={`px-3 py-1.5 rounded-lg border text-xs transition-colors ${
                            checked
                              ? 'bg-amber-950/50 border-amber-500/70 text-amber-200'
                              : 'bg-[#111827] border-slate-800 text-slate-300 hover:border-slate-700'
                          }`}
                        >
                          {pl.name} ({pl.mediaIds.length})
                        </button>
                      );
                    })}
                  </div>
                )}

                <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={shuffleMain}
                    onChange={(e) => setShuffleMain(e.target.checked)}
                    className="accent-amber-500"
                  />
                  <Shuffle className="w-3.5 h-3.5 text-amber-400" />
                  Reproducir videos en orden aleatorio
                </label>
              </div>
            </>
          ) : (
            /* TAB 2: Interactive Calendar + Specific Day Time-Window Folders */
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* Monthly Calendar Picker */}
              <div className="lg:col-span-5 bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => shiftCalMonth(-1)}
                    aria-label="Mes anterior"
                    className="p-1.5 rounded-lg bg-[#111827] border border-slate-800 text-slate-300 hover:text-white"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <div className="font-display font-semibold text-sm text-white">
                    {MONTH_NAMES[calViewMonth.month]} {calViewMonth.year}
                  </div>
                  <button
                    type="button"
                    onClick={() => shiftCalMonth(1)}
                    aria-label="Mes siguiente"
                    className="p-1.5 rounded-lg bg-[#111827] border border-slate-800 text-slate-300 hover:text-white"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                {/* Day names */}
                <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-medium text-slate-400">
                  {DAY_NAMES_SHORT.map((d) => (
                    <div key={d} className="py-1">
                      {d}
                    </div>
                  ))}
                </div>

                {/* Calendar days grid */}
                <div className="grid grid-cols-7 gap-1">
                  {calendarCells.map((cell, idx) => {
                    if (!cell.dateKey || !cell.dayNum) {
                      return <div key={`empty_${idx}`} className="h-12" />;
                    }
                    const isSelected = cell.dateKey === calendarDateKey;
                    const isToday = cell.dateKey === todayKeyStr;
                    const existingDay = scheduleDayMap.get(cell.dateKey);
                    const blockCount = existingDay?.blocks.length || 0;

                    return (
                      <button
                        key={cell.dateKey}
                        type="button"
                        onClick={() => {
                          if (blockCount > 0 && onOpenDayInSchedule) {
                            onOpenDayInSchedule(cell.dateKey!);
                            onClose();
                            return;
                          }
                          setCalendarDateKey(cell.dateKey!);
                          setSuccessMsg(null);
                          setErrorMsg(null);
                        }}
                        title={
                          blockCount > 0
                            ? 'Abrir Parrilla Diaria de este día'
                            : 'Seleccionar día libre para programar por horas'
                        }
                        className={`h-12 rounded-lg border flex flex-col items-center justify-center transition-colors ${
                          isSelected
                            ? 'bg-amber-600/25 border-amber-500 text-white'
                            : blockCount > 0
                            ? 'bg-emerald-950/25 border-emerald-800/70 text-slate-200 hover:border-emerald-600'
                            : isToday
                            ? 'bg-[#111827] border-slate-600 text-amber-300 hover:border-slate-500'
                            : 'bg-[#111827] border-slate-800/80 text-slate-300 hover:border-slate-700'
                        }`}
                      >
                        <span className="font-mono text-xs font-semibold tabular-nums">
                          {cell.dayNum}
                        </span>
                        <span className="text-[9px] font-mono tabular-nums text-slate-400">
                          {blockCount > 0 ? `${blockCount} blq` : isToday ? 'Hoy' : '—'}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {/* Selected Date Summary + Direct date jump */}
                <div className="pt-2 border-t border-slate-800 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">Fecha elegida:</span>
                    <input
                      type="date"
                      value={calendarDateKey}
                      onChange={(e) => {
                        if (!e.target.value) return;
                        setCalendarDateKey(e.target.value);
                        const dt = parseDateKey(e.target.value);
                        setCalViewMonth({ year: dt.getFullYear(), month: dt.getMonth() });
                      }}
                      className="bg-[#111827] border border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-white"
                    />
                  </div>
                  <div className="text-xs font-medium text-amber-300">
                    {formatDateSpanish(calendarDateKey)}
                  </div>
                  <div className="text-[11px] text-slate-400">
                    {existingForCalendarDate && existingForCalendarDate.blocks.length > 0
                      ? `Ya tiene ${existingForCalendarDate.blocks.length} bloques (${formatDurationCompact(
                          existingForCalendarDate.totalDurationSec
                        )}). Al guardar se actualizará este día.`
                      : 'Día libre · aún sin programación guardada.'}
                  </div>
                </div>
              </div>

              {/* Time-Window Slots Builder */}
              <div className="lg:col-span-7 bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-semibold text-white">
                      Tramos Horarios por Carpeta o Videos Sueltos
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Ej: 05:45–08:00 solo Música · 08:00–12:00 solo Documentales.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleAddCalendarSlot}
                    className="px-3 py-1.5 bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-300 rounded-lg text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Agregar Tramo
                  </button>
                </div>

                <div className="space-y-3">
                  {calendarSlots.map((slot, index) => {
                    const slotResolved = resolveSlotPoolAndLabel(slot);
                    const folderBusy = busyImportTag === `folder_${slot.id}`;
                    const filesBusy = busyImportTag === `files_${slot.id}`;
                    return (
                      <div
                        key={slot.id}
                        className="bg-[#111827] border border-slate-800 rounded-lg p-3 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-xs font-medium text-white">
                            <span className="font-mono text-amber-400 tabular-nums">
                              Tramo {index + 1}
                            </span>
                            <span className="text-slate-600">·</span>
                            <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                              {slotResolved.mediaPool.length} videos disponibles
                            </span>
                          </div>
                          {calendarSlots.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setCalendarSlots((prev) => prev.filter((s) => s.id !== slot.id))
                              }
                              aria-label="Eliminar tramo"
                              className="p-1 text-slate-500 hover:text-red-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-end">
                          <div className="sm:col-span-3 space-y-1">
                            <label className="text-[10px] text-slate-400 block">Desde</label>
                            <input
                              type="time"
                              value={slot.startTime}
                              onChange={(e) =>
                                setCalendarSlots((prev) =>
                                  prev.map((s) =>
                                    s.id === slot.id ? { ...s, startTime: e.target.value } : s
                                  )
                                )
                              }
                              className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2 py-1.5 font-mono text-xs text-white"
                            />
                          </div>
                          <div className="sm:col-span-3 space-y-1">
                            <label className="text-[10px] text-slate-400 block">Hasta</label>
                            <input
                              type="time"
                              value={slot.endTime}
                              onChange={(e) =>
                                setCalendarSlots((prev) =>
                                  prev.map((s) =>
                                    s.id === slot.id ? { ...s, endTime: e.target.value } : s
                                  )
                                )
                              }
                              className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2 py-1.5 font-mono text-xs text-white"
                            />
                          </div>
                          <div className="sm:col-span-6 space-y-1">
                            <label className="text-[10px] text-slate-400 block">
                              Carpeta / Categoría / Playlist / Sueltos
                            </label>
                            <select
                              value={slot.sourceRef}
                              onChange={(e) =>
                                setCalendarSlots((prev) =>
                                  prev.map((s) =>
                                    s.id === slot.id ? { ...s, sourceRef: e.target.value } : s
                                  )
                                )
                              }
                              className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2 py-1.5 text-xs text-white"
                            >
                              {slot.looseItems.length > 0 && (
                                <option value={`slot_loose:${slot.id}`}>
                                  Videos sueltos de este tramo ({slot.looseItems.length})
                                </option>
                              )}
                              {selectedLooseItems.length > 0 && (
                                <option value="loose:selected">
                                  Cola de videos sueltos ({selectedLooseItems.length})
                                </option>
                              )}
                              <optgroup label="Categorías del Catálogo Media">
                                {mediaCategories
                                  .filter((c) => c !== 'Publicidad')
                                  .map((c) => (
                                    <option key={`sc_${c}`} value={`cat:${c}`}>
                                      Cat: {c} ({categoryBuckets.get(c)?.length || 0} videos)
                                    </option>
                                  ))}
                              </optgroup>
                              {nonFillerPlaylists.length > 0 && (
                                <optgroup label="Playlists / Carpetas importadas">
                                  {nonFillerPlaylists.map((p) => (
                                    <option key={`sp_${p.id}`} value={`pl:${p.id}`}>
                                      {p.name} ({p.mediaIds.length} videos)
                                    </option>
                                  ))}
                                </optgroup>
                              )}
                            </select>
                          </div>
                        </div>

                        {/* Quick folder or loose files load right into this slot */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/70">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={Boolean(busyImportTag)}
                              onClick={() =>
                                void triggerPickFolder({
                                  kind: 'slot_folder',
                                  slotId: slot.id,
                                  categoryLabel: slot.sourceRef.startsWith('cat:')
                                    ? slot.sourceRef.slice(4)
                                    : importCategory,
                                })
                              }
                              className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-amber-300 border border-slate-700 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <FolderOpen className="w-3 h-3" />
                              {folderBusy ? 'Escaneando...' : '+ Carpeta PC'}
                            </button>
                            <button
                              type="button"
                              disabled={Boolean(busyImportTag)}
                              onClick={() =>
                                void triggerPickLooseFiles({
                                  kind: 'slot_loose',
                                  slotId: slot.id,
                                })
                              }
                              className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 border border-slate-700 rounded text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <FileVideo className="w-3 h-3" />
                              {filesBusy ? 'Leyendo...' : '+ Videos Sueltos PC'}
                            </button>
                          </div>

                          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-300">
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={slot.shuffle}
                                onChange={(e) =>
                                  setCalendarSlots((prev) =>
                                    prev.map((s) =>
                                      s.id === slot.id ? { ...s, shuffle: e.target.checked } : s
                                    )
                                  )
                                }
                                className="accent-amber-500"
                              />
                              Aleatorio
                            </label>
                            <label className="inline-flex items-center gap-1 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={slot.allowAds}
                                onChange={(e) =>
                                  setCalendarSlots((prev) =>
                                    prev.map((s) =>
                                      s.id === slot.id ? { ...s, allowAds: e.target.checked } : s
                                    )
                                  )
                                }
                                className="accent-amber-500"
                              />
                              Con pausas
                            </label>
                            <select
                              value={slot.onEndShort}
                              onChange={(e) =>
                                setCalendarSlots((prev) =>
                                  prev.map((s) =>
                                    s.id === slot.id
                                      ? {
                                          ...s,
                                          onEndShort: e.target.value as 'loop_slot' | 'use_filler',
                                        }
                                      : s
                                  )
                                )
                              }
                              aria-label="Si la carpeta dura menos"
                              className="bg-[#0B0F17] border border-slate-700 rounded px-1.5 py-0.5 text-[10px] text-slate-300"
                            >
                              <option value="loop_slot">Si sobra tiempo: Repetir carpeta</option>
                              <option value="use_filler">Si sobra tiempo: Usar Relleno</option>
                            </select>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Gap & Closing options */}
                <div className="pt-2 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fillGapsWithFiller}
                      onChange={(e) => setFillGapsWithFiller(e.target.checked)}
                      className="accent-amber-500"
                    />
                    Rellenar huecos entre tramos con Carpeta de Relleno
                  </label>
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={fillUntilClose}
                        onChange={(e) => setFillUntilClose(e.target.checked)}
                        className="accent-amber-500"
                      />
                      Rellenar hasta cierre:
                    </label>
                    <input
                      type="time"
                      value={calendarCloseTime}
                      onChange={(e) => setCalendarCloseTime(e.target.value)}
                      className="bg-[#111827] border border-slate-700 rounded px-2 py-1 font-mono text-white"
                    />
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 2. Dedicated Filler Folder (shared across both modes) */}
          <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-semibold text-white">
                  2. Carpeta Exclusiva de Relleno (para huecos o hasta el cierre)
                </h3>
                <p className="text-[11px] text-slate-400">
                  Completa espacios vacíos entre horarios o después de que termine el contenido elegido.
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(busyImportTag)}
                onClick={() => void triggerPickFolder({ kind: 'filler_folder' })}
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-amber-300 border border-slate-700 rounded-lg text-[11px] font-medium flex items-center gap-1.5 shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                {busyImportTag === 'filler_folder' ? 'Escaneando...' : '+ Carpeta Relleno'}
              </button>
            </div>

            <select
              value={fillerSource}
              onChange={(e) => setFillerSource(e.target.value)}
              className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            >
              <option value="">Sin carpeta de relleno (repetir contenido principal si falta tiempo)</option>
              {fillerPlaylists.length > 0 && (
                <optgroup label="Playlists exclusivas de Relleno">
                  {fillerPlaylists.map((p) => (
                    <option key={p.id} value={`pl:${p.id}`}>
                      [Solo Relleno] {p.name} ({p.mediaIds.length} clips)
                    </option>
                  ))}
                </optgroup>
              )}
              {mediaCategories
                .filter((c) => (categoryBuckets.get(c)?.length || 0) > 0 && c !== 'Publicidad')
                .map((c) => (
                  <option key={`fcat_${c}`} value={`cat:${c}`}>
                    Categoría: {c} ({categoryBuckets.get(c)?.length || 0} clips)
                  </option>
                ))}
              {nonFillerPlaylists.length > 0 && (
                <optgroup label="Otras playlists">
                  {nonFillerPlaylists.map((p) => (
                    <option key={p.id} value={`pl:${p.id}`}>
                      {p.name} ({p.mediaIds.length} clips)
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </div>

          {/* 3. Optional Ads (shared across both modes) */}
          <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-4 space-y-1">
              <label className="text-[11px] text-slate-400 block">
                3. Publicidad automática (opcional)
              </label>
              <select
                value={adSource}
                onChange={(e) => setAdSource(e.target.value)}
                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="">Sin publicidad este día</option>
                {mediaCategories
                  .filter(
                    (c) =>
                      inferBaseCategoryFromLabel(c) === 'ad' &&
                      (categoryBuckets.get(c)?.length || 0) > 0
                  )
                  .map((c) => (
                    <option key={`ad_${c}`} value={`cat:${c}`}>
                      Cat: {c} ({categoryBuckets.get(c)?.length || 0} spots)
                    </option>
                  ))}
                {adPods.map((pod) => (
                  <option key={pod.id} value={pod.id}>
                    {pod.name} ({pod.spotIds.length} spots)
                  </option>
                ))}
              </select>
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] text-slate-400 block">Cortes/día</label>
              <input
                type="number"
                min={0}
                max={24}
                value={adCount}
                onChange={(e) => setAdCount(Number(e.target.value) || 0)}
                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-white text-center"
              />
            </div>
            <div className="sm:col-span-3 space-y-1">
              <label className="text-[11px] text-slate-400 block">Modo</label>
              <select
                value={adMode}
                onChange={(e) => setAdMode(e.target.value as AdWindowPlacementMode)}
                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="single_spot_rotate">1 spot rotativo por corte</option>
                <option value="full_pod">Varios spots / Tanda</option>
              </select>
            </div>
            <div className="sm:col-span-3 space-y-1">
              <label className="text-[11px] text-slate-400 block">
                Spots/corte <span className="text-slate-500">(0 = todos)</span>
              </label>
              <input
                type="number"
                min={0}
                max={30}
                disabled={adMode === 'single_spot_rotate'}
                value={adMode === 'single_spot_rotate' ? 1 : spotsPerBreak}
                onChange={(e) => setSpotsPerBreak(Math.max(0, Number(e.target.value) || 0))}
                className="w-full bg-[#111827] border border-slate-700 disabled:opacity-50 rounded-lg px-2.5 py-1.5 font-mono text-white text-center"
              />
            </div>
          </div>

          {errorMsg && (
            <div className="bg-red-950/40 border border-red-700/60 rounded-lg px-3 py-2 text-xs text-red-300">
              {errorMsg}
            </div>
          )}

          {successMsg && (
            <div className="bg-emerald-950/40 border border-emerald-700/60 rounded-lg px-3 py-2 text-xs text-emerald-300 flex flex-wrap items-center justify-between gap-2">
              <span>{successMsg}</span>
              {onOpenDayInSchedule && (
                <button
                  type="button"
                  onClick={() => {
                    onOpenDayInSchedule(calendarDateKey);
                    onClose();
                  }}
                  className="text-amber-300 hover:underline font-semibold"
                >
                  Ver parrilla de ese día →
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        {activeTab === 'now' ? (
          <div className="px-6 py-4 border-t border-slate-800 bg-[#0E131D] flex flex-wrap items-center justify-between gap-3 shrink-0">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleBuildNow(false)}
              className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-semibold rounded-lg flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Sparkles className="w-3.5 h-3.5 text-amber-400" />
              Solo Generar Parrilla de Hoy
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleBuildNow(true)}
              className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Play className="w-3.5 h-3.5" />
              {submitting ? 'Enviando a vMix...' : 'En Hora Actual: Enviar a Emisión'}
            </button>
          </div>
        ) : (
          <div className="px-6 py-4 border-t border-slate-800 bg-[#0E131D] flex flex-wrap items-center justify-between gap-3 shrink-0">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleBuildCalendarDay(false, Boolean(onOpenDayInSchedule))}
              className="px-4 py-2.5 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <CalendarDays className="w-3.5 h-3.5" />
              {submitting
                ? 'Guardando...'
                : `Guardar Programación para ${calendarDateKey}`}
            </button>

            {isCalendarToday && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => void handleBuildCalendarDay(true, false)}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-2 whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5" />
                Guardar Hoy y Enviar a Emisión
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
