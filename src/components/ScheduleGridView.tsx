import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CalendarDays,
  ChevronDown,
  ChevronUp,
  Clock,
  Download,
  GripVertical,
  Lock,
  Plus,
  Radio,
  Repeat,
  Search,
  Sparkles,
  Trash2,
  Tv,
  Zap,
} from 'lucide-react';
import {
  AdPod,
  MediaItem,
  Playlist,
  ScheduleBlock,
  ScheduleDay,
  Series,
} from '../types/broadcast';
import { sortSeriesEpisodes } from '../utils/seriesOrder';
import {
  addDaysToDateKey,
  computeBlockEndTimeWithAds,
  computeBlockTotalDurationWithAds,
  DAY_NAMES_SHORT,
  formatDateSpanish,
  formatDurationCompact,
  generateId,
  getDateKey,
  listDateKeysInRange,
  normalizeHHMMSS,
  secondsToTimecode,
  timecodeToSeconds,
} from '../utils/timecode';
import { getItemCategoryLabel } from '../utils/mediaCategories';
import { getLiturgicalDayInfo, LiturgicalColorId } from '../utils/liturgicalCalendar';
import { exportScheduleToM3U, exportScheduleToVmixCsv } from '../utils/vmixApi';
import {
  auditScheduleDay247,
  fillScheduleGapsWithPool,
  injectTopOfHourIdents,
} from '../utils/broadcastAudit';
import { DEFAULT_TRAFFIC_CONFIG, TrafficConfig } from '../utils/trafficConfig';

const LITURGICAL_DOT_CLASS: Record<LiturgicalColorId, string> = {
  morado: 'bg-violet-500',
  blanco: 'bg-amber-400',
  verde: 'bg-emerald-500',
  rojo: 'bg-red-500',
  rosa: 'bg-pink-400',
};

interface ScheduleGridViewProps {
  scheduleDays: ScheduleDay[];
  mediaItems: MediaItem[];
  mediaCategories: string[];
  seriesList: Series[];
  playlists: Playlist[];
  adPods: AdPod[];
  ownerId: string;
  initialDateKey?: string;
  activePlayoutDateKey?: string;
  isPlayoutRunning?: boolean;
  readOnly?: boolean;
  trafficConfig?: TrafficConfig;
  onAdvanceSeriesEpisode?: (seriesId: string, nextIdx: number) => void;
  onSaveDay: (day: ScheduleDay) => Promise<void>;
  onClearScheduleRange: (
    startDateKey: string,
    endDateKey: string,
    stopActivePlayout: boolean
  ) => Promise<string[]>;
  onSendBlockOnAir: (block: ScheduleBlock) => void;
  onOpenInstantDay?: () => void;
  onOpenCalendarPlanner?: (dateKey: string) => void;
}

