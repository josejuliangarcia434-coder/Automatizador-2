import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  CalendarRange,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  GripVertical,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AdPod,
  AdWindowPlacementMode,
  AdWindowRule,
  DayTemplate,
  MediaCategory,
  MediaItem,
  Playlist,
  ScheduleDay,
  Series,
  TemplateSlot,
  TemplateSlotType,
} from '../types/broadcast';
import {
  buildSmartChannelTemplate,
  generateScheduleRange,
  SmartCustomSlotInput,
} from '../utils/autoScheduler';
import { STANDARD_CLOCK_WHEEL, TV_DAYPARTS } from '../utils/broadcastAudit';
import { TrafficConfig } from '../utils/trafficConfig';
import {
  isElectronDesktop,
  ScannedMediaFile,
  scanBrowserFolderFiles,
  scanDesktopFolderWithMeta,
} from '../utils/localMediaScanner';
import { getItemCategoryLabel, inferBaseCategoryFromLabel } from '../utils/mediaCategories';
import {
  addDaysToDateKey,
  DAY_NAMES_SHORT,
  formatDurationCompact,
  generateId,
  getDateKey,
  pad2,
  timecodeToSeconds,
} from '../utils/timecode';

type FolderRole =
  | 'infantil'
  | 'predicas'
  | 'musica'
  | 'peliculas'
  | 'videos_cortos'
  | 'relleno'
  | 'publicidad';

interface AutoSchedulerViewProps {
  ownerId: string;
  templates: DayTemplate[];
  mediaItems: MediaItem[];
  mediaCategories: string[];
  seriesList: Series[];
  playlists: Playlist[];
  adPods: AdPod[];
  existingDays?: ScheduleDay[];
  trafficConfig?: TrafficConfig;
  onSaveTemplate: (tpl: DayTemplate, isNew: boolean) => Promise<void>;
  onDeleteTemplate: (templateId: string) => Promise<void>;
  onSaveGeneratedDays: (
    days: ScheduleDay[],
    updatedCursors: Record<string, number>
  ) => Promise<void>;
  onOpenScheduleDay: (dateKey: string) => void;
  onImportFolderMedia: (items: MediaItem[]) => Promise<MediaItem[]>;
  onSavePlaylist: (pl: Playlist, isNew: boolean) => Promise<void>;
  onSaveAdPod: (pod: AdPod, isNew: boolean) => Promise<void>;
}

const ROLE_META: Record<
  FolderRole,
  { label: string; defaultPlName: string; category: MediaCategory }
> = {
  infantil: { label: 'Infantil', defaultPlName: 'Carpeta Infantil', category: 'program' },
  predicas: { label: 'Prédicas', defaultPlName: 'Carpeta Prédicas', category: 'program' },
  musica: { label: 'Música', defaultPlName: 'Carpeta Música', category: 'program' },
  peliculas: { label: 'Películas', defaultPlName: 'Carpeta Películas', category: 'movie' },
  videos_cortos: {
    label: 'Videos Cortos',
    defaultPlName: 'Carpeta Videos Cortos',
    category: 'bumper',
  },
  relleno: {
    label: 'Relleno',
    defaultPlName: 'Carpeta de Relleno',
    category: 'bumper',
  },
  publicidad: { label: 'Publicidad (10s+)', defaultPlName: 'Tanda Publicidad', category: 'ad' },
};

interface GenerationSummary {
  totalDays: number;
  totalBlocks: number;
  fixedBlocks: number;
  seriesEpisodesScheduled: number;
  playlistBlocks: number;
  adBreakCues: number;
  standaloneAdBlocks: number;
  skippedUnassignedDays: number;
  preservedExistingDays: number;
  skippedAdBreaks: number;
  skippedAdBreakDetails?: string[];
  firstDate: string;
}