export const ScheduleGridView: React.FC<ScheduleGridViewProps> = ({
  scheduleDays,
  mediaItems,
  mediaCategories,
  seriesList,
  playlists,
  adPods,
  ownerId,
  initialDateKey,
  activePlayoutDateKey,
  isPlayoutRunning,
  readOnly = false,
  trafficConfig = DEFAULT_TRAFFIC_CONFIG,
  onAdvanceSeriesEpisode,
  onSaveDay,
  onClearScheduleRange,
  onSendBlockOnAir,
  onOpenInstantDay,
  onOpenCalendarPlanner,
}) => {
  const todayKey = getDateKey(new Date());
  const [selectedDateKey, setSelectedDateKey] = useState<string>(
    initialDateKey || scheduleDays[0]?.dateKey || todayKey
  );

  // Clear schedule confirmation panel state
  const [clearPanelOpen, setClearPanelOpen] = useState(false);
  const [clearMode, setClearMode] = useState<'single' | 'range'>('single');
  const [clearStartDate, setClearStartDate] = useState<string>(selectedDateKey);
  const [clearEndDate, setClearEndDate] = useState<string>(addDaysToDateKey(selectedDateKey, 6));
  const [clearStopLive, setClearStopLive] = useState(true);
  const [clearBusy, setClearBusy] = useState(false);
  const [clearNotice, setClearNotice] = useState<string | null>(null);

  useEffect(() => {
    if (initialDateKey) {
      setSelectedDateKey(initialDateKey);
    }
  }, [initialDateKey]);

  const [newStartTime, setNewStartTime] = useState('12:00:00');
  const [newSourceKind, setNewSourceKind] = useState<'media' | 'series' | 'playlist' | 'live'>('media');
  const [newMediaCatFilter, setNewMediaCatFilter] = useState<string>('all');
  const [newRefId, setNewRefId] = useState(mediaItems[0]?.id || '');
  const [newIsFixed, setNewIsFixed] = useState(true);
  const [newAdPodId, setNewAdPodId] = useState(adPods[0]?.id || '');
  const [newAdOffsetMin, setNewAdOffsetMin] = useState(15);
  const [newLiveTitle, setNewLiveTitle] = useState('Santa Misa EN VIVO');
  const [newLiveInputRef, setNewLiveInputRef] = useState('1');
  const [newLiveDurationMin, setNewLiveDurationMin] = useState(60);
  const [newLiveReturnMode, setNewLiveReturnMode] = useState<'scheduled' | 'manual'>('scheduled');

  const liturgical = useMemo(() => getLiturgicalDayInfo(selectedDateKey), [selectedDateKey]);

  // Drag-and-drop catalog & row reorder state
  const [catalogOpen, setCatalogOpen] = useState(true);
  const [catalogTab, setCatalogTab] = useState<'media' | 'series'>('series');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogCatFilter, setCatalogCatFilter] = useState<string>('all');
  const [draggingMediaId, setDraggingMediaId] = useState<string | null>(null);
  const [draggingSeriesId, setDraggingSeriesId] = useState<string | null>(null);
  const [draggingBlockId, setDraggingBlockId] = useState<string | null>(null);
  const [dropTargetBlockId, setDropTargetBlockId] = useState<string | null>(null);
  const [isTableDropOver, setIsTableDropOver] = useState(false);

  // 24/7 Audit & Series Daily Propagation state
  const [auditOpen, setAuditOpen] = useState(false);
  const [auditNotice, setAuditNotice] = useState<string | null>(null);
  const [propSeriesId, setPropSeriesId] = useState<string | null>(null);
  const [propStartDate, setPropStartDate] = useState<string>(selectedDateKey);
  const [propStartTime, setPropStartTime] = useState<string>('18:00:00');
  const [propDaysCount, setPropDaysCount] = useState<7 | 14 | 30>(7);
  const [propFixedTime, setPropFixedTime] = useState<boolean>(true);
  const [propAdPodId, setPropAdPodId] = useState<string>(adPods[0]?.id || '');
  const [propRespectAirDays, setPropRespectAirDays] = useState<boolean>(true);
  const [propBusy, setPropBusy] = useState(false);

  const mediaMap = useMemo(() => new Map(mediaItems.map((m) => [m.id, m])), [mediaItems]);
  const adPodMap = useMemo(() => new Map(adPods.map((p) => [p.id, p])), [adPods]);

  const filteredLooseMedia = useMemo(() => {
    if (newMediaCatFilter === 'all') return mediaItems;
    return mediaItems.filter((m) => getItemCategoryLabel(m) === newMediaCatFilter);
  }, [mediaItems, newMediaCatFilter]);

  useEffect(() => {
    if (newSourceKind === 'media' && !filteredLooseMedia.some((m) => m.id === newRefId)) {
      setNewRefId(filteredLooseMedia[0]?.id || '');
    } else if (newSourceKind === 'series' && !seriesList.some((s) => s.id === newRefId)) {
      setNewRefId(seriesList[0]?.id || '');
    } else if (newSourceKind === 'playlist' && !playlists.some((p) => p.id === newRefId)) {
      setNewRefId(playlists[0]?.id || '');
    }
  }, [filteredLooseMedia, newRefId, newSourceKind, playlists, seriesList]);

  useEffect(() => {
    if (newAdPodId && !adPods.some((p) => p.id === newAdPodId)) {
      setNewAdPodId(adPods[0]?.id || '');
    }
    if (propAdPodId && !adPods.some((p) => p.id === propAdPodId)) {
      setPropAdPodId(adPods[0]?.id || '');
    }
  }, [adPods, newAdPodId, propAdPodId]);

  const filteredCatalogMedia = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return mediaItems.filter((m) => {
      if (catalogCatFilter !== 'all' && getItemCategoryLabel(m) !== catalogCatFilter) {
        return false;
      }
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        getItemCategoryLabel(m).toLowerCase().includes(q)
      );
    });
  }, [catalogCatFilter, catalogSearch, mediaItems]);

  const filteredCatalogSeries = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return seriesList.filter((s) => {
      if (!q) return true;
      return s.title.toLowerCase().includes(q) || (s.synopsis || '').toLowerCase().includes(q);
    });
  }, [catalogSearch, seriesList]);

  const currentDay: ScheduleDay = useMemo(() => {
    const found = scheduleDays.find((d) => d.dateKey === selectedDateKey);
    if (found) return found;
    return {
      id: selectedDateKey,
      ownerId,
      dateKey: selectedDateKey,
      blocks: [],
      totalDurationSec: 0,
    };
  }, [ownerId, scheduleDays, selectedDateKey]);

  const audit247 = useMemo(
    () => auditScheduleDay247(currentDay, adPods, mediaItems, trafficConfig),
    [adPods, currentDay, mediaItems, trafficConfig]
  );

  const currentDayTotalWithAds = useMemo(() => {
    return currentDay.blocks.reduce(
      (acc, blk) => acc + computeBlockTotalDurationWithAds(blk, adPodMap, mediaMap),
      0
    );
  }, [adPodMap, currentDay.blocks, mediaMap]);

  const lastBlockEndWithAds = useMemo(() => {
    if (currentDay.blocks.length === 0) return null;
    const last = currentDay.blocks[currentDay.blocks.length - 1];
    return computeBlockEndTimeWithAds(last, adPodMap, mediaMap);
  }, [adPodMap, currentDay.blocks, mediaMap]);

  const clearPreviewStats = useMemo(() => {
    const start = clearMode === 'single' ? selectedDateKey : clearStartDate;
    const end = clearMode === 'single' ? selectedDateKey : clearEndDate;
    const keys = listDateKeysInRange(start, end, 90);
    const keySet = new Set(keys);
    const matchingDays = scheduleDays.filter((d) => keySet.has(d.dateKey));
    const blockCount = matchingDays.reduce((acc, d) => acc + d.blocks.length, 0);
    const hitsActiveLiveDay = Boolean(activePlayoutDateKey && keySet.has(activePlayoutDateKey));
    return { keys, daysWithBlocks: matchingDays.length, blockCount, hitsActiveLiveDay };
  }, [activePlayoutDateKey, clearEndDate, clearMode, clearStartDate, scheduleDays, selectedDateKey]);

  const openClearPanel = () => {
    setClearMode('single');
    setClearStartDate(selectedDateKey);
    setClearEndDate(addDaysToDateKey(selectedDateKey, 6));
    setClearStopLive(true);
    setClearNotice(null);
    setClearPanelOpen((v) => !v);
  };

  const handleConfirmClear = async () => {
    setClearBusy(true);
    try {
      const start = clearMode === 'single' ? selectedDateKey : clearStartDate;
      const end = clearMode === 'single' ? selectedDateKey : clearEndDate;
      const removedKeys = await onClearScheduleRange(start, end, clearStopLive);
      setClearPanelOpen(false);
      setClearNotice(
        removedKeys.length === 1
          ? `Parrilla del ${removedKeys[0]} eliminada.`
          : `Se limpiaron ${removedKeys.length} días consecutivos (${clearPreviewStats.blockCount} bloques).`
      );
    } finally {
      setClearBusy(false);
    }
  };

  const handleSourceKindChange = (kind: 'media' | 'series' | 'playlist' | 'live') => {
    setNewSourceKind(kind);
    if (kind === 'media') setNewRefId(filteredLooseMedia[0]?.id || '');
    if (kind === 'series') setNewRefId(seriesList[0]?.id || '');
    if (kind === 'playlist') setNewRefId(playlists[0]?.id || '');
  };

  const handleLooseCatFilterChange = (cat: string) => {
    setNewMediaCatFilter(cat);
    const list =
      cat === 'all' ? mediaItems : mediaItems.filter((m) => getItemCategoryLabel(m) === cat);
    setNewRefId(list[0]?.id || '');
  };

  const handleAddBlock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly) return;
    const startNorm = normalizeHHMMSS(newStartTime);
    const adBreaks =
      newAdPodId && newAdOffsetMin > 0
        ? [
            {
              id: generateId('cue'),
              offsetSec: newAdOffsetMin * 60,
              adPodId: newAdPodId,
              triggered: false,
            },
          ]
        : [];

    let newBlocks: ScheduleBlock[] = [];

    if (newSourceKind === 'media') {
      const media = mediaItems.find((m) => m.id === newRefId);
      if (!media) return;
      newBlocks.push({
        id: generateId('blk'),
        startTime: startNorm,
        durationSec: media.durationSec,
        title: media.title,
        subtitle: newIsFixed ? 'Emisión en horario fijo' : 'Programa agregado',
        category: media.category,
        sourceType: 'media',
        isFixedTime: newIsFixed,
        filePath: media.filePath,
        vmixInputName: media.vmixInputName,
        mediaId: media.id,
        allowAdInterrupt: media.allowAdInterrupt,
        adBreaks: media.allowAdInterrupt ? adBreaks : [],
      });
    } else if (newSourceKind === 'series') {
      const ser = seriesList.find((s) => s.id === newRefId);
      if (!ser || ser.episodes.length === 0) return;
      const orderedEps = sortSeriesEpisodes(ser.episodes);
      const epIdx = ser.nextEpisodeIndex % orderedEps.length;
      const ep = orderedEps[epIdx];
      newBlocks.push({
        id: generateId('blk'),
        startTime: startNorm,
        durationSec: ep.durationSec,
        title: ser.title,
        subtitle: `T${ep.season}·E${String(ep.episodeNumber).padStart(2, '0')} — ${ep.title}`,
        category: 'program',
        sourceType: 'series_episode',
        isFixedTime: newIsFixed,
        filePath: ep.filePath,
        vmixInputName: ep.vmixInputName,
        seriesId: ser.id,
        episodeIndex: epIdx,
        allowAdInterrupt: true,
        adBreaks,
      });
      if (onAdvanceSeriesEpisode) {
        onAdvanceSeriesEpisode(ser.id, (epIdx + 1) % orderedEps.length);
      }
    } else if (newSourceKind === 'playlist') {
      const pl = playlists.find((p) => p.id === newRefId);
      if (!pl || pl.mediaIds.length === 0) return;
      let cursor = timecodeToSeconds(startNorm);
      pl.mediaIds.forEach((mId, idx) => {
        const m = mediaItems.find((item) => item.id === mId);
        if (!m) return;
        newBlocks.push({
          id: generateId('blk'),
          startTime: secondsToTimecode(cursor),
          durationSec: m.durationSec,
          title: m.title,
          subtitle: `Playlist: ${pl.name}`,
          category: m.category,
          sourceType: 'playlist_item',
          isFixedTime: idx === 0 ? newIsFixed : false,
          filePath: m.filePath,
          vmixInputName: m.vmixInputName,
          mediaId: m.id,
          playlistId: pl.id,
          allowAdInterrupt: m.allowAdInterrupt,
          adBreaks: [],
        });
        cursor += m.durationSec;
      });
    } else if (newSourceKind === 'live') {
      const cleanRef = newLiveInputRef.trim() || '1';
      const cleanTitle = newLiveTitle.trim() || 'Transmisión EN VIVO';
      const durationSec = Math.max(60, Math.round((Number(newLiveDurationMin) || 60) * 60));
      newBlocks.push({
        id: generateId('blk'),
        startTime: startNorm,
        durationSec,
        title: cleanTitle,
        subtitle:
          newLiveReturnMode === 'manual'
            ? `Entrada vMix ${cleanRef} · Retorno manual`
            : `Entrada vMix ${cleanRef} · Retorno automático`,
        category: 'program',
        sourceType: 'live',
        isFixedTime: newIsFixed,
        filePath: '',
        vmixInputName: cleanRef,
        liveInputRef: cleanRef,
        liveReturnMode: newLiveReturnMode,
        allowAdInterrupt: false,
        adBreaks: [],
      });
    }

    const updatedBlocks = [...currentDay.blocks, ...newBlocks].sort(
      (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
    );
    await onSaveDay({
      ...currentDay,
      blocks: updatedBlocks,
      totalDurationSec: updatedBlocks.reduce((acc, b) => acc + b.durationSec, 0),
    });
  };

  const handleToggleFixed = async (blockId: string) => {
    if (readOnly) return;
    const updated = currentDay.blocks.map((b) =>
      b.id === blockId ? { ...b, isFixedTime: !b.isFixedTime } : b
    );
    await onSaveDay({ ...currentDay, blocks: updated });
  };

  const handleDeleteBlock = async (blockId: string) => {
    if (readOnly) return;
    const updated = currentDay.blocks.filter((b) => b.id !== blockId);
    await onSaveDay({
      ...currentDay,
      blocks: updated,
      totalDurationSec: updated.reduce((acc, b) => acc + b.durationSec, 0),
    });
  };

  const recalculateSequentialBlocks = (blocks: ScheduleBlock[]): ScheduleBlock[] => {
    let cursorSec =
      blocks.length > 0 ? timecodeToSeconds(blocks[0].startTime) : timecodeToSeconds('05:45:00');
    return blocks.map((blk, idx) => {
      if (idx > 0 && blk.isFixedTime) {
        cursorSec = timecodeToSeconds(blk.startTime);
      }
      const nextStart =
        idx === 0 || blk.isFixedTime ? normalizeHHMMSS(blk.startTime) : secondsToTimecode(cursorSec);
      const nextBlk: ScheduleBlock = { ...blk, startTime: nextStart };
      const totalDur = computeBlockTotalDurationWithAds(nextBlk, adPodMap, mediaMap);
      cursorSec = timecodeToSeconds(nextStart) + totalDur;
      return nextBlk;
    });
  };

  const insertMediaIntoSchedule = async (mediaId: string, beforeBlockId?: string | null) => {
    if (readOnly) return;
    const media = mediaItems.find((m) => m.id === mediaId);
    if (!media) return;

    const baseBlocks = [...currentDay.blocks];
    let startTimeStr = lastBlockEndWithAds || normalizeHHMMSS(newStartTime || '05:45:00');
    if (beforeBlockId) {
      const targetIdx = baseBlocks.findIndex((b) => b.id === beforeBlockId);
      if (targetIdx === 0) {
        startTimeStr = baseBlocks[0].startTime;
      } else if (targetIdx > 0) {
        startTimeStr = computeBlockEndTimeWithAds(baseBlocks[targetIdx - 1], adPodMap, mediaMap);
      }
    }

    const newBlk: ScheduleBlock = {
      id: generateId('blk'),
      startTime: startTimeStr,
      durationSec: media.durationSec,
      title: media.title,
      subtitle: 'Agregado desde catálogo',
      category: media.category,
      sourceType: 'media',
      isFixedTime: false,
      filePath: media.filePath,
      vmixInputName: media.vmixInputName,
      mediaId: media.id,
      allowAdInterrupt: media.allowAdInterrupt,
      adBreaks: [],
    };

    if (beforeBlockId) {
      const targetIdx = baseBlocks.findIndex((b) => b.id === beforeBlockId);
      if (targetIdx >= 0) {
        baseBlocks.splice(targetIdx, 0, newBlk);
      } else {
        baseBlocks.push(newBlk);
      }
    } else {
      baseBlocks.push(newBlk);
    }

    const updatedBlocks = beforeBlockId
      ? recalculateSequentialBlocks(baseBlocks)
      : baseBlocks;

    await onSaveDay({
      ...currentDay,
      blocks: updatedBlocks,
      totalDurationSec: updatedBlocks.reduce((acc, b) => acc + b.durationSec, 0),
    });
  };

  const insertSeriesIntoSchedule = async (seriesId: string, beforeBlockId?: string | null) => {
    if (readOnly) return;
    const ser = seriesList.find((s) => s.id === seriesId);
    if (!ser || ser.episodes.length === 0) return;

    const baseBlocks = [...currentDay.blocks];
    let startTimeStr = lastBlockEndWithAds || normalizeHHMMSS(newStartTime || '18:00:00');
    if (beforeBlockId) {
      const targetIdx = baseBlocks.findIndex((b) => b.id === beforeBlockId);
      if (targetIdx === 0) {
        startTimeStr = baseBlocks[0].startTime;
      } else if (targetIdx > 0) {
        startTimeStr = computeBlockEndTimeWithAds(baseBlocks[targetIdx - 1], adPodMap, mediaMap);
      }
    }

    const orderedEps = sortSeriesEpisodes(ser.episodes);
    const epIdx = ser.nextEpisodeIndex % orderedEps.length;
    const ep = orderedEps[epIdx];
    const newBlk: ScheduleBlock = {
      id: generateId('blk'),
      startTime: startTimeStr,
      durationSec: ep.durationSec,
      title: ser.title,
      subtitle: `T${ep.season}·E${String(ep.episodeNumber).padStart(2, '0')} — ${ep.title}`,
      category: 'program',
      sourceType: 'series_episode',
      isFixedTime: !beforeBlockId,
      filePath: ep.filePath,
      vmixInputName: ep.vmixInputName,
      seriesId: ser.id,
      episodeIndex: epIdx,
      allowAdInterrupt: true,
      adBreaks: [],
    };

    if (beforeBlockId) {
      const targetIdx = baseBlocks.findIndex((b) => b.id === beforeBlockId);
      if (targetIdx >= 0) {
        baseBlocks.splice(targetIdx, 0, newBlk);
      } else {
        baseBlocks.push(newBlk);
      }
    } else {
      baseBlocks.push(newBlk);
    }

    const updatedBlocks = beforeBlockId
      ? recalculateSequentialBlocks(baseBlocks)
      : [...baseBlocks].sort(
          (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
        );

    await onSaveDay({
      ...currentDay,
      blocks: updatedBlocks,
      totalDurationSec: updatedBlocks.reduce((acc, b) => acc + b.durationSec, 0),
    });
    if (onAdvanceSeriesEpisode) {
      onAdvanceSeriesEpisode(ser.id, (epIdx + 1) % orderedEps.length);
    }
    setAuditNotice(
      `Serie "${ser.title}" (T${ep.season}·E${String(ep.episodeNumber).padStart(2, '0')}) agregada a las ${startTimeStr}.`
    );
  };

  const openSeriesPropagation = (seriesId: string, preferredStartTime?: string) => {
    const ser = seriesList.find((s) => s.id === seriesId);
    if (!ser) return;
    setPropSeriesId(seriesId);
    setPropStartDate(selectedDateKey);
    setPropStartTime(normalizeHHMMSS(preferredStartTime || newStartTime || '18:00:00'));
    setPropFixedTime(true);
    setPropRespectAirDays(true);
    setPropAdPodId(adPods[0]?.id || '');
  };

  const handleConfirmPropagateSeries = async (e: React.FormEvent) => {
    e.preventDefault();
    if (readOnly || !propSeriesId) return;
    const ser = seriesList.find((s) => s.id === propSeriesId);
    if (!ser || ser.episodes.length === 0) return;

    setPropBusy(true);
    try {
      const startNorm = normalizeHHMMSS(propStartTime);
      const orderedEps = sortSeriesEpisodes(ser.episodes);
      let cursorIdx = ser.nextEpisodeIndex % orderedEps.length;
      let scheduledCount = 0;

      for (let d = 0; d < propDaysCount; d++) {
        const dk = addDaysToDateKey(propStartDate, d);
        const [yy, mm, dd] = dk.split('-').map(Number);
        const jsDow = new Date(yy, (mm || 1) - 1, dd || 1).getDay();
        const monZeroDow = (jsDow + 6) % 7; // Series.airDays: 0 = Lun .. 6 = Dom
        if (
          propRespectAirDays &&
          ser.airDays &&
          ser.airDays.length > 0 &&
          !ser.airDays.includes(monZeroDow)
        ) {
          continue;
        }

        const epIdx = cursorIdx % orderedEps.length;
        const ep = orderedEps[epIdx];
        cursorIdx += 1;

        const existingDay: ScheduleDay = scheduleDays.find((day) => day.dateKey === dk) || {
          id: dk,
          ownerId,
          dateKey: dk,
          blocks: [],
          totalDurationSec: 0,
        };

        const adBreaks =
          propAdPodId && ep.durationSec >= 900
            ? [
                {
                  id: generateId('cue'),
                  offsetSec: Math.round(ep.durationSec / 2),
                  adPodId: propAdPodId,
                  maxSpots: trafficConfig.defaultSpotsPerBreak || 2,
                  triggered: false,
                },
              ]
            : [];

        const newBlk: ScheduleBlock = {
          id: generateId('blk'),
          startTime: startNorm,
          durationSec: ep.durationSec,
          title: ser.title,
          subtitle: `T${ep.season}·E${String(ep.episodeNumber).padStart(2, '0')} — ${ep.title}`,
          category: 'program',
          sourceType: 'series_episode',
          isFixedTime: propFixedTime,
          filePath: ep.filePath,
          vmixInputName: ep.vmixInputName,
          seriesId: ser.id,
          episodeIndex: epIdx,
          allowAdInterrupt: true,
          adBreaks,
        };

        // Avoid duplicate exact series slot at same time; replace only if same seriesId & startTime
        const filtered = existingDay.blocks.filter(
          (b) => !(b.seriesId === ser.id && normalizeHHMMSS(b.startTime) === startNorm)
        );
        const merged = [...filtered, newBlk].sort(
          (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
        );

        await onSaveDay({
          ...existingDay,
          blocks: merged,
          totalDurationSec: merged.reduce((acc, b) => acc + b.durationSec, 0),
        });
        scheduledCount += 1;
      }

      if (onAdvanceSeriesEpisode && scheduledCount > 0) {
        onAdvanceSeriesEpisode(ser.id, cursorIdx % ser.episodes.length);
      }

      setAuditNotice(
        `Serie "${ser.title}" propagada en ${scheduledCount} día(s) a las ${startNorm} (capítulos consecutivos automáticos).`
      );
      setPropSeriesId(null);
    } finally {
      setPropBusy(false);
    }
  };

  const handleAutoFillGaps = async () => {
    if (readOnly) return;
    const fillerPool =
      trafficConfig.topUpFillerIds.length > 0
        ? trafficConfig.topUpFillerIds
        : mediaItems.filter((m) => m.category === 'bumper').map((m) => m.id);
    const { updatedDay, filledBlocksCount, filledSeconds } = fillScheduleGapsWithPool({
      day: currentDay,
      fillerPoolIds: fillerPool,
      stationIdentId: trafficConfig.stationIdentId,
      adPods,
      mediaItems,
      minGapSec: 10,
    });
    if (filledBlocksCount === 0) {
      setAuditNotice(
        'No se insertó relleno: sin huecos > 10s o falta definir videos de relleno / cortinillas en Publicidad > Tráfico y Reglas TV.'
      );
      return;
    }
    await onSaveDay(updatedDay);
    setAuditNotice(
      `Se rellenaron ${filledBlocksCount} hueco(s) (${formatDurationCompact(filledSeconds)}) para evitar pantalla negra.`
    );
  };

  const handleInjectTopOfHour = async () => {
    if (readOnly) return;
    if (!trafficConfig.stationIdentId) {
      setAuditNotice(
        'Configura primero el "ID de Estación (:00)" en Publicidad > Tráfico y Reglas TV.'
      );
      return;
    }
    const { updatedDay, addedCount } = injectTopOfHourIdents({
      day: currentDay,
      stationIdentId: trafficConfig.stationIdentId,
      mediaItems,
    });
    if (addedCount === 0) {
      setAuditNotice('Ya existen IDs de Estación en cada hora programada o la parrilla está vacía.');
      return;
    }
    await onSaveDay(updatedDay);
    setAuditNotice(`Se insertaron ${addedCount} identificaciones de canal en las horas en punto (:00).`);
  };

  const reorderExistingBlock = async (sourceBlockId: string, targetBlockId: string) => {
    if (readOnly) return;
    if (sourceBlockId === targetBlockId) return;
    const list = [...currentDay.blocks];
    const fromIdx = list.findIndex((b) => b.id === sourceBlockId);
    const toIdx = list.findIndex((b) => b.id === targetBlockId);
    if (fromIdx < 0 || toIdx < 0) return;

    const firstStart = list[0].startTime;
    const [moved] = list.splice(fromIdx, 1);
    const movedUnfixed: ScheduleBlock = { ...moved, isFixedTime: false };
    list.splice(toIdx, 0, movedUnfixed);
    if (!list[0].isFixedTime) {
      list[0] = { ...list[0], startTime: firstStart };
    }

    const updatedBlocks = recalculateSequentialBlocks(list);
    await onSaveDay({
      ...currentDay,
      blocks: updatedBlocks,
      totalDurationSec: updatedBlocks.reduce((acc, b) => acc + b.durationSec, 0),
    });
  };

  const clearDragState = () => {
    setDraggingMediaId(null);
    setDraggingSeriesId(null);
    setDraggingBlockId(null);
    setDropTargetBlockId(null);
    setIsTableDropOver(false);
  };

  const downloadText = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">
            Parrilla Diaria y Horarios Fijos
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            {formatDateSpanish(selectedDateKey)} · {currentDay.blocks.length} bloques ·{' '}
            {formatDurationCompact(currentDayTotalWithAds)} total con publicidad
          </p>
          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-slate-300">
            <span
              className={`inline-block w-2.5 h-2.5 rounded-full shrink-0 ${LITURGICAL_DOT_CLASS[liturgical.color]}`}
              aria-hidden="true"
            />
            <span className="font-medium text-white">{liturgical.seasonLabel}</span>
            {liturgical.feastName && (
              <span className="text-amber-300 font-medium">· {liturgical.feastName}</span>
            )}
            <span className="text-slate-400">· {liturgical.rosaryMysteries}</span>
            <span className="text-slate-500">({liturgical.colorLabel})</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!readOnly && onOpenInstantDay && (
            <button
              type="button"
              onClick={onOpenInstantDay}
              className="px-3.5 py-2 bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/50 text-emerald-300 text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
            >
              <Zap className="w-3.5 h-3.5" />
              En Hora Actual: Generar Hoy
            </button>
          )}
          {!readOnly && onOpenCalendarPlanner && (
            <button
              type="button"
              onClick={() => onOpenCalendarPlanner(selectedDateKey)}
              className="px-3.5 py-2 bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/50 text-amber-300 text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
            >
              <CalendarDays className="w-3.5 h-3.5" />
              Calendario · Día por Horas
            </button>
          )}
          <input
            type="date"
            value={selectedDateKey}
            onChange={(e) => setSelectedDateKey(e.target.value || todayKey)}
            aria-label="Fecha de parrilla"
            className="bg-[#111827] border border-slate-700 text-slate-100 text-xs rounded-lg px-3 py-2 font-mono"
          />
          <button
            type="button"
            onClick={() =>
              downloadText(
                `canalflow_${currentDay.dateKey}.m3u`,
                exportScheduleToM3U(currentDay),
                'audio/x-mpegurl;charset=utf-8'
              )
            }
            className="px-3.5 py-2 bg-[#111827] hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-medium rounded-lg flex items-center gap-2 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-amber-400" />
            Exportar M3U (vMix List)
          </button>
          <button
            type="button"
            onClick={() =>
              downloadText(
                `canalflow_${currentDay.dateKey}.csv`,
                exportScheduleToVmixCsv(currentDay),
                'text/csv;charset=utf-8'
              )
            }
            className="px-3.5 py-2 bg-[#111827] hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-medium rounded-lg flex items-center gap-2 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400" />
            Exportar CSV
          </button>
          {!readOnly && (
            <button
              type="button"
              onClick={openClearPanel}
              className="px-3.5 py-2 bg-[#111827] hover:bg-red-950/50 border border-red-800/70 text-red-300 text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Limpiar Parrilla
            </button>
          )}
        </div>
      </div>

      {readOnly && (
        <div className="bg-amber-950/30 border border-amber-700/60 rounded-lg px-4 py-2.5 text-xs text-amber-200 flex items-center gap-2">
          <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>Modo Cabina Protegida: solo lectura, exportación y envío al aire.</span>
        </div>
      )}

      {clearNotice && (
        <div className="bg-emerald-950/30 border border-emerald-700/60 rounded-lg px-4 py-2.5 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <span>{clearNotice}</span>
          <button
            type="button"
            onClick={() => setClearNotice(null)}
            className="text-emerald-300 hover:text-white underline"
          >
            Cerrar
          </button>
        </div>
      )}

      {!readOnly && clearPanelOpen && (
        <div className="bg-[#111827] border border-red-800/70 rounded-xl p-4 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-white">
                Eliminar Parrilla de Programación
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Vacía un día completo o varios días seguidos para volver a programar desde cero.
              </p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setClearMode('single')}
                className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap ${
                  clearMode === 'single'
                    ? 'bg-red-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Solo este día
              </button>
              <button
                type="button"
                onClick={() => setClearMode('range')}
                className={`px-3 py-1.5 rounded-md font-medium whitespace-nowrap ${
                  clearMode === 'range'
                    ? 'bg-red-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Varios días seguidos
              </button>
            </div>
          </div>

          {clearMode === 'range' && (
            <div className="flex flex-wrap items-end gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Desde</label>
                <input
                  type="date"
                  value={clearStartDate}
                  onChange={(e) => setClearStartDate(e.target.value || selectedDateKey)}
                  className="bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Hasta</label>
                <input
                  type="date"
                  value={clearEndDate}
                  onChange={(e) => setClearEndDate(e.target.value || clearStartDate)}
                  className="bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setClearStartDate(selectedDateKey);
                    setClearEndDate(addDaysToDateKey(selectedDateKey, 2));
                  }}
                  className="px-2.5 py-1.5 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded-md text-slate-300 whitespace-nowrap"
                >
                  3 días
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setClearStartDate(selectedDateKey);
                    setClearEndDate(addDaysToDateKey(selectedDateKey, 6));
                  }}
                  className="px-2.5 py-1.5 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded-md text-slate-300 whitespace-nowrap"
                >
                  7 días
                </button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800">
            <div className="space-y-1.5">
              <div className="text-slate-200 font-mono tabular-nums">
                Alcance: {clearPreviewStats.keys.length} día(s) · {clearPreviewStats.blockCount} bloque(s) programado(s) se eliminarán
              </div>
              {clearPreviewStats.hitsActiveLiveDay && (
                <label className="inline-flex items-center gap-2 text-amber-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={clearStopLive}
                    onChange={(e) => setClearStopLive(e.target.checked)}
                    className="accent-red-500"
                  />
                  {isPlayoutRunning
                    ? 'Detener también la emisión actual que está al aire'
                    : 'Limpiar el bloque seleccionado en Control Maestro'}
                </label>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setClearPanelOpen(false)}
                className="px-3.5 py-2 text-slate-300 hover:text-white font-medium whitespace-nowrap"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={clearBusy}
                onClick={() => void handleConfirmClear()}
                className="px-4 py-2 bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white font-semibold rounded-lg whitespace-nowrap"
              >
                {clearBusy ? 'Eliminando...' : 'Confirmar y Eliminar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Block Form */}
      {!readOnly && (
        <form
          onSubmit={handleAddBlock}
          className="bg-[#111827] border border-slate-800 rounded-xl p-4 grid grid-cols-1 md:grid-cols-12 gap-3 items-end"
        >
          <div className="md:col-span-2 space-y-1">
            <div className="flex items-center justify-between gap-1">
              <label className="text-[11px] text-slate-400 block">Hora Inicio</label>
              {lastBlockEndWithAds && (
                <button
                  type="button"
                  onClick={() => setNewStartTime(lastBlockEndWithAds)}
                  className="text-[10px] font-mono text-amber-400 hover:text-amber-300 whitespace-nowrap"
                >
                  Fin: {lastBlockEndWithAds.slice(0, 5)}
                </button>
              )}
            </div>
            <input
              type="text"
              value={newStartTime}
              onChange={(e) => setNewStartTime(e.target.value)}
              placeholder="14:00:00"
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>

          <div className="md:col-span-2 space-y-1">
            <label className="text-[11px] text-slate-400 block">Tipo de Contenido</label>
            <select
              value={newSourceKind}
              onChange={(e) =>
                handleSourceKindChange(e.target.value as 'media' | 'series' | 'playlist' | 'live')
              }
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            >
              <option value="media">Programa / Película</option>
              <option value="series">Serie (Próx. Capítulo)</option>
              <option value="playlist">Playlist Completa</option>
              <option value="live">Señal EN VIVO (Misa / Cámara / SRT)</option>
            </select>
          </div>

          {newSourceKind === 'live' ? (
            <>
              <div className="md:col-span-2 space-y-1">
                <label className="text-[11px] text-slate-400 block">Título del Evento</label>
                <input
                  type="text"
                  value={newLiveTitle}
                  onChange={(e) => setNewLiveTitle(e.target.value)}
                  placeholder="Santa Misa EN VIVO"
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                />
              </div>
              <div className="md:col-span-1 space-y-1">
                <label className="text-[11px] text-slate-400 block">Input vMix</label>
                <input
                  type="text"
                  value={newLiveInputRef}
                  onChange={(e) => setNewLiveInputRef(e.target.value)}
                  placeholder="1 o nombre"
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono text-white"
                />
              </div>
              <div className="md:col-span-1 space-y-1">
                <label className="text-[11px] text-slate-400 block">Dur. (min)</label>
                <input
                  type="number"
                  min={1}
                  max={480}
                  value={newLiveDurationMin}
                  onChange={(e) => setNewLiveDurationMin(Number(e.target.value) || 60)}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono text-white"
                />
              </div>
              <div className="md:col-span-2 space-y-1">
                <label className="text-[11px] text-slate-400 block">Retorno al Finalizar</label>
                <select
                  value={newLiveReturnMode}
                  onChange={(e) => setNewLiveReturnMode(e.target.value as 'scheduled' | 'manual')}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                >
                  <option value="scheduled">Automático por hora</option>
                  <option value="manual">Manual (esperar operador)</option>
                </select>
              </div>
            </>
          ) : (
            <>
              <div className="md:col-span-3 space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] text-slate-400 block">Elemento</label>
                  {newSourceKind === 'media' && (
                    <select
                      value={newMediaCatFilter}
                      onChange={(e) => handleLooseCatFilterChange(e.target.value)}
                      aria-label="Filtrar por categoría"
                      className="bg-[#0B0F17] border border-slate-700 rounded px-1.5 py-0.5 text-[10px] text-amber-300"
                    >
                      <option value="all">Todas las categorías</option>
                      {mediaCategories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <select
                  value={newRefId}
                  onChange={(e) => setNewRefId(e.target.value)}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                >
                  {newSourceKind === 'media' &&
                    filteredLooseMedia.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.title} ({formatDurationCompact(m.durationSec)})
                      </option>
                    ))}
                  {newSourceKind === 'series' &&
                    seriesList.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.title} (Sig: E{(s.nextEpisodeIndex % Math.max(1, s.episodes.length)) + 1})
                      </option>
                    ))}
                  {newSourceKind === 'playlist' &&
                    playlists.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.mediaIds.length} items)
                      </option>
                    ))}
                </select>
              </div>

              <div className="md:col-span-2 space-y-1">
                <label className="text-[11px] text-slate-400 block">Tanda Publicitaria</label>
                <select
                  value={newAdPodId}
                  onChange={(e) => setNewAdPodId(e.target.value)}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
                >
                  <option value="">Sin cortes</option>
                  {adPods.map((pod) => (
                    <option key={pod.id} value={pod.id}>
                      {pod.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-1 space-y-1">
                <label className="text-[11px] text-slate-400 block">Corte (min)</label>
                <input
                  type="number"
                  min={0}
                  max={120}
                  value={newAdOffsetMin}
                  onChange={(e) => setNewAdOffsetMin(Number(e.target.value) || 0)}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs font-mono text-white"
                />
              </div>
            </>
          )}

          <div className="md:col-span-2 flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={newIsFixed}
                onChange={(e) => setNewIsFixed(e.target.checked)}
                className="accent-amber-500 rounded"
              />
              Horario Fijo
            </label>
            <button
              type="submit"
              className="px-3.5 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Agregar
            </button>
          </div>
        </form>
      )}

      {auditNotice && (
        <div className="bg-sky-950/30 border border-sky-700/60 rounded-lg px-4 py-2.5 text-xs text-sky-200 flex items-center justify-between gap-3">
          <span>{auditNotice}</span>
          <button
            type="button"
            onClick={() => setAuditNotice(null)}
            className="text-sky-300 hover:text-white underline shrink-0"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Collapsible 24/7 TV Audit & Dayparts Panel */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setAuditOpen((v) => !v)}
            className="flex items-center gap-2 text-xs font-semibold text-white hover:text-amber-300 transition-colors"
          >
            {auditOpen ? (
              <ChevronUp className="w-4 h-4 text-emerald-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-emerald-400" />
            )}
            <Activity className="w-3.5 h-3.5 text-emerald-400" />
            <span>Auditoría 24/7 y Franjas Horarias</span>
            <span
              className={`ml-1 font-mono text-[11px] px-2 py-0.5 rounded border ${
                audit247.healthScore >= 85
                  ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-300'
                  : audit247.healthScore >= 60
                    ? 'border-amber-500/40 bg-amber-950/40 text-amber-300'
                    : 'border-red-500/40 bg-red-950/40 text-red-300'
              }`}
            >
              Salud: {audit247.healthScore}/100 · {audit247.coverage24hPct}% 24h
            </span>
          </button>

          {!readOnly && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleAutoFillGaps()}
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap"
              >
                <Sparkles className="w-3 h-3 text-amber-400" />
                Cierre de Hora · Rellenar Huecos ({audit247.gapCount})
              </button>
              <button
                type="button"
                onClick={() => void handleInjectTopOfHour()}
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap"
              >
                <Tv className="w-3 h-3 text-sky-400" />
                Insertar ID Estación (:00)
              </button>
            </div>
          )}
        </div>

        {/* Visual 24-Hour Timeline Strip (v3) */}
        <div className="px-4 pb-3 space-y-1.5">
          <div className="relative h-5 w-full rounded-md bg-[#080B12] border border-slate-800 overflow-hidden">
            {currentDay.blocks.map((blk) => {
              const startSec = Math.max(0, timecodeToSeconds(blk.startTime));
              const durSec = Math.max(
                1,
                computeBlockTotalDurationWithAds(blk, adPodMap, mediaMap)
              );
              const leftPct = Math.min(100, (startSec / 86400) * 100);
              const widthPct = Math.max(0.35, Math.min(100 - leftPct, (durSec / 86400) * 100));
              const colorClass =
                blk.sourceType === 'live'
                  ? 'bg-red-500/85'
                  : blk.sourceType === 'series_episode'
                  ? 'bg-violet-500/80'
                  : blk.category === 'ad'
                  ? 'bg-amber-500/85'
                  : blk.sourceType === 'filler' || blk.category === 'bumper'
                  ? 'bg-sky-500/70'
                  : 'bg-emerald-500/75';
              return (
                <div
                  key={blk.id}
                  title={`${blk.startTime.slice(0, 5)} · ${blk.title} (${formatDurationCompact(durSec)})`}
                  className={`absolute top-0 bottom-0 border-r border-[#080B12]/70 ${colorClass}`}
                  style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                />
              );
            })}
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
            <span>00:00</span>
            <span>06:00</span>
            <span>12:00</span>
            <span>18:00</span>
            <span>24:00</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-xs bg-red-500/85" /> En Vivo
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-xs bg-violet-500/80" /> Series
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-xs bg-emerald-500/75" /> Programas / Cine
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-xs bg-amber-500/85" /> Publicidad
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-xs bg-sky-500/70" /> Cortos / Relleno
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2 h-2 rounded-xs bg-[#080B12] border border-slate-700" /> Hueco libre
            </span>
          </div>
        </div>

        {auditOpen && (
          <div className="px-4 pb-4 pt-2 border-t border-slate-800/80 space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                <div className="text-[11px] text-slate-400">Huecos de aire muerto</div>
                <div
                  className={`font-mono text-base font-semibold mt-0.5 ${
                    audit247.gapCount === 0 ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {audit247.gapCount} ({formatDurationCompact(audit247.totalGapSec)})
                </div>
              </div>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                <div className="text-[11px] text-slate-400">Solapamientos</div>
                <div
                  className={`font-mono text-base font-semibold mt-0.5 ${
                    audit247.overlapCount === 0 ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {audit247.overlapCount}
                </div>
              </div>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                <div className="text-[11px] text-slate-400">Títulos seguidos repetidos</div>
                <div
                  className={`font-mono text-base font-semibold mt-0.5 ${
                    audit247.repeatedBackToBack.length === 0 ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {audit247.repeatedBackToBack.length}
                </div>
              </div>
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3">
                <div className="text-[11px] text-slate-400">
                  Horas &gt; {trafficConfig.maxCommercialMinPerHour}m pub.
                </div>
                <div
                  className={`font-mono text-base font-semibold mt-0.5 ${
                    audit247.overLimitHours.length === 0 ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {audit247.overLimitHours.length === 0
                    ? 'OK'
                    : audit247.overLimitHours.map((h) => `${String(h).padStart(2, '0')}h`).join(', ')}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {audit247.dayparts.map((row) => (
                <div
                  key={row.daypart.id}
                  className="bg-[#0B0F17] border border-slate-800 rounded-lg p-2.5 space-y-1.5"
                >
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-semibold text-white">{row.daypart.label}</span>
                    <span className="font-mono text-slate-300">
                      {row.coveragePct}% · {row.blockCount} bloq · {row.adMinutes}m pub
                    </span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        row.coveragePct >= 90
                          ? 'bg-emerald-500'
                          : row.coveragePct >= 50
                            ? 'bg-amber-500'
                            : 'bg-red-500'
                      }`}
                      style={{ width: `${row.coveragePct}%` }}
                    />
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    {secondsToTimecode(row.daypart.startSec).slice(0, 5)}–
                    {secondsToTimecode(row.daypart.endSec).slice(0, 5)} · {row.daypart.roleHint}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Inline Series Daily Propagation Panel */}
      {!readOnly && propSeriesId && (
        <form
          onSubmit={handleConfirmPropagateSeries}
          className="bg-[#111827] border border-sky-700/70 rounded-xl p-4 space-y-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-white flex items-center gap-2">
                <Repeat className="w-4 h-4 text-sky-400" />
                Propagar Serie en Emisión Diaria:{' '}
                <span className="text-sky-300">
                  {seriesList.find((s) => s.id === propSeriesId)?.title}
                </span>
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Inserta un capítulo consecutivo por día sin borrar los demás programas ya armados.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPropSeriesId(null)}
              className="text-slate-400 hover:text-white text-xs"
            >
              Cerrar
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Desde fecha</label>
              <input
                type="date"
                value={propStartDate}
                onChange={(e) => setPropStartDate(e.target.value || selectedDateKey)}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Hora fija</label>
              <input
                type="text"
                value={propStartTime}
                onChange={(e) => setPropStartTime(e.target.value)}
                placeholder="18:00:00"
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 font-mono text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Alcance</label>
              <div className="flex gap-1">
                {([7, 14, 30] as const).map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setPropDaysCount(n)}
                    className={`flex-1 py-1.5 rounded-md font-mono font-medium border ${
                      propDaysCount === n
                        ? 'bg-sky-600 border-sky-500 text-white'
                        : 'bg-[#0B0F17] border-slate-700 text-slate-300'
                    }`}
                  >
                    {n}d
                  </button>
                ))}
              </div>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Tanda corte medio</label>
              <select
                value={propAdPodId}
                onChange={(e) => setPropAdPodId(e.target.value)}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-white"
              >
                <option value="">Sin cortes</option>
                {adPods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={propFixedTime}
                  onChange={(e) => setPropFixedTime(e.target.checked)}
                  className="accent-sky-500"
                />
                Horario Fijo
              </label>
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer block">
                <input
                  type="checkbox"
                  checked={propRespectAirDays}
                  onChange={(e) => setPropRespectAirDays(e.target.checked)}
                  className="accent-sky-500"
                />
                Respetar días de serie
              </label>
            </div>
            <button
              type="submit"
              disabled={propBusy}
              className="w-full py-2 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold rounded-lg whitespace-nowrap"
            >
              {propBusy ? 'Propagando...' : `Programar ${propDaysCount} días`}
            </button>
          </div>
        </form>
      )}

      {/* Collapsible Drag-and-Drop Catalog Strip (Series & Videos) */}
      {!readOnly && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80">
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => setCatalogOpen((v) => !v)}
                className="flex items-center gap-2 text-xs font-semibold text-white hover:text-amber-300 transition-colors"
              >
                {catalogOpen ? (
                  <ChevronUp className="w-4 h-4 text-amber-400" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-amber-400" />
                )}
                <span>Arrastrar a la parrilla</span>
              </button>

              {catalogOpen && (
                <div className="flex items-center gap-1 p-0.5 bg-[#0B0F17] border border-slate-800 rounded-lg text-[11px]">
                  <button
                    type="button"
                    onClick={() => setCatalogTab('series')}
                    className={`px-2.5 py-1 rounded font-medium whitespace-nowrap ${
                      catalogTab === 'series'
                        ? 'bg-sky-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Series ({filteredCatalogSeries.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setCatalogTab('media')}
                    className={`px-2.5 py-1 rounded font-medium whitespace-nowrap ${
                      catalogTab === 'media'
                        ? 'bg-amber-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Videos ({filteredCatalogMedia.length})
                  </button>
                </div>
              )}
            </div>

            {catalogOpen && (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder={catalogTab === 'series' ? 'Buscar serie...' : 'Buscar video...'}
                    className="bg-[#0B0F17] border border-slate-700 rounded-lg pl-8 pr-2.5 py-1 text-[11px] text-white w-44"
                  />
                </div>
                {catalogTab === 'media' && (
                  <select
                    value={catalogCatFilter}
                    onChange={(e) => setCatalogCatFilter(e.target.value)}
                    aria-label="Filtrar catálogo por categoría"
                    className="bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1 text-[11px] text-slate-200"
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

          {catalogOpen && (
            <div className="p-3">
              {catalogTab === 'series' ? (
                filteredCatalogSeries.length === 0 ? (
                  <div className="text-[11px] text-slate-500 text-center py-3">
                    No hay series registradas todavía. Crea una en la sección "Series" para arrastrarla o propagarla diario.
                  </div>
                ) : (
                  <div className="flex gap-2.5 overflow-x-auto pb-1">
                    {filteredCatalogSeries.map((ser) => {
                      const orderedEps = sortSeriesEpisodes(ser.episodes);
                      const nextIdx =
                        orderedEps.length > 0 ? ser.nextEpisodeIndex % orderedEps.length : 0;
                      const nextEp = orderedEps[nextIdx];
                      const daysLabel =
                        ser.airDays && ser.airDays.length === 7
                          ? 'Diario'
                          : (ser.airDays || []).map((d) => DAY_NAMES_SHORT[d]).join('·') || 'Sin días';
                      return (
                        <div
                          key={ser.id}
                          draggable={ser.episodes.length > 0}
                          onDragStart={(e) => {
                            setDraggingSeriesId(ser.id);
                            setDraggingMediaId(null);
                            setDraggingBlockId(null);
                            e.dataTransfer.setData('application/x-canalflow-series', ser.id);
                            e.dataTransfer.effectAllowed = 'copy';
                          }}
                          onDragEnd={clearDragState}
                          className={`shrink-0 w-64 bg-[#0B0F17] border rounded-lg px-2.5 py-2 flex items-center gap-2 select-none transition-colors ${
                            ser.episodes.length > 0
                              ? 'cursor-grab active:cursor-grabbing'
                              : 'opacity-50'
                          } ${
                            draggingSeriesId === ser.id
                              ? 'border-sky-500 bg-sky-950/20 opacity-75'
                              : 'border-slate-800 hover:border-sky-500/60'
                          }`}
                        >
                          <GripVertical className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <div className="min-w-0 flex-1">
                            <div className="text-[11px] font-semibold text-white truncate">
                              {ser.title}
                            </div>
                            <div className="text-[10px] text-slate-400 font-mono truncate">
                              {ser.episodes.length} cap ·{' '}
                              {nextEp
                                ? `Sig: T${nextEp.season}·E${String(nextEp.episodeNumber).padStart(2, '0')}`
                                : 'Sin capítulos'}{' '}
                              · {daysLabel}
                            </div>
                          </div>
                          {ser.episodes.length > 0 && (
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => openSeriesPropagation(ser.id)}
                                title={`Propagar "${ser.title}" en varios días`}
                                className="px-1.5 py-1 rounded bg-sky-900/50 hover:bg-sky-600 text-sky-300 hover:text-white text-[10px] font-medium transition-colors"
                              >
                                Diario
                              </button>
                              <button
                                type="button"
                                onClick={() => void insertSeriesIntoSchedule(ser.id, null)}
                                title={`Agregar próximo capítulo de "${ser.title}"`}
                                className="p-1 rounded bg-slate-800 hover:bg-sky-600 text-sky-300 hover:text-white transition-colors"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )
              ) : filteredCatalogMedia.length === 0 ? (
                <div className="text-[11px] text-slate-500 text-center py-3">
                  No hay videos que coincidan con el filtro actual.
                </div>
              ) : (
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {filteredCatalogMedia.slice(0, 40).map((m) => (
                    <div
                      key={m.id}
                      draggable
                      onDragStart={(e) => {
                        setDraggingMediaId(m.id);
                        setDraggingSeriesId(null);
                        setDraggingBlockId(null);
                        e.dataTransfer.setData('application/x-canalflow-media', m.id);
                        e.dataTransfer.effectAllowed = 'copy';
                      }}
                      onDragEnd={clearDragState}
                      className={`shrink-0 w-52 bg-[#0B0F17] border rounded-lg px-2.5 py-2 flex items-center gap-2 cursor-grab active:cursor-grabbing transition-colors select-none ${
                        draggingMediaId === m.id
                          ? 'border-amber-500 bg-amber-950/20 opacity-75'
                          : 'border-slate-800 hover:border-amber-500/60'
                      }`}
                    >
                      <GripVertical className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <div className="text-[11px] font-medium text-white truncate">{m.title}</div>
                        <div className="text-[10px] text-slate-400 font-mono truncate">
                          {formatDurationCompact(m.durationSec)} · {getItemCategoryLabel(m)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void insertMediaIntoSchedule(m.id, null)}
                        title={`Agregar "${m.title}" al final`}
                        className="p-1 rounded bg-slate-800 hover:bg-amber-600 text-amber-300 hover:text-white transition-colors shrink-0"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Rundown Table (Drop Zone) */}
      <div
        className={`bg-[#111827] border rounded-xl overflow-hidden transition-colors ${
          isTableDropOver ? 'border-amber-500 ring-1 ring-amber-500/40' : 'border-slate-800'
        }`}
        onDragOver={(e) => {
          if (readOnly) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = draggingBlockId ? 'move' : 'copy';
          if (!isTableDropOver) setIsTableDropOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsTableDropOver(false);
            setDropTargetBlockId(null);
          }
        }}
        onDrop={(e) => {
          if (readOnly) return;
          e.preventDefault();
          const seriesId =
            e.dataTransfer.getData('application/x-canalflow-series') || draggingSeriesId;
          const mediaId =
            e.dataTransfer.getData('application/x-canalflow-media') || draggingMediaId;
          const blockId =
            e.dataTransfer.getData('application/x-canalflow-block-id') || draggingBlockId;
          const targetId = dropTargetBlockId;
          clearDragState();
          if (seriesId) {
            void insertSeriesIntoSchedule(seriesId, targetId);
          } else if (mediaId) {
            void insertMediaIntoSchedule(mediaId, targetId);
          } else if (blockId && targetId) {
            void reorderExistingBlock(blockId, targetId);
          }
        }}
      >
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] font-medium text-slate-400">
                <th className="py-3 pl-3 pr-1 w-7" aria-label="Mover" />
                <th className="py-3 px-4">Inicio → Fin (con pub.)</th>
                <th className="py-3 px-4">Modo</th>
                <th className="py-3 px-4">Título / Episodio</th>
                <th className="py-3 px-4">Ruta Archivo vMix</th>
                <th className="py-3 px-4">Cortes en Medio</th>
                <th className="py-3 px-4 text-right">Duración Total</th>
                <th className="py-3 px-4 text-right">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-xs">
              {currentDay.blocks.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-slate-500 space-y-3">
                    <div
                      className={`mx-6 py-6 rounded-lg border-2 border-dashed transition-colors ${
                        isTableDropOver
                          ? 'border-amber-400 bg-amber-950/20 text-amber-200'
                          : 'border-slate-700/80'
                      }`}
                    >
                      Arrastra un video desde arriba aquí para empezar a llenar este día, o usa el formulario.
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {onOpenInstantDay && (
                        <button
                          type="button"
                          onClick={onOpenInstantDay}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg"
                        >
                          <Zap className="w-3.5 h-3.5" />
                          Programar Ahora
                        </button>
                      )}
                      {onOpenCalendarPlanner && (
                        <button
                          type="button"
                          onClick={() => onOpenCalendarPlanner(selectedDateKey)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg"
                        >
                          <CalendarDays className="w-3.5 h-3.5" />
                          Calendario por Horas
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : (
                currentDay.blocks.map((blk) => {
                  const totalSecWithAds = computeBlockTotalDurationWithAds(blk, adPodMap, mediaMap);
                  const endTimeWithAds = computeBlockEndTimeWithAds(blk, adPodMap, mediaMap);
                  const isDropRow = dropTargetBlockId === blk.id;
                  return (
                    <tr
                      key={blk.id}
                      draggable={!readOnly}
                      onDragStart={(e) => {
                        if (readOnly) return;
                        setDraggingBlockId(blk.id);
                        setDraggingMediaId(null);
                        e.dataTransfer.setData('application/x-canalflow-block-id', blk.id);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragOver={(e) => {
                        if (readOnly) return;
                        e.preventDefault();
                        e.stopPropagation();
                        setIsTableDropOver(true);
                        if (dropTargetBlockId !== blk.id) setDropTargetBlockId(blk.id);
                      }}
                      onDrop={(e) => {
                        if (readOnly) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const seriesId =
                          e.dataTransfer.getData('application/x-canalflow-series') || draggingSeriesId;
                        const mediaId =
                          e.dataTransfer.getData('application/x-canalflow-media') || draggingMediaId;
                        const blockId =
                          e.dataTransfer.getData('application/x-canalflow-block-id') ||
                          draggingBlockId;
                        clearDragState();
                        if (seriesId) {
                          void insertSeriesIntoSchedule(seriesId, blk.id);
                        } else if (mediaId) {
                          void insertMediaIntoSchedule(mediaId, blk.id);
                        } else if (blockId) {
                          void reorderExistingBlock(blockId, blk.id);
                        }
                      }}
                      onDragEnd={clearDragState}
                      className={`hover:bg-slate-800/30 transition-colors ${
                        isDropRow ? 'border-t-2 border-t-amber-400 bg-amber-950/15' : ''
                      } ${draggingBlockId === blk.id ? 'opacity-50' : ''}`}
                    >
                      <td
                        className={`py-3 pl-3 pr-1 text-slate-500 ${
                          readOnly ? '' : 'cursor-grab active:cursor-grabbing'
                        }`}
                      >
                        {!readOnly && <GripVertical className="w-3.5 h-3.5" />}
                      </td>
                      <td className="py-3 px-4 font-mono text-slate-100 tabular-nums whitespace-nowrap">
                        {blk.startTime} <span className="text-slate-500">→</span> {endTimeWithAds}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          disabled={readOnly}
                          onClick={() => void handleToggleFixed(blk.id)}
                          className={`inline-flex items-center gap-1.5 text-xs font-medium transition-colors disabled:opacity-75 disabled:cursor-default ${
                            blk.isFixedTime ? 'text-amber-400' : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {blk.isFixedTime ? (
                            <>
                              <Lock className="w-3.5 h-3.5" />
                              Horario Fijo
                            </>
                          ) : (
                            <>
                              <Clock className="w-3.5 h-3.5" />
                              Secuencial
                            </>
                          )}
                        </button>
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-white flex items-center gap-2">
                          <span>{blk.title}</span>
                          {blk.sourceType === 'live' && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-600/20 border border-red-500/50 text-[10px] font-mono text-red-300 uppercase">
                              <Radio className="w-2.5 h-2.5" />
                              EN VIVO
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400">{blk.subtitle}</div>
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-400 max-w-[220px] truncate">
                        {blk.sourceType === 'live'
                          ? `Input vMix: ${blk.liveInputRef || blk.vmixInputName || '1'}`
                          : blk.filePath}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-300">
                        {blk.adBreaks.length > 0
                          ? blk.adBreaks.map((c) => secondsToTimecode(c.offsetSec)).join(' · ')
                          : 'Sin cortes'}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                        {secondsToTimecode(totalSecWithAds)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {!readOnly && blk.seriesId && (
                            <button
                              type="button"
                              onClick={() => openSeriesPropagation(blk.seriesId!, blk.startTime)}
                              title="Propagar serie en los próximos 7 / 14 / 30 días"
                              className="px-2 py-1 bg-sky-900/50 hover:bg-sky-600 text-sky-300 hover:text-white rounded text-[11px] font-medium"
                            >
                              Diario
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onSendBlockOnAir(blk)}
                            className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[11px] font-medium"
                          >
                            Emitir
                          </button>
                          {!readOnly && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteBlock(blk.id)}
                              aria-label={`Eliminar ${blk.title}`}
                              className="p-1.5 text-slate-500 hover:text-red-400 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
              {currentDay.blocks.length > 0 && (draggingMediaId || draggingSeriesId || draggingBlockId) && (
                <tr
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setDropTargetBlockId(null);
                    setIsTableDropOver(true);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const seriesId =
                      e.dataTransfer.getData('application/x-canalflow-series') || draggingSeriesId;
                    const mediaId =
                      e.dataTransfer.getData('application/x-canalflow-media') || draggingMediaId;
                    clearDragState();
                    if (seriesId) void insertSeriesIntoSchedule(seriesId, null);
                    else if (mediaId) void insertMediaIntoSchedule(mediaId, null);
                  }}
                >
                  <td
                    colSpan={8}
                    className="py-3 px-4 text-center text-[11px] text-amber-300 border-t border-dashed border-amber-500/60 bg-amber-950/15"
                  >
                    Soltar aquí para agregar al final (desde {lastBlockEndWithAds || '05:45:00'})
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