export const AutoSchedulerView: React.FC<AutoSchedulerViewProps> = ({
  ownerId,
  templates,
  mediaItems,
  mediaCategories,
  seriesList,
  playlists,
  adPods,
  existingDays = [],
  trafficConfig,
  onSaveTemplate,
  onDeleteTemplate,
  onSaveGeneratedDays,
  onOpenScheduleDay,
  onImportFolderMedia,
  onSavePlaylist,
  onSaveAdPod,
}) => {
  const [startDateKey, setStartDateKey] = useState<string>(getDateKey(new Date()));
  const [daysCount, setDaysCount] = useState<number>(30);
  const [advanceSeries, setAdvanceSeries] = useState<boolean>(true);
  const [selectedTplId, setSelectedTplId] = useState<string>(templates[0]?.id || '');

  // Generation control options (visible outside the collapsible wizard)
  const [forcedTemplateId, setForcedTemplateId] = useState<string>(''); // '' = automatic by day of week
  const [skipUnassignedDays, setSkipUnassignedDays] = useState<boolean>(true);
  const [preserveExistingDays, setPreserveExistingDays] = useState<boolean>(true);
  const [respectBroadcastEnd, setRespectBroadcastEnd] = useState<boolean>(true);
  const [broadcastEnd, setBroadcastEnd] = useState<string>('23:50');
  const [confirmOverwriteMode, setConfirmOverwriteMode] = useState<'none' | 'manual' | 'smart'>(
    'none'
  );

  const [generating, setGenerating] = useState(false);
  const [lastSummary, setLastSummary] = useState<GenerationSummary | null>(null);
  const [genError, setGenError] = useState<string | null>(null);

  // Template rename state
  const [editingTplName, setEditingTplName] = useState<boolean>(false);
  const [tplNameDraft, setTplNameDraft] = useState<string>('');

  // Smart Folder & Playlist Channel Builder state (kept only for file export/import helpers)
  const [smartSaveMode, setSmartSaveMode] = useState<'update' | 'create'>('create');
  const [smartTemplateName, setSmartTemplateName] = useState<string>('Parrilla TV por Carpetas');
  const [broadcastStart, setBroadcastStart] = useState<string>('05:45');
  const [smartDaysOfWeek, setSmartDaysOfWeek] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);

  const [infantilPlaylistId, setInfantilPlaylistId] = useState<string>('');
  const [infantilStart, setInfantilStart] = useState<string>('06:00');
  const [infantilEnd, setInfantilEnd] = useState<string>('09:00');

  const [predicasPlaylistId, setPredicasPlaylistId] = useState<string>('');
  const [predicasStart, setPredicasStart] = useState<string>('09:00');
  const [enablePredicasEvening, setEnablePredicasEvening] = useState<boolean>(true);
  const [predicasStartEvening, setPredicasStartEvening] = useState<string>('19:00');

  const [musicaPlaylistId, setMusicaPlaylistId] = useState<string>('');
  const [musicaStart, setMusicaStart] = useState<string>('10:30');
  const [musicaEnd, setMusicaEnd] = useState<string>('14:30');

  const [peliculasPlaylistId, setPeliculasPlaylistId] = useState<string>('');
  const [enablePeliculasAfternoon, setEnablePeliculasAfternoon] = useState<boolean>(true);
  const [peliculasStartAfternoon, setPeliculasStartAfternoon] = useState<string>('15:00');
  const [enablePeliculasNight, setEnablePeliculasNight] = useState<boolean>(true);
  const [peliculasStartNight, setPeliculasStartNight] = useState<string>('20:30');

  const [videosCortosPlaylistId, setVideosCortosPlaylistId] = useState<string>('');
  const [fillerPlaylistId, setFillerPlaylistId] = useState<string>(
    () => playlists.find((p) => p.isFillerOnly)?.id || ''
  );
  const [smartCustomSlots, setSmartCustomSlots] = useState<SmartCustomSlotInput[]>([]);
  const [smartAdPodId, setSmartAdPodId] = useState<string>(adPods[0]?.id || '');
  const [smartAdIntervalMin, setSmartAdIntervalMin] = useState<number>(15);
  const [smartSpotsPerBreak, setSmartSpotsPerBreak] = useState<number>(2);
  const [smartAdMode, setSmartAdMode] = useState<'windows' | 'interval'>('windows');
  const [smartAdWindows, setSmartAdWindows] = useState<AdWindowRule[]>([
    {
      id: 'smart_w1',
      startTime: '05:45',
      endTime: '08:00',
      count: 4,
      adPodId: '',
      mode: 'single_spot_rotate',
    },
    {
      id: 'smart_w2',
      startTime: '08:00',
      endTime: '14:00',
      count: 6,
      adPodId: '',
      mode: 'single_spot_rotate',
    },
  ]);

  const [importingRole, setImportingRole] = useState<FolderRole | null>(null);
  const [smartFeedback, setSmartFeedback] = useState<{
    type: 'ok' | 'warn';
    text: string;
  } | null>(null);
  const pendingFolderRoleRef = useRef<FolderRole | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const templateFileInputRef = useRef<HTMLInputElement | null>(null);
  const inDesktop = isElectronDesktop();

  // Manual slot inline feedback & focus lock (delays auto-sort briefly while typing times)
  const [focusedSlotTimeId, setFocusedSlotTimeId] = useState<string | null>(null);
  const [slotOrderIds, setSlotOrderIds] = useState<string[]>([]);
  const [slotError, setSlotError] = useState<string | null>(null);
  const sortDebounceRef = useRef<number | null>(null);
  const slotAdPod = adPods[0]?.id || '';
  const slotAdInterval = 15;
  const slotSpotsPerBreak = 0;

  // Drag-and-drop catalog & row reorder state for Unified Templates (Daily / Weekly / Monthly)
  const [tplCatalogOpen, setTplCatalogOpen] = useState(true);
  const [tplCatalogTab, setTplCatalogTab] = useState<'media' | 'series' | 'playlists'>('media');
  const [tplCatalogSearch, setTplCatalogSearch] = useState('');
  const [tplCatalogCatFilter, setTplCatalogCatFilter] = useState<string>('all');
  const [draggingTplMediaId, setDraggingTplMediaId] = useState<string | null>(null);
  const [draggingSlotId, setDraggingSlotId] = useState<string | null>(null);
  const [dropTargetSlotId, setDropTargetSlotId] = useState<string | null>(null);
  const [isTplTableDropOver, setIsTplTableDropOver] = useState(false);

  // 1-tap quick assign / replace across Media, Series, and Playlists modules
  const [replacingSlotId, setReplacingSlotId] = useState<string | null>(null);
  const [replaceTab, setReplaceTab] = useState<'media' | 'series' | 'playlists'>('media');
  const [replaceSearch, setReplaceSearch] = useState('');
  const [replaceCatFilter, setReplaceCatFilter] = useState<string>('all');
  const [replaceNotice, setReplaceNotice] = useState<string | null>(null);

  // Separate ad windows editor state (supports creating AND editing existing windows)
  const [editingWinId, setEditingWinId] = useState<string | null>(null);
  const [winStart, setWinStart] = useState('05:45');
  const [winEnd, setWinEnd] = useState('08:00');
  const [winCount, setWinCount] = useState(4);
  const [winAdPodId, setWinAdPodId] = useState(adPods[0]?.id || '');
  const [winMode, setWinMode] = useState<AdWindowPlacementMode>('single_spot_rotate');
  const [winSpotsPerBreak, setWinSpotsPerBreak] = useState(2);
  const [winError, setWinError] = useState<string | null>(null);

  const selectedTpl = useMemo(
    () => templates.find((t) => t.id === selectedTplId) || templates[0] || null,
    [templates, selectedTplId]
  );

  // Keep selectedTplId valid when templates list changes
  useEffect(() => {
    if (!selectedTplId && templates.length > 0) {
      setSelectedTplId(templates[0].id);
    } else if (selectedTplId && !templates.some((t) => t.id === selectedTplId)) {
      setSelectedTplId(templates[0]?.id || '');
    }
  }, [templates, selectedTplId]);

  // Keep forcedTemplateId valid if that template gets deleted
  useEffect(() => {
    if (forcedTemplateId && !templates.some((t) => t.id === forcedTemplateId)) {
      setForcedTemplateId('');
    }
  }, [templates, forcedTemplateId]);

  // Reset inline editing states when switching templates
  useEffect(() => {
    setEditingTplName(false);
    setTplNameDraft(selectedTpl?.name || '');
    setFocusedSlotTimeId(null);
    setSlotOrderIds(
      selectedTpl
        ? [...selectedTpl.slots]
            .sort((a, b) => a.startTime.localeCompare(b.startTime))
            .map((s) => s.id)
        : []
    );
    setEditingWinId(null);
    setSlotError(null);
    setWinError(null);
  }, [selectedTpl?.id]);

  // Keep slot order automatically sorted by startTime whenever slots change or editing finishes
  useEffect(() => {
    if (!selectedTpl) {
      setSlotOrderIds([]);
      return;
    }
    if (focusedSlotTimeId) return;
    const sortedIds = [...selectedTpl.slots]
      .sort((a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime))
      .map((s) => s.id);
    setSlotOrderIds((prev) => {
      if (prev.length === sortedIds.length && prev.every((id, i) => id === sortedIds[i])) {
        return prev;
      }
      return sortedIds;
    });
  }, [selectedTpl?.slots, focusedSlotTimeId]);

  useEffect(() => {
    return () => {
      if (sortDebounceRef.current !== null) {
        window.clearTimeout(sortDebounceRef.current);
      }
    };
  }, []);

  // Keep default adPod selectors valid when pods are created/deleted
  useEffect(() => {
    if (!winAdPodId && adPods.length > 0) setWinAdPodId(adPods[0].id);
    if (!smartAdPodId && adPods.length > 0) setSmartAdPodId(adPods[0].id);
  }, [adPods, winAdPodId, smartAdPodId]);

  const catalogCategoryCounts = useMemo(() => {
    const map = new Map<string, MediaItem[]>();
    mediaItems.forEach((m) => {
      const lbl = getItemCategoryLabel(m);
      const list = map.get(lbl) || [];
      list.push(m);
      map.set(lbl, list);
    });
    return map;
  }, [mediaItems]);

  // Live weekly coverage overview
  const weekCoverage = useMemo(() => {
    return DAY_NAMES_SHORT.map((label, idx) => {
      const matched = templates.filter((t) => t.daysOfWeek.includes(idx));
      return { idx, label, matched };
    });
  }, [templates]);

  // Existing scheduled dateKeys inside the active generation range
  const existingDaysWithBlocksMap = useMemo(() => {
    const map = new Map<string, ScheduleDay>();
    existingDays.forEach((d) => {
      if (d.blocks.length > 0) map.set(d.dateKey, d);
    });
    return map;
  }, [existingDays]);

  const existingInRangeKeys = useMemo(() => {
    const keys: string[] = [];
    for (let i = 0; i < daysCount; i++) {
      const k = addDaysToDateKey(startDateKey, i);
      if (existingDaysWithBlocksMap.has(k)) keys.push(k);
    }
    return keys;
  }, [startDateKey, daysCount, existingDaysWithBlocksMap]);

  const assignRoleResult = async (
    role: FolderRole,
    folderName: string,
    scanned: ScannedMediaFile[]
  ) => {
    const meta = ROLE_META[role];
    const itemsToImport: MediaItem[] = scanned.map((f) => ({
      id: generateId('med'),
      ownerId,
      title: f.title,
      category: meta.category,
      categoryLabel: meta.label.replace(' (10s+)', ''),
      filePath: f.filePath,
      durationSec: Math.max(1, f.durationSec),
      vmixInputName: role === 'publicidad' ? 'Tanda_Ads' : 'Auto',
      allowAdInterrupt: meta.category === 'program' || meta.category === 'movie',
    }));

    const resolved = await onImportFolderMedia(itemsToImport);

    if (role === 'publicidad') {
      const spotIds = resolved.map((m) => m.id).slice(0, 50);
      const podName = `Tanda ${folderName || 'Publicidad'}`;
      const existingPod = adPods.find(
        (p) => p.name.toLowerCase() === podName.toLowerCase()
      );
      const pod: AdPod = existingPod
        ? { ...existingPod, spotIds }
        : {
            id: generateId('pod'),
            ownerId,
            name: podName,
            introMediaId: '',
            outroMediaId: '',
            spotIds,
            prerollOverlapSec: 2,
          };
      await onSaveAdPod(pod, !existingPod);
      setSmartAdPodId(pod.id);
      setWinAdPodId(pod.id);
      setSmartFeedback({
        type: 'ok',
        text: `${meta.label}: ${spotIds.length} spots ${existingPod ? 'actualizados' : 'importados'} en "${pod.name}".`,
      });
      return;
    }

    const plMediaIds = resolved.map((m) => m.id).slice(0, 200);
    const plName = folderName || meta.defaultPlName;
    const existingPl = playlists.find((p) => p.name.toLowerCase() === plName.toLowerCase());
    const pl: Playlist = existingPl
      ? {
          ...existingPl,
          mediaIds: plMediaIds,
          isFillerOnly: role === 'relleno' ? true : existingPl.isFillerOnly,
        }
      : {
          id: generateId('pl'),
          ownerId,
          name: plName,
          mode:
            role === 'musica' || role === 'videos_cortos' || role === 'relleno'
              ? 'shuffle'
              : 'sequential',
          cutMode: role === 'peliculas' || role === 'predicas' ? 'finish_current' : 'hard_cut',
          targetSlotStart:
            role === 'infantil'
              ? infantilStart
              : role === 'musica'
              ? musicaStart
              : role === 'predicas'
              ? predicasStart
              : peliculasStartNight,
          targetSlotEnd:
            role === 'infantil' ? infantilEnd : role === 'musica' ? musicaEnd : broadcastEnd,
          mediaIds: plMediaIds,
          isFillerOnly: role === 'relleno',
        };
    await onSavePlaylist(pl, !existingPl);

    if (role === 'infantil') setInfantilPlaylistId(pl.id);
    if (role === 'predicas') setPredicasPlaylistId(pl.id);
    if (role === 'musica') setMusicaPlaylistId(pl.id);
    if (role === 'peliculas') setPeliculasPlaylistId(pl.id);
    if (role === 'videos_cortos') setVideosCortosPlaylistId(pl.id);
    if (role === 'relleno') {
      setFillerPlaylistId(pl.id);
      if (selectedTpl) {
        await onSaveTemplate({ ...selectedTpl, autoFillPlaylistId: pl.id }, false);
      }
    }

    setSmartFeedback({
      type: 'ok',
      text: `${meta.label}: ${plMediaIds.length} archivos ${existingPl ? 'actualizados' : 'cargados'} en playlist "${pl.name}".`,
    });
  };

  const handlePickRoleFolder = async (role: FolderRole) => {
    setSmartFeedback(null);
    if (inDesktop) {
      setImportingRole(role);
      try {
        const res = await scanDesktopFolderWithMeta();
        if (res && res.files.length > 0) {
          await assignRoleResult(role, res.folderName, res.files);
        }
      } finally {
        setImportingRole(null);
      }
      return;
    }
    pendingFolderRoleRef.current = role;
    folderInputRef.current?.click();
  };

  const handleBrowserFolderChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const role = pendingFolderRoleRef.current;
    const files = e.target.files;
    if (!role || !files || files.length === 0) return;

    setImportingRole(role);
    try {
      const prefix =
        role === 'publicidad'
          ? 'C:\\vMixMedia\\Publicidad\\'
          : `C:\\vMixMedia\\${ROLE_META[role].label}\\`;
      const res = await scanBrowserFolderFiles(files, prefix);
      if (res && res.files.length > 0) {
        await assignRoleResult(role, res.folderName, res.files);
      }
    } finally {
      setImportingRole(null);
      pendingFolderRoleRef.current = null;
      e.target.value = '';
    }
  };

  const handleToggleSmartDay = (dayIdx: number) => {
    setSmartDaysOfWeek((prev) =>
      prev.includes(dayIdx)
        ? prev.filter((d) => d !== dayIdx)
        : [...prev, dayIdx].sort((a, b) => a - b)
    );
  };

  const handleAddSmartCustomSlot = () => {
    const defaultType: TemplateSlotType = seriesList.length > 0 ? 'series' : 'playlist';
    const defaultRef =
      defaultType === 'series'
        ? seriesList[0]?.id || ''
        : playlists[0]?.id || mediaItems[0]?.id || '';
    setSmartCustomSlots((prev) => [
      ...prev,
      {
        id: generateId('sc'),
        startTime: '17:00',
        endTime: '',
        type: defaultType,
        refId: defaultRef,
        isFixedTime: true,
        allowAds: true,
      },
    ]);
  };

  const executeBuildAndGenerateSmart = async () => {
    setConfirmOverwriteMode('none');
    setGenerating(true);
    setSmartFeedback(null);
    setGenError(null);
    try {
      const touchedPlaylists: Playlist[] = [];

      // Reuse existing "Cat. <Nombre>" playlist instead of creating duplicates
      const resolvePlaylistOrCategory = async (
        selection: string,
        role: FolderRole,
        sStart: string,
        sEnd: string
      ): Promise<string> => {
        if (!selection) return '';
        if (!selection.startsWith('cat:')) return selection;

        const catName = selection.slice(4);
        const catItems = catalogCategoryCounts.get(catName) || [];
        if (catItems.length === 0) return '';

        const targetName = `Cat. ${catName}`;
        const existingPl =
          playlists.find((p) => p.name.toLowerCase() === catName.toLowerCase()) ||
          playlists.find((p) => p.name.toLowerCase() === targetName.toLowerCase());
        const mediaIds = catItems.map((m) => m.id).slice(0, 200);
        const pl: Playlist = existingPl
          ? {
              ...existingPl,
              mediaIds,
              targetSlotStart: sStart || existingPl.targetSlotStart,
              targetSlotEnd: sEnd || existingPl.targetSlotEnd,
              isFillerOnly: role === 'relleno' ? true : existingPl.isFillerOnly,
            }
          : {
              id: generateId('pl'),
              ownerId,
              name: targetName,
              mode:
                role === 'musica' || role === 'videos_cortos' || role === 'relleno'
                  ? 'shuffle'
                  : 'sequential',
              cutMode: role === 'peliculas' || role === 'predicas' ? 'finish_current' : 'hard_cut',
              targetSlotStart: sStart,
              targetSlotEnd: sEnd,
              mediaIds,
              isFillerOnly: role === 'relleno',
            };
        await onSavePlaylist(pl, !existingPl);
        touchedPlaylists.push(pl);
        return pl.id;
      };

      const resolvedInfantilId = await resolvePlaylistOrCategory(
        infantilPlaylistId,
        'infantil',
        infantilStart,
        infantilEnd
      );
      const resolvedPredicasId = await resolvePlaylistOrCategory(
        predicasPlaylistId,
        'predicas',
        predicasStart,
        broadcastEnd
      );
      const resolvedMusicaId = await resolvePlaylistOrCategory(
        musicaPlaylistId,
        'musica',
        musicaStart,
        musicaEnd
      );
      const resolvedPeliculasId = await resolvePlaylistOrCategory(
        peliculasPlaylistId,
        'peliculas',
        peliculasStartNight,
        broadcastEnd
      );
      const resolvedCortosId = await resolvePlaylistOrCategory(
        videosCortosPlaylistId,
        'videos_cortos',
        broadcastStart,
        broadcastEnd
      );
      const resolvedFillerId = await resolvePlaylistOrCategory(
        fillerPlaylistId,
        'relleno',
        broadcastStart,
        broadcastEnd
      );

      let resolvedAdPodId = smartAdPodId;
      const touchedPods: AdPod[] = [];
      if (smartAdPodId.startsWith('cat:')) {
        const catName = smartAdPodId.slice(4);
        const catAds = catalogCategoryCounts.get(catName) || [];
        if (catAds.length > 0) {
          const targetPodName = `Tanda ${catName}`;
          const existingPod = adPods.find(
            (p) => p.name.toLowerCase() === targetPodName.toLowerCase()
          );
          const spotIds = catAds.map((m) => m.id).slice(0, 50);
          const pod: AdPod = existingPod
            ? { ...existingPod, spotIds }
            : {
                id: generateId('pod'),
                ownerId,
                name: targetPodName,
                introMediaId: '',
                outroMediaId: '',
                spotIds,
                prerollOverlapSec: 2,
              };
          await onSaveAdPod(pod, !existingPod);
          touchedPods.push(pod);
          resolvedAdPodId = pod.id;
        } else {
          resolvedAdPodId = '';
        }
      }

      const resolvedWindows: AdWindowRule[] =
        smartAdMode === 'windows' && resolvedAdPodId
          ? smartAdWindows
              .filter((w) => w.count > 0 && w.startTime && w.endTime)
              .map((w) => {
                const resolvedMode: AdWindowPlacementMode =
                  smartSpotsPerBreak === 1 ? 'single_spot_rotate' : 'full_pod';
                return {
                  ...w,
                  id: generateId('win'),
                  adPodId: resolvedAdPodId,
                  mode: resolvedMode,
                  ...(resolvedMode === 'full_pod' && smartSpotsPerBreak > 0
                    ? { spotsPerBreak: smartSpotsPerBreak }
                    : {}),
                };
              })
          : [];

      const shouldUpdateExisting = smartSaveMode === 'update' && Boolean(selectedTpl);
      const builtTpl = buildSmartChannelTemplate({
        ownerId,
        existingTemplateId: shouldUpdateExisting && selectedTpl ? selectedTpl.id : undefined,
        templateName: smartTemplateName,
        broadcastStart,
        broadcastEnd,
        daysOfWeek: smartDaysOfWeek,
        infantilPlaylistId: resolvedInfantilId,
        infantilStart,
        infantilEnd,
        predicasPlaylistId: resolvedPredicasId,
        predicasStart,
        predicasStartEvening: enablePredicasEvening ? predicasStartEvening : '',
        musicaPlaylistId: resolvedMusicaId,
        musicaStart,
        musicaEnd,
        peliculasPlaylistId: resolvedPeliculasId,
        peliculasStartAfternoon: enablePeliculasAfternoon ? peliculasStartAfternoon : '',
        peliculasStartNight: enablePeliculasNight ? peliculasStartNight : '',
        videosCortosPlaylistId: resolvedCortosId,
        fillerPlaylistId: resolvedFillerId,
        adPodId: resolvedAdPodId,
        adIntervalMin: smartAdIntervalMin,
        spotsPerBreak: smartSpotsPerBreak > 0 ? smartSpotsPerBreak : undefined,
        smartAdWindows: resolvedWindows,
        customSlots: smartCustomSlots.filter((c) => c.refId && c.startTime),
      });

      await onSaveTemplate(builtTpl, !shouldUpdateExisting);
      setSelectedTplId(builtTpl.id);

      // Merge touched playlists/pods/template synchronously
      const plMap = new Map<string, Playlist>(playlists.map((p) => [p.id, p]));
      touchedPlaylists.forEach((p) => plMap.set(p.id, p));
      const podMap = new Map<string, AdPod>(adPods.map((p) => [p.id, p]));
      touchedPods.forEach((p) => podMap.set(p.id, p));
      const mergedTemplates = [builtTpl, ...templates.filter((t) => t.id !== builtTpl.id)];

      const result = generateScheduleRange({
        ownerId,
        startDateKey,
        daysCount,
        templates: mergedTemplates,
        mediaItems,
        seriesList,
        playlists: Array.from(plMap.values()),
        adPods: Array.from(podMap.values()),
        trafficConfig,
        advanceSeriesCursors: advanceSeries,
        dayEndLimit: respectBroadcastEnd ? broadcastEnd : undefined,
        forcedTemplateId: forcedTemplateId === builtTpl.id ? builtTpl.id : undefined,
        skipUnassignedDays,
        preserveExistingDateKeys: preserveExistingDays ? existingInRangeKeys : [],
      });

      await onSaveGeneratedDays(
        result.days,
        advanceSeries ? result.updatedSeriesCursors : {}
      );

      setLastSummary({
        ...result.stats,
        firstDate: result.days[0]?.dateKey || startDateKey,
      });

      const hasWarnings =
        result.stats.skippedUnassignedDays > 0 || result.stats.skippedAdBreaks > 0;
      setSmartFeedback({
        type: hasWarnings ? 'warn' : 'ok',
        text: `Plantilla "${builtTpl.name}" ${shouldUpdateExisting ? 'actualizada' : 'creada'} (${builtTpl.slots.length} franjas) · ${result.days.length} días generados${result.stats.preservedExistingDays > 0 ? ` · ${result.stats.preservedExistingDays} días existentes conservados` : ''}${result.stats.skippedUnassignedDays > 0 ? ` · ${result.stats.skippedUnassignedDays} días sin plantilla quedaron vacíos` : ''}.`,
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleBuildAndGenerateSmart = async () => {
    const hasCustom = smartCustomSlots.some((c) => c.refId && c.startTime);
    if (
      !infantilPlaylistId &&
      !predicasPlaylistId &&
      !musicaPlaylistId &&
      !peliculasPlaylistId &&
      !videosCortosPlaylistId &&
      !hasCustom
    ) {
      setSmartFeedback({
        type: 'warn',
        text: 'Selecciona al menos una carpeta, categoría, playlist o agrega un bloque personalizado.',
      });
      return;
    }

    if (!preserveExistingDays && existingInRangeKeys.length > 0) {
      setConfirmOverwriteMode('smart');
      return;
    }
    await executeBuildAndGenerateSmart();
  };

  const executeGenerate = async () => {
    setConfirmOverwriteMode('none');
    setGenError(null);
    if (templates.length === 0) {
      setGenError('Primero crea al menos una plantilla semanal para poder generar días.');
      return;
    }

    setGenerating(true);
    try {
      const result = generateScheduleRange({
        ownerId,
        startDateKey,
        daysCount,
        templates,
        mediaItems,
        seriesList,
        playlists,
        adPods,
        trafficConfig,
        advanceSeriesCursors: advanceSeries,
        dayEndLimit: respectBroadcastEnd ? broadcastEnd : undefined,
        forcedTemplateId: forcedTemplateId || undefined,
        skipUnassignedDays,
        preserveExistingDateKeys: preserveExistingDays ? existingInRangeKeys : [],
      });

      if (result.days.length > 0) {
        await onSaveGeneratedDays(
          result.days,
          advanceSeries ? result.updatedSeriesCursors : {}
        );
      }

      setLastSummary({
        ...result.stats,
        firstDate: result.days[0]?.dateKey || startDateKey,
      });
    } finally {
      setGenerating(false);
    }
  };

  const handleGenerate = async () => {
    setGenError(null);
    if (templates.length === 0) {
      setGenError('Primero crea al menos una plantilla semanal para poder generar días.');
      return;
    }
    if (!preserveExistingDays && existingInRangeKeys.length > 0) {
      setConfirmOverwriteMode('manual');
      return;
    }
    await executeGenerate();
  };

  const handleSaveTemplateName = async () => {
    if (!selectedTpl) return;
    const trimmed = tplNameDraft.trim();
    if (!trimmed) {
      setTplNameDraft(selectedTpl.name);
      setEditingTplName(false);
      return;
    }
    if (trimmed !== selectedTpl.name) {
      await onSaveTemplate({ ...selectedTpl, name: trimmed }, false);
    }
    setEditingTplName(false);
  };

  const handleDuplicateTemplate = async (tpl: DayTemplate) => {
    const copy: DayTemplate = {
      ...tpl,
      id: generateId('tpl'),
      name: `${tpl.name} (Copia)`,
      daysOfWeek: [],
      slots: tpl.slots.map((s) => ({ ...s, id: generateId('sl') })),
      adWindows: (tpl.adWindows || []).map((w) => ({ ...w, id: generateId('win') })),
    };
    await onSaveTemplate(copy, true);
    setSelectedTplId(copy.id);
  };

  const handleDeleteTemplateSafe = async (tplId: string) => {
    const remaining = templates.filter((t) => t.id !== tplId);
    if (selectedTplId === tplId) {
      setSelectedTplId(remaining[0]?.id || '');
    }
    await onDeleteTemplate(tplId);
  };

  const sortSlotsChronologically = (slots: TemplateSlot[]) =>
    [...slots].sort((a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime));

  const handleUpdateSlotInline = async (
    slotId: string,
    patch: Partial<
      Pick<TemplateSlot, 'startTime' | 'endTime' | 'isFixedTime' | 'adBreakIntervalMin' | 'adPodId'>
    >,
    options?: { autoSortNow?: boolean }
  ) => {
    if (!selectedTpl) return;
    setSlotError(null);
    const updatedSlots = selectedTpl.slots.map((s) => {
      if (s.id !== slotId) return s;
      const nextStart = patch.startTime !== undefined ? patch.startTime : s.startTime;
      const rawEnd = patch.endTime !== undefined ? patch.endTime : s.endTime;
      const nextEnd = rawEnd && rawEnd.trim() ? rawEnd.trim() : undefined;
      return {
        ...s,
        startTime: nextStart || s.startTime,
        endTime: nextEnd,
        isFixedTime: patch.isFixedTime !== undefined ? patch.isFixedTime : s.isFixedTime,
        ...(patch.adBreakIntervalMin !== undefined
          ? { adBreakIntervalMin: patch.adBreakIntervalMin }
          : {}),
        ...(patch.adPodId !== undefined ? { adPodId: patch.adPodId } : {}),
      };
    });
    const sorted = sortSlotsChronologically(updatedSlots);
    if (patch.startTime !== undefined && !options?.autoSortNow) {
      if (sortDebounceRef.current !== null) {
        window.clearTimeout(sortDebounceRef.current);
      }
      sortDebounceRef.current = window.setTimeout(() => {
        setFocusedSlotTimeId(null);
        setSlotOrderIds(sorted.map((s) => s.id));
        sortDebounceRef.current = null;
      }, 650);
    } else if (patch.startTime !== undefined || options?.autoSortNow) {
      if (sortDebounceRef.current !== null) {
        window.clearTimeout(sortDebounceRef.current);
        sortDebounceRef.current = null;
      }
      setFocusedSlotTimeId(null);
      setSlotOrderIds(sorted.map((s) => s.id));
    }
    await onSaveTemplate({ ...selectedTpl, slots: sorted }, false);
  };

  const handleSortSlotsByTime = async () => {
    if (!selectedTpl) return;
    const sorted = sortSlotsChronologically(selectedTpl.slots);
    setSlotOrderIds(sorted.map((s) => s.id));
    await onSaveTemplate({ ...selectedTpl, slots: sorted }, false);
  };

  const handleToggleSlotDay = async (slot: TemplateSlot, dayIdx: number) => {
    if (!selectedTpl) return;
    const current =
      slot.daysOfWeek && slot.daysOfWeek.length > 0
        ? [...slot.daysOfWeek]
        : [0, 1, 2, 3, 4, 5, 6];
    const has = current.includes(dayIdx);
    const next = has ? current.filter((d) => d !== dayIdx) : [...current, dayIdx].sort((a, b) => a - b);
    if (next.length === 0) return; // keep at least 1 active day
    const updatedSlots = selectedTpl.slots.map((s) => {
      if (s.id !== slot.id) return s;
      if (next.length === 7) {
        const { daysOfWeek: _removed, ...rest } = s;
        return rest;
      }
      return { ...s, daysOfWeek: next };
    });
    await onSaveTemplate({ ...selectedTpl, slots: updatedSlots }, false);
  };

  const handleSetSlotDaily = async (slot: TemplateSlot) => {
    if (!selectedTpl) return;
    const updatedSlots = selectedTpl.slots.map((s) => {
      if (s.id !== slot.id) return s;
      const { daysOfWeek: _removed, ...rest } = s;
      return rest;
    });
    await onSaveTemplate({ ...selectedTpl, slots: updatedSlots }, false);
  };

  const formatSlotDaysLabel = (days?: number[]): string => {
    if (!days || days.length === 0 || days.length >= 7) return 'Diario';
    const sorted = [...new Set(days)].sort((a, b) => a - b);
    if (sorted.length === 5 && [0, 1, 2, 3, 4].every((d) => sorted.includes(d))) return 'Lun–Vie';
    if (sorted.length === 2 && sorted[0] === 5 && sorted[1] === 6) return 'Sáb–Dom';
    return sorted.map((d) => DAY_NAMES_SHORT[d]).join(', ');
  };

  const insertRefIntoTemplate = async (
    type: 'series' | 'playlist_rotate' | 'playlist',
    refId: string
  ) => {
    if (!selectedTpl) return;
    const sorted = [...selectedTpl.slots].sort((a, b) => a.startTime.localeCompare(b.startTime));
    const startTimeHHMM = getNextTplEndHHMM(sorted);
    const newSlot: TemplateSlot = {
      id: generateId('sl'),
      startTime: startTimeHHMM,
      type,
      isFixedTime: true,
      refId,
      adPodId: '',
      adBreakIntervalMin: 0,
    };
    await onSaveTemplate({ ...selectedTpl, slots: [...sorted, newSlot] }, false);
  };

  const handleToggleSlotAds = async (slot: TemplateSlot) => {
    if (!selectedTpl) return;
    setSlotError(null);
    const currentlyWithAds = slot.adBreakIntervalMin > 0;
    if (!currentlyWithAds && adPods.length === 0) {
      setSlotError(
        'No hay tandas publicitarias creadas todavía. Crea una en el apartado Publicidad para activar pausas.'
      );
      return;
    }
    const fallbackPod = slot.adPodId || slotAdPod || adPods[0]?.id || '';
    const fallbackSpots = !currentlyWithAds && slotSpotsPerBreak > 0 ? slotSpotsPerBreak : undefined;
    const updatedSlots = selectedTpl.slots.map((s) =>
      s.id === slot.id
        ? {
            ...s,
            adPodId: currentlyWithAds ? '' : fallbackPod,
            adBreakIntervalMin: currentlyWithAds ? 0 : Math.max(5, slotAdInterval || 15),
            spotsPerBreak: currentlyWithAds ? undefined : (s.spotsPerBreak ?? fallbackSpots),
          }
        : s
    );
    await onSaveTemplate({ ...selectedTpl, slots: updatedSlots }, false);
  };

  const handleRemoveSlot = async (slotId: string) => {
    if (!selectedTpl) return;
    if (replacingSlotId === slotId) setReplacingSlotId(null);
    await onSaveTemplate(
      {
        ...selectedTpl,
        slots: selectedTpl.slots.filter((s) => s.id !== slotId),
      },
      false
    );
  };

  const handleOpenQuickReplace = (slot: TemplateSlot) => {
    if (replacingSlotId === slot.id) {
      setReplacingSlotId(null);
      return;
    }
    setReplacingSlotId(slot.id);
    setReplaceSearch('');
    const initialTab: 'media' | 'series' | 'playlists' =
      slot.type === 'series'
        ? 'series'
        : slot.type === 'playlist' || slot.type === 'playlist_rotate'
        ? 'playlists'
        : 'media';
    setReplaceTab(initialTab);
    if (slot.type === 'fixed_media' && slot.refId) {
      const cur = mediaItems.find((m) => m.id === slot.refId);
      setReplaceCatFilter(cur ? getItemCategoryLabel(cur) : 'all');
    } else {
      setReplaceCatFilter('all');
    }
  };

  const handleQuickReplaceSlot = async (
    slot: TemplateSlot,
    newType: TemplateSlotType,
    newRefId: string,
    newLabel: string
  ) => {
    if (!selectedTpl) {
      setReplacingSlotId(null);
      return;
    }
    if (newType === slot.type && newRefId === slot.refId) {
      setReplacingSlotId(null);
      return;
    }
    const updatedSlots = selectedTpl.slots.map((s) =>
      s.id === slot.id ? { ...s, type: newType, refId: newRefId } : s
    );
    await onSaveTemplate({ ...selectedTpl, slots: updatedSlots }, false);
    setReplacingSlotId(null);
    setReplaceNotice(
      slot.refId
        ? `Franja ${slot.startTime} reemplazada por "${newLabel}".`
        : `Franja ${slot.startTime} asignada a "${newLabel}".`
    );
    window.setTimeout(() => setReplaceNotice(null), 4000);
  };

  const filteredTplCatalogMedia = useMemo(() => {
    const q = tplCatalogSearch.trim().toLowerCase();
    return mediaItems.filter((m) => {
      if (tplCatalogCatFilter !== 'all' && getItemCategoryLabel(m) !== tplCatalogCatFilter) {
        return false;
      }
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        getItemCategoryLabel(m).toLowerCase().includes(q)
      );
    });
  }, [mediaItems, tplCatalogCatFilter, tplCatalogSearch]);

  const secsToHHMM = (totalSec: number) => {
    const clamped = ((Math.round(totalSec) % 86400) + 86400) % 86400;
    const h = Math.floor(clamped / 3600);
    const m = Math.floor((clamped % 3600) / 60);
    return `${pad2(h)}:${pad2(m)}`;
  };

  const estimateSlotDurationSec = (slot: TemplateSlot): number => {
    if (slot.endTime && slot.endTime > slot.startTime) {
      return Math.max(60, timecodeToSeconds(slot.endTime) - timecodeToSeconds(slot.startTime));
    }
    if (slot.type === 'fixed_media') {
      const m = mediaItems.find((i) => i.id === slot.refId);
      if (m) return Math.max(60, m.durationSec);
    } else if (slot.type === 'series') {
      const s = seriesList.find((i) => i.id === slot.refId);
      if (s?.episodes[0]?.durationSec) return Math.max(60, s.episodes[0].durationSec);
    } else {
      const pl = playlists.find((i) => i.id === slot.refId);
      if (pl && pl.mediaIds.length > 0) {
        const sum = pl.mediaIds.reduce(
          (acc, mid) => acc + (mediaItems.find((m) => m.id === mid)?.durationSec || 0),
          0
        );
        if (sum > 0) return sum;
      }
    }
    return 1800; // Default 30 min when unresolved
  };

  const recalculateTemplateSlotTimes = (slots: TemplateSlot[]): TemplateSlot[] => {
    let cursorSec =
      slots.length > 0 ? timecodeToSeconds(slots[0].startTime) : timecodeToSeconds('05:45');
    return slots.map((slot, idx) => {
      if (idx > 0 && slot.isFixedTime) {
        cursorSec = timecodeToSeconds(slot.startTime);
      }
      const nextStart =
        idx === 0 || slot.isFixedTime ? slot.startTime.slice(0, 5) : secsToHHMM(cursorSec);
      const durSec = estimateSlotDurationSec({ ...slot, startTime: nextStart });
      cursorSec = timecodeToSeconds(nextStart) + durSec;
      return {
        ...slot,
        startTime: nextStart,
      };
    });
  };

  const getNextTplEndHHMM = (slots: TemplateSlot[]): string => {
    if (slots.length === 0) return '05:45';
    const sorted = [...slots].sort((a, b) => a.startTime.localeCompare(b.startTime));
    const last = sorted[sorted.length - 1];
    return secsToHHMM(timecodeToSeconds(last.startTime) + estimateSlotDurationSec(last));
  };

  const insertMediaIntoTemplate = async (mediaId: string, beforeSlotId?: string | null) => {
    if (!selectedTpl) return;
    const media = mediaItems.find((m) => m.id === mediaId);
    if (!media) return;

    const sorted = [...selectedTpl.slots].sort((a, b) => a.startTime.localeCompare(b.startTime));
    const startTimeHHMM = beforeSlotId
      ? sorted.find((s) => s.id === beforeSlotId)?.startTime.slice(0, 5) || getNextTplEndHHMM(sorted)
      : getNextTplEndHHMM(sorted);

    const newSlot: TemplateSlot = {
      id: generateId('sl'),
      startTime: startTimeHHMM,
      type: 'fixed_media',
      isFixedTime: false,
      refId: media.id,
      adPodId: '',
      adBreakIntervalMin: 0,
    };

    if (beforeSlotId) {
      const idx = sorted.findIndex((s) => s.id === beforeSlotId);
      if (idx >= 0) {
        sorted.splice(idx, 0, newSlot);
      } else {
        sorted.push(newSlot);
      }
    } else {
      sorted.push(newSlot);
    }

    const nextSlots = beforeSlotId ? recalculateTemplateSlotTimes(sorted) : sorted;
    await onSaveTemplate({ ...selectedTpl, slots: nextSlots }, false);
  };

  const reorderTemplateSlot = async (sourceSlotId: string, targetSlotId: string) => {
    if (!selectedTpl || sourceSlotId === targetSlotId) return;
    const sorted = [...selectedTpl.slots].sort((a, b) => a.startTime.localeCompare(b.startTime));
    const fromIdx = sorted.findIndex((s) => s.id === sourceSlotId);
    const toIdx = sorted.findIndex((s) => s.id === targetSlotId);
    if (fromIdx < 0 || toIdx < 0) return;

    const firstStart = sorted[0].startTime.slice(0, 5);
    const [moved] = sorted.splice(fromIdx, 1);
    sorted.splice(toIdx, 0, { ...moved, isFixedTime: false });
    if (!sorted[0].isFixedTime) {
      sorted[0] = { ...sorted[0], startTime: firstStart };
    }
    const nextSlots = recalculateTemplateSlotTimes(sorted);
    await onSaveTemplate({ ...selectedTpl, slots: nextSlots }, false);
  };

  const clearTplDragState = () => {
    setDraggingTplMediaId(null);
    setDraggingSlotId(null);
    setDropTargetSlotId(null);
    setIsTplTableDropOver(false);
  };

  const resetWinForm = () => {
    setEditingWinId(null);
    setWinError(null);
  };

  const handleStartEditAdWindow = (w: AdWindowRule) => {
    setEditingWinId(w.id);
    setWinStart(w.startTime);
    setWinEnd(w.endTime);
    setWinCount(w.count);
    setWinAdPodId(w.adPodId || adPods[0]?.id || '');
    setWinMode(w.mode);
    setWinSpotsPerBreak(w.spotsPerBreak ?? 0);
    setWinError(null);
  };

  const handleSubmitAdWindow = async (e: React.FormEvent) => {
    e.preventDefault();
    setWinError(null);
    if (!selectedTpl) return;
    const targetPod = winAdPodId || adPods[0]?.id || '';
    if (!targetPod) {
      setWinError('Primero crea una tanda publicitaria en el apartado Publicidad.');
      return;
    }
    if (!winStart || !winEnd || winEnd <= winStart) {
      setWinError('La hora "Hasta" debe ser posterior a "Desde".');
      return;
    }
    if (winCount <= 0) {
      setWinError('La cantidad debe ser al menos 1.');
      return;
    }

    const rule: AdWindowRule = {
      id: editingWinId || generateId('win'),
      startTime: winStart,
      endTime: winEnd,
      count: Math.max(1, Math.min(24, winCount)),
      adPodId: targetPod,
      mode: winMode,
      ...(winMode === 'full_pod' && winSpotsPerBreak > 0
        ? { spotsPerBreak: winSpotsPerBreak }
        : {}),
    };
    const nextWindows = editingWinId
      ? (selectedTpl.adWindows || []).map((w) => (w.id === editingWinId ? rule : w))
      : [...(selectedTpl.adWindows || []), rule];

    await onSaveTemplate({ ...selectedTpl, adWindows: nextWindows }, false);
    resetWinForm();
  };

  const handleRemoveAdWindow = async (winId: string) => {
    if (!selectedTpl) return;
    if (editingWinId === winId) resetWinForm();
    await onSaveTemplate(
      {
        ...selectedTpl,
        adWindows: (selectedTpl.adWindows || []).filter((w) => w.id !== winId),
      },
      false
    );
  };

  const handleToggleDay = async (dayIdx: number) => {
    if (!selectedTpl) return;
    const exists = selectedTpl.daysOfWeek.includes(dayIdx);
    const updatedDays = exists
      ? selectedTpl.daysOfWeek.filter((d) => d !== dayIdx)
      : [...selectedTpl.daysOfWeek, dayIdx].sort((a, b) => a - b);
    await onSaveTemplate({ ...selectedTpl, daysOfWeek: updatedDays }, false);
  };

  const handleCreateTemplate = async () => {
    const tpl: DayTemplate = {
      id: generateId('tpl'),
      ownerId,
      name: `Plantilla ${templates.length + 1}`,
      daysOfWeek: [],
      slots: [],
      adWindows: [],
      autoFillPlaylistId: playlists.find((p) => p.isFillerOnly)?.id || '',
    };
    await onSaveTemplate(tpl, true);
    setSelectedTplId(tpl.id);
    setTplNameDraft(tpl.name);
    setEditingTplName(true);
  };

  const resolveRefName = (slot: TemplateSlot): string => {
    if (!slot.refId) {
      return slot.guideLabel || 'Por asignar';
    }
    if (slot.type === 'fixed_media') {
      return mediaItems.find((m) => m.id === slot.refId)?.title || slot.guideLabel || 'Media eliminado';
    }
    if (slot.type === 'series') {
      return seriesList.find((s) => s.id === slot.refId)?.title || slot.guideLabel || 'Serie eliminada';
    }
    return playlists.find((p) => p.id === slot.refId)?.name || slot.guideLabel || 'Playlist eliminada';
  };

  const handleExportTemplateFile = (tpl: DayTemplate) => {
    const slotLabels: Record<string, string> = {};
    tpl.slots.forEach((slot) => {
      slotLabels[slot.id] = resolveRefName(slot);
    });
    const payload = {
      format: 'canalflow-template-v1',
      exportedAt: new Date().toISOString(),
      template: tpl,
      slotLabels,
    };
    const slug = tpl.name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'plantilla';
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `canalflow-parrilla-${slug}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    setSmartFeedback({
      type: 'ok',
      text: `Archivo guardado: canalflow-parrilla-${slug}.json (${tpl.slots.length} franjas con sus horarios y nombres de guía).`,
    });
  };

  const handleImportTemplateFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText) as {
        format?: string;
        template?: Partial<DayTemplate>;
        slotLabels?: Record<string, string>;
        slots?: unknown;
        name?: string;
        daysOfWeek?: number[];
        autoFillPlaylistId?: string;
        adWindows?: AdWindowRule[];
      };

      const rawTpl =
        parsed && typeof parsed === 'object' && parsed.template && Array.isArray(parsed.template.slots)
          ? parsed.template
          : parsed && typeof parsed === 'object' && Array.isArray(parsed.slots)
            ? (parsed as Partial<DayTemplate>)
            : null;

      if (!rawTpl || !Array.isArray(rawTpl.slots)) {
        setSmartFeedback({
          type: 'warn',
          text: 'El archivo seleccionado no es una plantilla válida de CanalFlow (.json).',
        });
        return;
      }

      const slotLabels =
        parsed.slotLabels && typeof parsed.slotLabels === 'object' ? parsed.slotLabels : {};

      let linkedCount = 0;
      let pendingCount = 0;
      const seenSlotIds = new Set<string>();

      const validSlots: TemplateSlot[] = rawTpl.slots
        .filter((s): s is TemplateSlot => Boolean(s && typeof s === 'object' && typeof s.startTime === 'string'))
        .map((rawSlot, idx) => {
          const baseId =
            typeof rawSlot.id === 'string' && rawSlot.id.trim()
              ? rawSlot.id.trim()
              : `sl_imp_${idx + 1}`;
          let slotId = baseId;
          while (seenSlotIds.has(slotId)) {
            slotId = generateId('sl');
          }
          seenSlotIds.add(slotId);

          const slotType: TemplateSlotType =
            rawSlot.type === 'series' || rawSlot.type === 'playlist_rotate'
              ? rawSlot.type
              : 'fixed_media';

          const rawRef = typeof rawSlot.refId === 'string' ? rawSlot.refId : '';
          let validRefId = '';
          if (rawRef) {
            if (slotType === 'fixed_media' && mediaItems.some((m) => m.id === rawRef)) {
              validRefId = rawRef;
            } else if (
              slotType === 'series' &&
              seriesList.some((s) => s.id === rawRef && s.episodes.length > 0)
            ) {
              validRefId = rawRef;
            } else if (
              slotType === 'playlist_rotate' &&
              playlists.some((p) => p.id === rawRef && p.mediaIds.length > 0)
            ) {
              validRefId = rawRef;
            }
          }

          if (validRefId) {
            linkedCount++;
          } else {
            pendingCount++;
          }

          const savedLabel =
            (typeof rawSlot.guideLabel === 'string' && rawSlot.guideLabel.trim()) ||
            (typeof rawSlot.id === 'string' && slotLabels[rawSlot.id]?.trim()) ||
            'Por asignar';

          const validAdPodId =
            typeof rawSlot.adPodId === 'string' && adPods.some((a) => a.id === rawSlot.adPodId)
              ? rawSlot.adPodId
              : '';

          const validDays = Array.isArray(rawSlot.daysOfWeek)
            ? rawSlot.daysOfWeek.filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6)
            : undefined;

          return {
            id: slotId,
            startTime: rawSlot.startTime,
            ...(typeof rawSlot.endTime === 'string' && rawSlot.endTime.trim()
              ? { endTime: rawSlot.endTime.trim() }
              : {}),
            type: slotType,
            isFixedTime: rawSlot.isFixedTime !== false,
            refId: validRefId,
            guideLabel: savedLabel,
            adPodId: validAdPodId,
            adBreakIntervalMin:
              typeof rawSlot.adBreakIntervalMin === 'number' && Number.isFinite(rawSlot.adBreakIntervalMin)
                ? Math.max(0, Math.round(rawSlot.adBreakIntervalMin))
                : 0,
            ...(typeof rawSlot.spotsPerBreak === 'number' && Number.isFinite(rawSlot.spotsPerBreak)
              ? { spotsPerBreak: Math.max(1, Math.round(rawSlot.spotsPerBreak)) }
              : {}),
            ...(validDays && validDays.length > 0 ? { daysOfWeek: validDays } : {}),
          };
        });

      const rawAutoFill =
        typeof rawTpl.autoFillPlaylistId === 'string' ? rawTpl.autoFillPlaylistId : '';
      const validAutoFill =
        rawAutoFill && playlists.some((p) => p.id === rawAutoFill && p.mediaIds.length > 0)
          ? rawAutoFill
          : '';

      const validTplDays = Array.isArray(rawTpl.daysOfWeek)
        ? rawTpl.daysOfWeek.filter((d): d is number => typeof d === 'number' && d >= 0 && d <= 6)
        : [0, 1, 2, 3, 4, 5, 6];

      const validAdWindows: AdWindowRule[] = Array.isArray(rawTpl.adWindows)
        ? rawTpl.adWindows
            .filter(
              (w): w is AdWindowRule =>
                Boolean(w && typeof w === 'object' && typeof w.startTime === 'string' && typeof w.endTime === 'string')
            )
            .map((w) => ({
              ...w,
              id: typeof w.id === 'string' && w.id.trim() ? w.id : generateId('adw'),
              adPodId: adPods.some((a) => a.id === w.adPodId) ? w.adPodId : '',
            }))
        : [];

      const fallbackName = file.name.replace(/\.json$/i, '').replace(/[_-]+/g, ' ').trim() || 'Parrilla importada';
      const imported: DayTemplate = {
        id: generateId('tpl'),
        ownerId,
        name: typeof rawTpl.name === 'string' && rawTpl.name.trim() ? rawTpl.name.trim() : fallbackName,
        daysOfWeek: validTplDays,
        slots: validSlots,
        adWindows: validAdWindows,
        autoFillPlaylistId: validAutoFill,
      };

      await onSaveTemplate(imported, true);
      setSelectedTplId(imported.id);
      setSmartFeedback({
        type: pendingCount > 0 ? 'warn' : 'ok',
        text: `Parrilla "${imported.name}" abierta desde archivo sin crear carpetas vacías: ${validSlots.length} franjas (${linkedCount} vinculadas${pendingCount > 0 ? ` · ${pendingCount} marcadas "Por asignar" con su nombre de guía` : ''}).`,
      });
    } catch {
      setSmartFeedback({
        type: 'warn',
        text: 'No se pudo leer el archivo JSON. Verifica que sea una plantilla exportada por CanalFlow.',
      });
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-4">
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
        ref={templateFileInputRef}
        type="file"
        accept=".json,application/json"
        onChange={(e) => void handleImportTemplateFile(e)}
        className="hidden"
      />

      <div className="pb-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg sm:text-xl font-semibold text-white">
            Programación Diaria, Semanal y Mensual
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Crea tu plantilla, jala tus <strong className="text-slate-200">videos, series o playlists</strong> ya creados y asigna su horario directamente en cada fila.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => templateFileInputRef.current?.click()}
            title="Abrir una parrilla guardada en archivo .json"
            className="px-3 py-1.5 bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-sky-300 text-xs font-medium rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            Abrir archivo
          </button>
          <button
            type="button"
            onClick={() => void handleCreateTemplate()}
            className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Nueva Plantilla
          </button>
        </div>
      </div>

      {smartFeedback && (
        <div
          className={`rounded-lg px-4 py-2.5 text-xs border flex items-center justify-between gap-3 ${
            smartFeedback.type === 'warn'
              ? 'bg-amber-950/30 border-amber-700/60 text-amber-200'
              : 'bg-emerald-950/30 border-emerald-700/60 text-emerald-300'
          }`}
        >
          <span>{smartFeedback.text}</span>
          <button
            type="button"
            onClick={() => setSmartFeedback(null)}
            className="text-xs opacity-80 hover:opacity-100 underline shrink-0"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Generator Control Bar (always exposes template choice, end limit & day protection) */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          <div className="md:col-span-2 space-y-1.5">
            <label className="text-xs text-slate-300 block">Fecha Inicial</label>
            <input
              type="date"
              value={startDateKey}
              onChange={(e) => setStartDateKey(e.target.value)}
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono text-white"
            />
          </div>

          <div className="md:col-span-4 space-y-1.5">
            <label className="text-xs text-slate-300 block">Horizonte</label>
            <div className="grid grid-cols-5 gap-1">
              {[
                { days: 1, label: '1 Día' },
                { days: 7, label: '1 Sem' },
                { days: 14, label: '2 Sem' },
                { days: 30, label: '1 Mes' },
                { days: 90, label: '3 Mes' },
              ].map((opt) => (
                <button
                  key={opt.days}
                  type="button"
                  onClick={() => setDaysCount(opt.days)}
                  className={`py-2 px-1 rounded-lg text-[11px] font-medium border transition-colors whitespace-nowrap ${
                    daysCount === opt.days
                      ? 'bg-amber-600 border-amber-500 text-white'
                      : 'bg-[#0B0F17] border-slate-700 text-slate-300 hover:border-slate-600'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="md:col-span-2 space-y-1.5">
            <label className="text-xs text-slate-300 block">Plantilla a aplicar</label>
            <select
              value={forcedTemplateId}
              onChange={(e) => setForcedTemplateId(e.target.value)}
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"
            >
              <option value="">Automático (días asignados)</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  Solo: {t.name}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2 space-y-1.5">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={respectBroadcastEnd}
                onChange={(e) => setRespectBroadcastEnd(e.target.checked)}
                className="accent-amber-500"
              />
              Cierre diario
            </label>
            <input
              type="time"
              disabled={!respectBroadcastEnd}
              value={broadcastEnd}
              onChange={(e) => setBroadcastEnd(e.target.value)}
              className="w-full bg-[#0B0F17] disabled:opacity-40 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
            />
          </div>

          <div className="md:col-span-2">
            <button
              type="button"
              disabled={generating}
              onClick={() => void handleGenerate()}
              className="w-full py-2.5 px-3 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              {generating
                ? 'Generando...'
                : daysCount === 1
                ? 'Generar 1 Día'
                : `Generar ${daysCount} Días`}
            </button>
          </div>
        </div>

        {/* Protection & Weekly Coverage Row */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800/80 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={preserveExistingDays}
                onChange={(e) => setPreserveExistingDays(e.target.checked)}
                className="accent-emerald-500"
              />
              <span>
                Conservar días ya programados{' '}
                <span className="font-mono text-slate-400">
                  ({existingInRangeKeys.length} en este rango)
                </span>
              </span>
            </label>

            {!forcedTemplateId && (
              <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={skipUnassignedDays}
                  onChange={(e) => setSkipUnassignedDays(e.target.checked)}
                  className="accent-amber-500"
                />
                Dejar vacíos los días sin plantilla
              </label>
            )}

            <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={advanceSeries}
                onChange={(e) => setAdvanceSeries(e.target.checked)}
                className="accent-amber-500"
              />
              Avanzar capítulos de series
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {weekCoverage.map((d) => {
              const covered = d.matched.length > 0;
              return (
                <span
                  key={d.label}
                  title={
                    covered
                      ? `${d.label}: ${d.matched.map((t) => t.name).join(', ')}`
                      : `${d.label}: Sin plantilla asignada`
                  }
                  className={`px-1.5 py-0.5 rounded text-[10px] font-mono border ${
                    d.matched.length > 1
                      ? 'bg-amber-950/50 border-amber-500/60 text-amber-300'
                      : covered
                      ? 'bg-emerald-950/40 border-emerald-700/50 text-emerald-300'
                      : 'bg-[#0B0F17] border-slate-800 text-slate-500'
                  }`}
                >
                  {d.label}
                </span>
              );
            })}
          </div>
        </div>

        {/* Inline Overwrite Confirmation (no window.confirm) */}
        {confirmOverwriteMode !== 'none' && (
          <div className="bg-amber-950/40 border border-amber-500/60 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 text-xs text-amber-100">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                Ya hay <span className="font-mono font-semibold">{existingInRangeKeys.length}</span>{' '}
                días con programación en este rango. Como desactivaste &ldquo;Conservar días ya programados&rdquo;, se reemplazarán por completo.
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmOverwriteMode('none')}
                className="px-3 py-1.5 text-xs text-slate-300 hover:text-white border border-slate-700 rounded-lg"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() =>
                  void (confirmOverwriteMode === 'smart'
                    ? executeBuildAndGenerateSmart()
                    : executeGenerate())
                }
                className="px-3 py-1.5 text-xs font-semibold bg-amber-600 hover:bg-amber-500 text-white rounded-lg"
              >
                Reemplazar {existingInRangeKeys.length} días
              </button>
            </div>
          </div>
        )}

        {genError && (
          <div className="bg-red-950/40 border border-red-700/60 rounded-lg px-4 py-2.5 text-xs text-red-200">
            {genError}
          </div>
        )}
      </div>

      {/* Generation Summary Banner */}
      {lastSummary && (
        <div className="space-y-2">
          <div className="bg-emerald-950/30 border border-emerald-700/60 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              <div className="text-xs text-slate-200">
                Se generaron <span className="font-mono font-semibold">{lastSummary.totalDays}</span>{' '}
                días (<span className="font-mono">{lastSummary.totalBlocks}</span> bloques totales ·{' '}
                <span className="font-mono">{lastSummary.fixedBlocks}</span> horarios fijos ·{' '}
                <span className="font-mono">{lastSummary.seriesEpisodesScheduled}</span> capítulos de series ·{' '}
                <span className="font-mono">{lastSummary.adBreakCues}</span> pausas en programas ·{' '}
                <span className="font-mono">{lastSummary.standaloneAdBlocks}</span> publicidades entre videos).
                {lastSummary.preservedExistingDays > 0 && (
                  <span className="text-emerald-300">
                    {' '}
                    · {lastSummary.preservedExistingDays} días existentes conservados sin cambios.
                  </span>
                )}
              </div>
            </div>
            {lastSummary.totalDays > 0 && (
              <button
                type="button"
                onClick={() => onOpenScheduleDay(lastSummary.firstDate)}
                className="px-3.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-medium rounded-lg whitespace-nowrap"
              >
                Ver Parrilla Generada
              </button>
            )}
          </div>

          {(lastSummary.skippedUnassignedDays > 0 || lastSummary.skippedAdBreaks > 0) && (
            <div className="bg-amber-950/35 border border-amber-600/50 rounded-xl px-4 py-3 flex items-start gap-2.5 text-xs text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                {lastSummary.skippedUnassignedDays > 0 && (
                  <div>
                    <strong>{lastSummary.skippedUnassignedDays} días</strong> quedaron vacíos porque no tienen ninguna plantilla asignada para ese día de la semana.
                  </div>
                )}
                {lastSummary.skippedAdBreaks > 0 && (
                  <div className="space-y-1">
                    <div>
                      <strong>{lastSummary.skippedAdBreaks} cortes publicitarios</strong> no pudieron insertarse:
                    </div>
                    {lastSummary.skippedAdBreakDetails && lastSummary.skippedAdBreakDetails.length > 0 ? (
                      <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-amber-200/90 max-h-28 overflow-y-auto">
                        {lastSummary.skippedAdBreakDetails.map((reason, idx) => (
                          <li key={idx}>{reason}</li>
                        ))}
                      </ul>
                    ) : (
                      <div className="text-[11px] text-amber-200/80">
                        Sin espacio antes de un bloque fijo, sin tanda creada o sin bloque cubriendo ese tramo horario.
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Templates Editor */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-3 space-y-2 lg:sticky lg:top-0 lg:max-h-[calc(100vh-8rem)] lg:overflow-y-auto pr-1">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2 className="text-xs font-semibold text-slate-300">Plantillas Semanales</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => templateFileInputRef.current?.click()}
                title="Abrir una parrilla guardada en archivo .json"
                className="text-xs text-sky-300 hover:text-sky-200 font-medium inline-flex items-center gap-1"
              >
                <Upload className="w-3.5 h-3.5" />
                Abrir
              </button>
              <button
                type="button"
                onClick={() => void handleCreateTemplate()}
                className="text-xs text-amber-400 hover:text-amber-300 font-medium inline-flex items-center gap-1"
              >
                <Plus className="w-3.5 h-3.5" />
                Nueva
              </button>
            </div>
          </div>
          {templates.length === 0 ? (
            <div className="bg-[#111827] border border-dashed border-slate-800 rounded-xl p-5 text-center text-xs text-slate-500">
              No hay plantillas creadas todavía. Pulsa &ldquo;Nueva Plantilla&rdquo; o abre un archivo guardado.
            </div>
          ) : (
            templates.map((tpl) => {
              const active = selectedTpl?.id === tpl.id;
              return (
                <div
                  key={tpl.id}
                  className={`w-full p-4 rounded-xl border transition-colors flex items-start justify-between gap-2 ${
                    active
                      ? 'bg-[#151E2E] border-amber-500/60'
                      : 'bg-[#111827] border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedTplId(tpl.id)}
                    className="flex-1 min-w-0 text-left space-y-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-sm font-semibold text-white truncate">
                        {tpl.name}
                      </span>
                      <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                        {tpl.slots.length} franjas
                      </span>
                    </div>
                    <div className="text-xs text-slate-400">
                      {tpl.daysOfWeek.length > 0
                        ? tpl.daysOfWeek.map((d) => DAY_NAMES_SHORT[d]).join(' · ')
                        : 'Sin días asignados'}
                    </div>
                  </button>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleDuplicateTemplate(tpl)}
                      title={`Duplicar plantilla ${tpl.name}`}
                      aria-label={`Duplicar plantilla ${tpl.name}`}
                      className="p-1.5 text-slate-500 hover:text-amber-300 rounded transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteTemplateSafe(tpl.id)}
                      title={`Eliminar plantilla ${tpl.name}`}
                      aria-label={`Eliminar plantilla ${tpl.name}`}
                      className="p-1.5 text-slate-500 hover:text-red-400 rounded transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {selectedTpl && (
          <div className="lg:col-span-9 min-w-0 bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <CalendarRange className="w-4 h-4 text-amber-400 shrink-0" />
                {editingTplName ? (
                  <div className="flex items-center gap-1.5 flex-1 max-w-sm">
                    <input
                      type="text"
                      value={tplNameDraft}
                      autoFocus
                      onChange={(e) => setTplNameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') void handleSaveTemplateName();
                        if (e.key === 'Escape') {
                          setTplNameDraft(selectedTpl.name);
                          setEditingTplName(false);
                        }
                      }}
                      className="flex-1 bg-[#0B0F17] border border-amber-500/60 rounded px-2.5 py-1 text-sm text-white"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveTemplateName()}
                      aria-label="Guardar nombre"
                      className="p-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTplNameDraft(selectedTpl.name);
                        setEditingTplName(false);
                      }}
                      aria-label="Cancelar"
                      className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTplNameDraft(selectedTpl.name);
                      setEditingTplName(true);
                    }}
                    title="Clic para renombrar plantilla"
                    className="group inline-flex items-center gap-1.5 min-w-0"
                  >
                    <h3 className="font-display text-base font-semibold text-white truncate">
                      {selectedTpl.name}
                    </h3>
                    <Pencil className="w-3.5 h-3.5 text-slate-500 group-hover:text-amber-400 shrink-0" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex flex-wrap gap-1.5">
                  {DAY_NAMES_SHORT.map((d, idx) => {
                    const on = selectedTpl.daysOfWeek.includes(idx);
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => void handleToggleDay(idx)}
                        className={`px-2 py-1 rounded text-[11px] font-medium border ${
                          on
                            ? 'bg-amber-950/50 border-amber-600/60 text-amber-300'
                            : 'bg-[#0B0F17] border-slate-800 text-slate-500'
                        }`}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  onClick={() => handleExportTemplateFile(selectedTpl)}
                  title="Guardar esta parrilla en un archivo .json para abrirla después"
                  className="px-2.5 py-1 text-[11px] text-emerald-300 hover:text-emerald-200 bg-emerald-950/30 border border-emerald-700/50 rounded inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  Guardar archivo
                </button>
                <button
                  type="button"
                  onClick={() => void handleDuplicateTemplate(selectedTpl)}
                  className="px-2.5 py-1 text-[11px] text-slate-300 hover:text-amber-300 bg-[#0B0F17] border border-slate-700 rounded inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Copy className="w-3 h-3" />
                  Duplicar
                </button>
                <button
                  type="button"
                  onClick={() => void handleDeleteTemplateSafe(selectedTpl.id)}
                  className="px-2.5 py-1 text-[11px] text-red-400 hover:text-red-300 hover:bg-red-950/30 border border-red-900/50 rounded inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Trash2 className="w-3 h-3" />
                  Eliminar
                </button>
              </div>
            </div>

            {/* Auto-fill Gap Playlist */}
            <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0B0F17] border border-slate-800 rounded-lg px-4 py-3 text-xs">
              <div>
                <span className="text-slate-200 font-medium block">
                  Carpeta / Playlist de Relleno automático:
                </span>
                <span className="text-[11px] text-slate-400">
                  Completa exactamente los minutos que falten hasta el siguiente horario fijo o cierre.
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={selectedTpl.autoFillPlaylistId}
                  onChange={(e) =>
                    void onSaveTemplate(
                      { ...selectedTpl, autoFillPlaylistId: e.target.value },
                      false
                    )
                  }
                  className="bg-[#111827] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white"
                >
                  <option value="">Sin relleno</option>
                  {playlists
                    .slice()
                    .sort(
                      (a, b) => Number(Boolean(b.isFillerOnly)) - Number(Boolean(a.isFillerOnly))
                    )
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.isFillerOnly ? `[Solo Relleno] ${p.name}` : p.name} ({p.mediaIds.length})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            {slotError && (
              <div className="text-[11px] text-amber-200 bg-amber-950/35 border border-amber-700/60 rounded px-3 py-1.5 flex items-center justify-between gap-2">
                <span>{slotError}</span>
                <button
                  type="button"
                  onClick={() => setSlotError(null)}
                  className="text-amber-300 hover:text-white underline shrink-0"
                >
                  Cerrar
                </button>
              </div>
            )}

            {/* Collapsible Drag-and-Drop Catalog Strip (Videos, Series & existing Playlists — zero auto-created folders) */}
            <div className="bg-[#0B0F17] border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80">
                <button
                  type="button"
                  onClick={() => setTplCatalogOpen((v) => !v)}
                  className="flex items-center gap-2 text-xs font-semibold text-white hover:text-amber-300 transition-colors"
                >
                  {tplCatalogOpen ? (
                    <ChevronUp className="w-4 h-4 text-amber-400" />
                  ) : (
                    <ChevronDown className="w-4 h-4 text-amber-400" />
                  )}
                  <span>Agregar desde mi biblioteca (sin crear carpetas)</span>
                </button>
                {tplCatalogOpen && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="inline-flex rounded-md bg-[#111827] border border-slate-700 p-0.5 text-[10px]">
                      {[
                        { id: 'media' as const, label: `Videos (${mediaItems.length})` },
                        { id: 'series' as const, label: `Series (${seriesList.length})` },
                        { id: 'playlists' as const, label: `Playlists (${playlists.length})` },
                      ].map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setTplCatalogTab(t.id)}
                          className={`px-2 py-0.5 rounded font-medium transition-colors ${
                            tplCatalogTab === t.id
                              ? 'bg-amber-600 text-white'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                    <div className="relative">
                      <Search className="w-3 h-3 text-slate-500 absolute left-2 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={tplCatalogSearch}
                        onChange={(e) => setTplCatalogSearch(e.target.value)}
                        placeholder="Buscar..."
                        className="bg-[#111827] border border-slate-700 rounded pl-7 pr-2 py-1 text-[11px] text-white w-36"
                      />
                    </div>
                    {tplCatalogTab === 'media' && (
                      <select
                        value={tplCatalogCatFilter}
                        onChange={(e) => setTplCatalogCatFilter(e.target.value)}
                        aria-label="Filtrar catálogo de plantilla"
                        className="bg-[#111827] border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200"
                      >
                        <option value="all">Todas</option>
                        {mediaCategories.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
              </div>

              {tplCatalogOpen && (
                <div className="p-2.5 space-y-2">
                  <div className="text-[10px] text-slate-400 px-1">
                    Usa tus videos, series o playlists existentes en <strong className="text-slate-200">una sola plantilla</strong>. Al agregarlos salen como <strong className="text-emerald-300">Diario</strong> y puedes marcar días específicos en cada fila. Sirve para generar <strong className="text-slate-200">1 Día</strong>, <strong className="text-slate-200">Semanal</strong> o <strong className="text-slate-200">Mensual</strong>.
                  </div>
                  {tplCatalogTab === 'media' &&
                    (filteredTplCatalogMedia.length === 0 ? (
                      <div className="text-[11px] text-slate-500 text-center py-2">
                        Sin videos para este filtro.
                      </div>
                    ) : (
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {filteredTplCatalogMedia.slice(0, 40).map((m) => (
                          <div
                            key={m.id}
                            draggable
                            onDragStart={(e) => {
                              setDraggingTplMediaId(m.id);
                              setDraggingSlotId(null);
                              e.dataTransfer.setData('application/x-canalflow-tpl-media', m.id);
                              e.dataTransfer.effectAllowed = 'copy';
                            }}
                            onDragEnd={clearTplDragState}
                            className={`shrink-0 w-48 bg-[#111827] border rounded-lg px-2 py-1.5 flex items-center gap-1.5 cursor-grab active:cursor-grabbing transition-colors select-none ${
                              draggingTplMediaId === m.id
                                ? 'border-amber-500 bg-amber-950/20 opacity-75'
                                : 'border-slate-800 hover:border-amber-500/60'
                            }`}
                          >
                            <GripVertical className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="text-[11px] font-medium text-white truncate">
                                {m.title}
                              </div>
                              <div className="text-[10px] text-slate-400 font-mono truncate">
                                {formatDurationCompact(m.durationSec)} · {getItemCategoryLabel(m)}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void insertMediaIntoTemplate(m.id, null)}
                              title={`Agregar "${m.title}" como Diario`}
                              className="p-1 rounded bg-slate-800 hover:bg-amber-600 text-amber-300 hover:text-white transition-colors shrink-0"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    ))}

                  {tplCatalogTab === 'series' && (() => {
                    const q = tplCatalogSearch.trim().toLowerCase();
                    const list = seriesList.filter(
                      (s) => !q || s.title.toLowerCase().includes(q)
                    );
                    return list.length === 0 ? (
                      <div className="text-[11px] text-slate-500 text-center py-2">
                        No hay series cargadas.
                      </div>
                    ) : (
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {list.map((s) => (
                          <div
                            key={s.id}
                            className="shrink-0 w-52 bg-[#111827] border border-slate-800 hover:border-amber-500/60 rounded-lg px-2.5 py-1.5 flex items-center gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-[11px] font-medium text-white truncate">
                                {s.title}
                              </div>
                              <div className="text-[10px] text-slate-400 font-mono truncate">
                                Serie · {s.episodes.length} episodios
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void insertRefIntoTemplate('series', s.id)}
                              title={`Agregar serie "${s.title}"`}
                              className="p-1 rounded bg-slate-800 hover:bg-amber-600 text-amber-300 hover:text-white transition-colors shrink-0"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    );
                  })()}

                  {tplCatalogTab === 'playlists' && (() => {
                    const q = tplCatalogSearch.trim().toLowerCase();
                    const list = playlists.filter(
                      (p) => !q || p.name.toLowerCase().includes(q)
                    );
                    return list.length === 0 ? (
                      <div className="text-[11px] text-slate-500 text-center py-2">
                        No hay playlists creadas.
                      </div>
                    ) : (
                      <div className="flex gap-2 overflow-x-auto pb-1">
                        {list.map((p) => (
                          <div
                            key={p.id}
                            className="shrink-0 w-56 bg-[#111827] border border-slate-800 hover:border-amber-500/60 rounded-lg px-2.5 py-1.5 flex items-center gap-2"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-[11px] font-medium text-white truncate">
                                {p.name}
                              </div>
                              <div className="text-[10px] text-slate-400 font-mono truncate">
                                {p.mediaIds.length} videos · {p.isFillerOnly ? 'Relleno' : 'Playlist'}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => void insertRefIntoTemplate('playlist_rotate', p.id)}
                              title={`Agregar "${p.name}" (1 video rotativo al día)`}
                              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-amber-600 text-amber-300 hover:text-white text-[10px] font-medium shrink-0"
                            >
                              +1/día
                            </button>
                            <button
                              type="button"
                              onClick={() => void insertRefIntoTemplate('playlist', p.id)}
                              title={`Agregar "${p.name}" como bloque continuo`}
                              className="p-1 rounded bg-slate-800 hover:bg-amber-600 text-amber-300 hover:text-white transition-colors shrink-0"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            {/* Slots Table Header Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>
                <strong className="text-slate-200">{selectedTpl.slots.length}</strong>{' '}
                {selectedTpl.slots.length === 1 ? 'bloque' : 'bloques'} · Edita la hora o las pausas directo en cada fila; se reordena automáticamente según su horario.
              </span>
              {selectedTpl.slots.length > 1 && (
                <button
                  type="button"
                  onClick={() => void handleSortSlotsByTime()}
                  className="px-2.5 py-1 rounded bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 text-slate-300 hover:text-amber-300 inline-flex items-center gap-1 transition-colors"
                >
                  <ArrowUpDown className="w-3 h-3" />
                  Ordenar por hora
                </button>
              )}
            </div>

            {/* Slots Table (Drop Zone with Sticky Header & Scroll) */}
            <div
              className={`max-h-[62vh] overflow-auto rounded-lg border transition-colors ${
                isTplTableDropOver
                  ? 'border-amber-500 ring-1 ring-amber-500/40'
                  : 'border-slate-800/70'
              }`}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = draggingSlotId ? 'move' : 'copy';
                if (!isTplTableDropOver) setIsTplTableDropOver(true);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setIsTplTableDropOver(false);
                  setDropTargetSlotId(null);
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                const mediaId =
                  e.dataTransfer.getData('application/x-canalflow-tpl-media') || draggingTplMediaId;
                const slotId =
                  e.dataTransfer.getData('application/x-canalflow-slot-id') || draggingSlotId;
                const targetId = dropTargetSlotId;
                clearTplDragState();
                if (mediaId) {
                  void insertMediaIntoTemplate(mediaId, targetId);
                } else if (slotId && targetId) {
                  void reorderTemplateSlot(slotId, targetId);
                }
              }}
            >
              {replaceNotice && (
                <div className="px-3 py-2 bg-emerald-950/40 border-b border-emerald-700/50 text-[11px] text-emerald-200 flex items-center justify-between gap-2">
                  <span>{replaceNotice}</span>
                  <button
                    type="button"
                    onClick={() => setReplaceNotice(null)}
                    className="text-emerald-300 hover:text-white underline"
                  >
                    Cerrar
                  </button>
                </div>
              )}
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10 bg-[#111827] shadow-sm">
                  <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                    <th className="py-2 pl-2 pr-1 w-6" aria-label="Mover" />
                    <th className="py-2 px-2.5">Horario (Inicio / Fin)</th>
                    <th className="py-2 px-2">Tipo</th>
                    <th className="py-2 px-2.5">Contenido</th>
                    <th className="py-2 px-2">Días</th>
                    <th className="py-2 px-2">Pausas</th>
                    <th className="py-2 px-2.5 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {selectedTpl.slots.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-5 px-3 text-center text-slate-500">
                        <div
                          className={`py-4 rounded-lg border-2 border-dashed transition-colors ${
                            isTplTableDropOver
                              ? 'border-amber-400 bg-amber-950/20 text-amber-200'
                              : 'border-slate-700/80'
                          }`}
                        >
                          Arrastra o pulsa + en tus videos, series o playlists de arriba para armar tu parrilla.
                        </div>
                      </td>
                    </tr>
                  ) : (
                    (slotOrderIds.length > 0
                      ? slotOrderIds
                          .map((id) => selectedTpl.slots.find((s) => s.id === id))
                          .filter((s): s is TemplateSlot => Boolean(s))
                      : [...selectedTpl.slots].sort((a, b) => a.startTime.localeCompare(b.startTime))
                    )
                      .map((slot) => {
                        const isDropRow = dropTargetSlotId === slot.id;
                        const isDailySlot =
                          !slot.daysOfWeek ||
                          slot.daysOfWeek.length === 0 ||
                          slot.daysOfWeek.length >= 7;
                        return (
                          <React.Fragment key={slot.id}>
                          <tr
                            draggable
                            onDragStart={(e) => {
                              setDraggingSlotId(slot.id);
                              setDraggingTplMediaId(null);
                              e.dataTransfer.setData('application/x-canalflow-slot-id', slot.id);
                              e.dataTransfer.effectAllowed = 'move';
                            }}
                            onDragOver={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              setIsTplTableDropOver(true);
                              if (dropTargetSlotId !== slot.id) setDropTargetSlotId(slot.id);
                            }}
                            onDrop={(e) => {
                              e.preventDefault();
                              e.stopPropagation();
                              const mediaId =
                                e.dataTransfer.getData('application/x-canalflow-tpl-media') ||
                                draggingTplMediaId;
                              const slotId =
                                e.dataTransfer.getData('application/x-canalflow-slot-id') ||
                                draggingSlotId;
                              clearTplDragState();
                              if (mediaId) {
                                void insertMediaIntoTemplate(mediaId, slot.id);
                              } else if (slotId) {
                                void reorderTemplateSlot(slotId, slot.id);
                              }
                            }}
                            onDragEnd={clearTplDragState}
                            className={`${
                              !slot.refId ? 'bg-amber-950/10' : ''
                            } ${
                              isDropRow ? 'border-t-2 border-t-amber-400 bg-amber-950/15' : ''
                            } ${draggingSlotId === slot.id ? 'opacity-50' : ''}`}
                          >
                            <td className="py-2 pl-2 pr-1 text-slate-500 cursor-grab active:cursor-grabbing">
                              <GripVertical className="w-3.5 h-3.5" />
                            </td>
                            <td className="py-2 px-2.5 whitespace-nowrap">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <input
                                  type="time"
                                  aria-label="Hora de inicio"
                                  value={slot.startTime.slice(0, 5)}
                                  onFocus={() => setFocusedSlotTimeId(slot.id)}
                                  onBlur={() => {
                                    if (sortDebounceRef.current !== null) {
                                      window.clearTimeout(sortDebounceRef.current);
                                      sortDebounceRef.current = null;
                                    }
                                    setFocusedSlotTimeId(null);
                                    void handleSortSlotsByTime();
                                  }}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  onChange={(e) =>
                                    void handleUpdateSlotInline(slot.id, {
                                      startTime: e.target.value,
                                    })
                                  }
                                  className="bg-[#0B0F17] border border-slate-700 hover:border-amber-500/60 focus:border-amber-500 rounded px-1.5 py-0.5 text-[11px] font-mono text-white w-[88px]"
                                />
                                <span className="text-slate-600 text-[10px]">–</span>
                                <input
                                  type="time"
                                  aria-label="Hora de fin opcional"
                                  title="Hora de fin (opcional)"
                                  value={(slot.endTime || '').slice(0, 5)}
                                  onFocus={() => setFocusedSlotTimeId(slot.id)}
                                  onBlur={() => setFocusedSlotTimeId(null)}
                                  onChange={(e) =>
                                    void handleUpdateSlotInline(slot.id, {
                                      endTime: e.target.value,
                                    })
                                  }
                                  className="bg-[#0B0F17] border border-slate-800 hover:border-slate-600 focus:border-amber-500 rounded px-1.5 py-0.5 text-[11px] font-mono text-slate-300 w-[88px]"
                                />
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleUpdateSlotInline(slot.id, {
                                      isFixedTime: !slot.isFixedTime,
                                    })
                                  }
                                  title="Clic para cambiar entre horario fijo y secuencial"
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                                    slot.isFixedTime
                                      ? 'bg-amber-950/50 border-amber-600/60 text-amber-300'
                                      : 'bg-slate-800/70 border-slate-700 text-slate-400 hover:text-slate-200'
                                  }`}
                                >
                                  {slot.isFixedTime ? 'Fijo' : 'Sec.'}
                                </button>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-slate-400 whitespace-nowrap">
                              {slot.type === 'fixed_media'
                                ? 'Media'
                                : slot.type === 'series'
                                ? 'Serie'
                                : slot.type === 'playlist_rotate'
                                ? 'Rotativa (1/día)'
                                : 'Playlist'}
                            </td>
                            <td className="py-2.5 px-3 font-medium">
                              {!slot.refId ? (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="px-1.5 py-0.5 rounded bg-amber-950/60 border border-amber-500/50 text-amber-300 text-[10px] font-semibold whitespace-nowrap">
                                    Por asignar
                                  </span>
                                  <span className="text-amber-100/90">
                                    {resolveRefName(slot)}
                                  </span>
                                </div>
                              ) : (
                                <div className="space-y-0.5">
                                  <div className="text-white">{resolveRefName(slot)}</div>
                                  {slot.guideLabel && (
                                    <div className="text-[10px] text-slate-500 font-normal">
                                      Guía: {slot.guideLabel}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <div className="flex items-center gap-1 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => void handleSetSlotDaily(slot)}
                                  title="Marcar para salir todos los días"
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                                    isDailySlot
                                      ? 'bg-emerald-950/50 border-emerald-600/60 text-emerald-300'
                                      : 'bg-[#0B0F17] border-slate-700 text-slate-400 hover:text-emerald-300'
                                  }`}
                                >
                                  Diario
                                </button>
                                {DAY_NAMES_SHORT.map((dl, di) => {
                                  const on = isDailySlot || Boolean(slot.daysOfWeek?.includes(di));
                                  return (
                                    <button
                                      key={dl}
                                      type="button"
                                      onClick={() => void handleToggleSlotDay(slot, di)}
                                      title={`Activar/desactivar ${dl}`}
                                      className={`w-5 h-5 rounded text-[9px] font-mono border transition-colors ${
                                        on && !isDailySlot
                                          ? 'bg-amber-950/60 border-amber-500/70 text-amber-300'
                                          : on
                                          ? 'bg-slate-800/50 border-slate-700/70 text-slate-300 hover:border-amber-500/50'
                                          : 'bg-[#0B0F17] border-slate-800 text-slate-600 hover:text-slate-300'
                                      }`}
                                    >
                                      {['L', 'M', 'X', 'J', 'V', 'S', 'D'][di]}
                                    </button>
                                  );
                                })}
                              </div>
                            </td>
                            <td className="py-2 px-2 font-mono text-[11px]">
                              {slot.adBreakIntervalMin > 0 ? (
                                <div className="flex flex-col gap-1">
                                  <div className="flex items-center gap-1 flex-nowrap">
                                    <button
                                      type="button"
                                      onClick={() => void handleToggleSlotAds(slot)}
                                      title="Clic para quitar pausas comerciales"
                                      className="px-1.5 py-0.5 rounded border bg-amber-950/40 border-amber-600/50 text-amber-300 hover:bg-amber-900/50 transition-colors whitespace-nowrap"
                                    >
                                      Con pausas
                                    </button>
                                    <div
                                      className="inline-flex items-center gap-0.5 text-[10px] text-slate-400"
                                      title="Cada cuántos minutos insertar una pausa comercial"
                                    >
                                      <span>c/</span>
                                      <input
                                        type="number"
                                        min={1}
                                        max={180}
                                        list="canalflow-ad-intervals"
                                        value={slot.adBreakIntervalMin}
                                        aria-label="Minutos entre pausas comerciales"
                                        onChange={(e) => {
                                          const raw = Math.round(Number(e.target.value));
                                          if (!Number.isFinite(raw) || raw < 1) return;
                                          void handleUpdateSlotInline(slot.id, {
                                            adBreakIntervalMin: Math.min(180, raw),
                                          });
                                        }}
                                        className="w-11 bg-[#0B0F17] border border-amber-600/40 focus:border-amber-400 rounded px-1 py-0.5 text-[11px] font-mono text-amber-200 text-center"
                                      />
                                      <span>min</span>
                                    </div>
                                  </div>
                                  {adPods.length > 1 && (
                                    <select
                                      aria-label="Tanda publicitaria"
                                      value={slot.adPodId || adPods[0]?.id || ''}
                                      onChange={(e) =>
                                        void handleUpdateSlotInline(slot.id, {
                                          adPodId: e.target.value,
                                        })
                                      }
                                      className="bg-[#0B0F17] border border-slate-700 rounded px-1 py-0.5 text-[10px] text-slate-200 max-w-[140px] truncate"
                                    >
                                      {adPods.map((p) => (
                                        <option key={p.id} value={p.id}>
                                          {p.name}
                                        </option>
                                      ))}
                                    </select>
                                  )}
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void handleToggleSlotAds(slot)}
                                  title="Clic para activar pausas comerciales y elegir cada cuántos minutos"
                                  className="px-2 py-0.5 rounded border bg-emerald-950/30 border-emerald-700/50 text-emerald-300 hover:bg-emerald-900/40 transition-colors whitespace-nowrap"
                                >
                                  Sin pausas
                                </button>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => handleOpenQuickReplace(slot)}
                                title={
                                  slot.refId
                                    ? 'Cambiar desde Media, Series o Playlists'
                                    : 'Asignar video, serie o playlist desde tus módulos'
                                }
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border mr-1.5 transition-colors ${
                                  replacingSlotId === slot.id
                                    ? 'bg-sky-600/30 border-sky-500 text-sky-200'
                                    : !slot.refId
                                    ? 'bg-amber-600 hover:bg-amber-500 border-amber-500 text-white'
                                    : 'bg-slate-800/80 border-slate-700 text-sky-300 hover:bg-sky-600 hover:text-white hover:border-sky-500'
                                }`}
                              >
                                <RefreshCw className="w-3 h-3" />
                                {slot.refId ? 'Reemplazar' : 'Asignar'}
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleRemoveSlot(slot.id)}
                                aria-label="Eliminar franja"
                                title="Eliminar franja"
                                className="p-1 text-slate-500 hover:text-red-400"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                          {replacingSlotId === slot.id && (() => {
                            const q = replaceSearch.trim().toLowerCase();
                            const mediaOptions = mediaItems.filter((m) => {
                              if (
                                replaceCatFilter !== 'all' &&
                                getItemCategoryLabel(m) !== replaceCatFilter
                              ) {
                                return false;
                              }
                              if (!q) return true;
                              return (
                                m.title.toLowerCase().includes(q) ||
                                getItemCategoryLabel(m).toLowerCase().includes(q)
                              );
                            });
                            const seriesOptions = seriesList.filter(
                              (s) => !q || s.title.toLowerCase().includes(q)
                            );
                            const plOptions = playlists.filter(
                              (p) => !q || p.name.toLowerCase().includes(q)
                            );
                            return (
                              <tr className="bg-sky-950/15 border-t border-sky-700/40">
                                <td colSpan={7} className="p-3 space-y-2.5">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                      <span className="font-semibold text-sky-300">
                                        {slot.refId ? 'Cambiar' : 'Asignar'} {slot.guideLabel || slot.startTime}:
                                      </span>
                                      <div className="inline-flex rounded-md bg-[#0B0F17] border border-slate-700 p-0.5 text-[10px]">
                                        {[
                                          { id: 'media' as const, label: `Media (${mediaItems.length})` },
                                          { id: 'series' as const, label: `Series (${seriesList.length})` },
                                          { id: 'playlists' as const, label: `Playlists (${playlists.length})` },
                                        ].map((t) => (
                                          <button
                                            key={t.id}
                                            type="button"
                                            onClick={() => setReplaceTab(t.id)}
                                            className={`px-2 py-0.5 rounded font-medium transition-colors ${
                                              replaceTab === t.id
                                                ? 'bg-sky-600 text-white'
                                                : 'text-slate-400 hover:text-white'
                                            }`}
                                          >
                                            {t.label}
                                          </button>
                                        ))}
                                      </div>
                                      <input
                                        type="text"
                                        autoFocus
                                        value={replaceSearch}
                                        onChange={(e) => setReplaceSearch(e.target.value)}
                                        placeholder="Buscar..."
                                        className="bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1 text-[11px] text-white w-40"
                                      />
                                      {replaceTab === 'media' && (
                                        <select
                                          value={replaceCatFilter}
                                          onChange={(e) => setReplaceCatFilter(e.target.value)}
                                          className="bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200"
                                        >
                                          <option value="all">Todas las carpetas</option>
                                          {mediaCategories.map((c) => (
                                            <option key={c} value={c}>
                                              {c}
                                            </option>
                                          ))}
                                        </select>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => setReplacingSlotId(null)}
                                      className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-white"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                      Cancelar
                                    </button>
                                  </div>

                                  <div className="flex gap-2 overflow-x-auto pb-1">
                                    {replaceTab === 'media' &&
                                      (mediaOptions.length === 0 ? (
                                        <div className="text-[11px] text-slate-400 py-2">
                                          No hay videos en Catálogo Media para este filtro.
                                        </div>
                                      ) : (
                                        mediaOptions.slice(0, 60).map((m) => (
                                          <button
                                            key={m.id}
                                            type="button"
                                            onClick={() =>
                                              void handleQuickReplaceSlot(
                                                slot,
                                                'fixed_media',
                                                m.id,
                                                m.title
                                              )
                                            }
                                            className={`shrink-0 max-w-[220px] text-left px-2.5 py-2 rounded-lg border transition-colors ${
                                              slot.type === 'fixed_media' && m.id === slot.refId
                                                ? 'bg-sky-900/40 border-sky-500 text-sky-200'
                                                : 'bg-[#0B0F17] border-slate-700 hover:border-amber-500 text-white'
                                            }`}
                                          >
                                            <div className="text-[11px] font-medium truncate">
                                              {m.title}
                                            </div>
                                            <div className="text-[10px] font-mono text-slate-400 truncate">
                                              {formatDurationCompact(m.durationSec)} ·{' '}
                                              {getItemCategoryLabel(m)}
                                            </div>
                                          </button>
                                        ))
                                      ))}
                                    {replaceTab === 'series' &&
                                      (seriesOptions.length === 0 ? (
                                        <div className="text-[11px] text-slate-400 py-2">
                                          Aún no tienes series creadas en el módulo de Series.
                                        </div>
                                      ) : (
                                        seriesOptions.map((s) => (
                                          <button
                                            key={s.id}
                                            type="button"
                                            onClick={() =>
                                              void handleQuickReplaceSlot(
                                                slot,
                                                'series',
                                                s.id,
                                                s.title
                                              )
                                            }
                                            className={`shrink-0 max-w-[220px] text-left px-2.5 py-2 rounded-lg border transition-colors ${
                                              slot.type === 'series' && s.id === slot.refId
                                                ? 'bg-sky-900/40 border-sky-500 text-sky-200'
                                                : 'bg-[#0B0F17] border-slate-700 hover:border-amber-500 text-white'
                                            }`}
                                          >
                                            <div className="text-[11px] font-medium truncate">
                                              {s.title}
                                            </div>
                                            <div className="text-[10px] font-mono text-slate-400">
                                              {s.episodes.length} episodios
                                            </div>
                                          </button>
                                        ))
                                      ))}
                                    {replaceTab === 'playlists' &&
                                      (plOptions.length === 0 ? (
                                        <div className="text-[11px] text-slate-400 py-2">
                                          Aún no tienes playlists creadas en el módulo de Playlists.
                                        </div>
                                      ) : (
                                        plOptions.map((p) => (
                                          <div
                                            key={p.id}
                                            className={`shrink-0 max-w-[250px] px-2.5 py-2 rounded-lg border space-y-1.5 ${
                                              (slot.type === 'playlist' ||
                                                slot.type === 'playlist_rotate') &&
                                              p.id === slot.refId
                                                ? 'bg-sky-900/40 border-sky-500 text-sky-200'
                                                : 'bg-[#0B0F17] border-slate-700 text-white'
                                            }`}
                                          >
                                            <div>
                                              <div className="text-[11px] font-medium truncate">
                                                {p.name}
                                              </div>
                                              <div className="text-[10px] font-mono text-slate-400">
                                                {p.mediaIds.length} videos
                                              </div>
                                            </div>
                                            <div className="flex items-center gap-1.5">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  void handleQuickReplaceSlot(
                                                    slot,
                                                    'playlist_rotate',
                                                    p.id,
                                                    `${p.name} (1/día)`
                                                  )
                                                }
                                                className="px-2 py-0.5 rounded bg-amber-600/25 hover:bg-amber-600 border border-amber-500/50 text-amber-200 hover:text-white text-[10px] font-medium transition-colors"
                                              >
                                                Rotativa 1/día
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  void handleQuickReplaceSlot(
                                                    slot,
                                                    'playlist',
                                                    p.id,
                                                    p.name
                                                  )
                                                }
                                                className="px-2 py-0.5 rounded bg-slate-800 hover:bg-sky-600 border border-slate-600 text-slate-200 hover:text-white text-[10px] font-medium transition-colors"
                                              >
                                                Bloque
                                              </button>
                                            </div>
                                          </div>
                                        ))
                                      ))}
                                  </div>
                                </td>
                              </tr>
                            );
                          })()}
                        </React.Fragment>
                        );
                      })
                  )}
                  {selectedTpl.slots.length > 0 && (draggingTplMediaId || draggingSlotId) && (
                    <tr
                      onDragOver={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        setDropTargetSlotId(null);
                        setIsTplTableDropOver(true);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        const mediaId =
                          e.dataTransfer.getData('application/x-canalflow-tpl-media') ||
                          draggingTplMediaId;
                        clearTplDragState();
                        if (mediaId) void insertMediaIntoTemplate(mediaId, null);
                      }}
                    >
                      <td
                        colSpan={6}
                        className="py-2.5 px-3 text-center text-[11px] text-amber-300 border-t border-dashed border-amber-500/60 bg-amber-950/15"
                      >
                        Soltar aquí para agregar al final (desde {getNextTplEndHHMM(selectedTpl.slots)})
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              <datalist id="canalflow-ad-intervals">
                <option value="5" />
                <option value="10" />
                <option value="15" />
                <option value="20" />
                <option value="25" />
                <option value="30" />
                <option value="45" />
                <option value="60" />
                <option value="90" />
              </datalist>
            </div>

            {/* Separate Advertising Windows Panel */}
            <div className="bg-[#0B0F17] border border-amber-500/30 rounded-xl p-4 space-y-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h4 className="font-display text-sm font-semibold text-white">
                    Publicidad Automática por Tramos Horarios (Aparte)
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Define cuántas publicidades insertar automáticamente en cada rango horario. En videos cortos (≤ 15 min) o franjas sin pausas se colocan entre videos sin cortarlos.
                  </p>
                </div>
                {editingWinId && (
                  <button
                    type="button"
                    onClick={resetWinForm}
                    className="text-[11px] text-slate-400 hover:text-white inline-flex items-center gap-1"
                  >
                    <X className="w-3 h-3" />
                    Cancelar edición
                  </button>
                )}
              </div>

              {adPods.length === 0 && (
                <div className="bg-amber-950/30 border border-amber-700/50 rounded-lg px-3 py-2 text-[11px] text-amber-200">
                  Aún no hay tandas publicitarias creadas. Crea una en la sección <strong>Publicidad</strong> para habilitar esta sección.
                </div>
              )}

              <form
                onSubmit={(e) => void handleSubmitAdWindow(e)}
                className="grid grid-cols-2 sm:grid-cols-12 gap-2.5 items-end"
              >
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[11px] text-slate-400 block">Desde</label>
                  <input
                    type="time"
                    value={winStart}
                    onChange={(e) => setWinStart(e.target.value)}
                    className="w-full bg-[#111827] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono text-white"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[11px] text-slate-400 block">Hasta</label>
                  <input
                    type="time"
                    value={winEnd}
                    onChange={(e) => setWinEnd(e.target.value)}
                    className="w-full bg-[#111827] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono text-white"
                  />
                </div>
                <div className="sm:col-span-1 space-y-1">
                  <label className="text-[11px] text-slate-400 block">Cortes</label>
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={winCount}
                    onChange={(e) => setWinCount(Number(e.target.value) || 1)}
                    className="w-full bg-[#111827] border border-slate-700 rounded px-1.5 py-1.5 text-xs font-mono text-white text-center"
                  />
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[11px] text-slate-400 block">Tanda / Spots</label>
                  <select
                    value={winAdPodId}
                    onChange={(e) => setWinAdPodId(e.target.value)}
                    className="w-full bg-[#111827] border border-slate-700 rounded px-2 py-1.5 text-xs text-white"
                  >
                    <option value="">Seleccionar...</option>
                    {adPods.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[11px] text-slate-400 block">Formato</label>
                  <select
                    value={winMode}
                    onChange={(e) => setWinMode(e.target.value as AdWindowPlacementMode)}
                    className="w-full bg-[#111827] border border-slate-700 rounded px-2 py-1.5 text-xs text-white"
                  >
                    <option value="single_spot_rotate">1 spot rotativo</option>
                    <option value="full_pod">Varios spots / Tanda</option>
                  </select>
                </div>
                <div className="sm:col-span-1 space-y-1">
                  <label
                    className="text-[11px] text-slate-400 block truncate"
                    title="Cantidad de spots por corte (0 = todos)"
                  >
                    Spots
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    disabled={winMode === 'single_spot_rotate'}
                    value={winMode === 'single_spot_rotate' ? 1 : winSpotsPerBreak}
                    onChange={(e) =>
                      setWinSpotsPerBreak(Math.max(0, Number(e.target.value) || 0))
                    }
                    title="0 = toda la tanda"
                    className="w-full bg-[#111827] border border-slate-700 disabled:opacity-50 rounded px-1.5 py-1.5 text-xs font-mono text-white text-center"
                  />
                </div>
                <div className="col-span-2 sm:col-span-2">
                  <button
                    type="submit"
                    disabled={adPods.length === 0}
                    className="w-full px-3 py-1.5 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold rounded whitespace-nowrap"
                  >
                    {editingWinId ? 'Guardar tramo' : '+ Tramo'}
                  </button>
                </div>
              </form>

              {winError && (
                <div className="text-[11px] text-amber-200 bg-amber-950/35 border border-amber-700/60 rounded px-3 py-1.5">
                  {winError}
                </div>
              )}

              {(selectedTpl.adWindows || []).length === 0 ? (
                <p className="text-xs text-slate-500 py-1">
                  Sin tramos horarios de publicidad configurados en esta plantilla.
                </p>
              ) : (
                <div className="divide-y divide-slate-800/70 border border-slate-800 rounded-lg bg-[#111827]">
                  {(selectedTpl.adWindows || [])
                    .slice()
                    .sort((a, b) => a.startTime.localeCompare(b.startTime))
                    .map((w) => {
                      const podName =
                        adPods.find((p) => p.id === w.adPodId)?.name || 'Tanda eliminada';
                      return (
                        <div
                          key={w.id}
                          className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs ${
                            editingWinId === w.id ? 'bg-amber-950/15' : ''
                          }`}
                        >
                          <div className="flex flex-wrap items-center gap-3">
                            <span className="font-mono font-semibold text-amber-300">
                              {w.startTime} – {w.endTime}
                            </span>
                            <span className="text-white font-medium">
                              {w.count} {w.count === 1 ? 'corte' : 'cortes'}
                            </span>
                            <span className="text-slate-400">
                              {w.mode === 'single_spot_rotate'
                                ? '1 spot rotativo por corte'
                                : w.spotsPerBreak && w.spotsPerBreak > 0
                                  ? `${w.spotsPerBreak} spots rotativos por corte`
                                  : 'Tanda completa'}
                            </span>
                            <span className="text-slate-400">· {podName}</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleStartEditAdWindow(w)}
                              aria-label="Editar tramo publicitario"
                              title="Editar tramo"
                              className="p-1 text-slate-500 hover:text-amber-300"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRemoveAdWindow(w.id)}
                              aria-label="Eliminar tramo publicitario"
                              title="Eliminar tramo"
                              className="p-1 text-slate-500 hover:text-red-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 24/7 TV Clock Wheel & Dayparts Reference */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="font-display text-sm font-semibold text-white">
            Estructura Estándar de Emisión 24/7 (Reloj de la Hora y Franjas TV)
          </h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            Referencia de programación continua usada por canales de televisión para mantener ritmo, pausas equilibradas y continuidad.
          </p>
        </div>

        <div className="space-y-2">
          <div className="text-[11px] font-medium text-slate-300">Reloj de la Hora (60 min)</div>
          <div className="grid grid-cols-3 sm:grid-cols-9 gap-1.5">
            {STANDARD_CLOCK_WHEEL.map((slot) => {
              const colorClass =
                slot.kind === 'ident'
                  ? 'border-sky-500/40 bg-sky-950/30 text-sky-300'
                  : slot.kind === 'ads'
                    ? 'border-amber-500/40 bg-amber-950/30 text-amber-300'
                    : slot.kind === 'promo'
                      ? 'border-violet-500/40 bg-violet-950/30 text-violet-300'
                      : 'border-emerald-500/30 bg-emerald-950/20 text-emerald-300';
              return (
                <div
                  key={`${slot.minuteStart}-${slot.minuteEnd}`}
                  className={`border rounded-lg p-2 text-[10px] space-y-0.5 ${colorClass}`}
                >
                  <div className="font-mono font-semibold">
                    :{String(slot.minuteStart).padStart(2, '0')}–:{String(slot.minuteEnd).padStart(2, '0')}
                  </div>
                  <div className="text-slate-200 leading-tight">{slot.label}</div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {TV_DAYPARTS.map((dp) => (
            <div
              key={dp.id}
              className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2 text-[11px]"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">{dp.label}</span>
                <span className="font-mono text-amber-300">
                  {String(Math.floor(dp.startSec / 3600)).padStart(2, '0')}:00–
                  {String(Math.floor(dp.endSec / 3600)).padStart(2, '0')}:00
                </span>
              </div>
              <div className="text-[10px] text-slate-400 mt-0.5">{dp.roleHint}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
