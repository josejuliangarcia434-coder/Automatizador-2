import {
  AdBreakCue,
  AdPod,
  AdWindowPlacementMode,
  AdWindowRule,
  DayTemplate,
  MediaItem,
  Playlist,
  ScheduleBlock,
  ScheduleDay,
  Series,
  TemplateSlot,
  TemplateSlotType,
} from '../types/broadcast';
import {
  addDaysToDateKey,
  computeBlockTotalDurationWithAds,
  generateId,
  getDayOfWeekMonFirst,
  secondsToTimecode,
  timecodeToSeconds,
} from './timecode';
import { selectTrafficSpotsForBreak, TrafficConfig } from './trafficConfig';
import { sortSeriesEpisodes } from './seriesOrder';
import {
  getEffectiveTrimmedDuration,
  getEpisodeTrim,
  getMediaTrim,
  loadV3Settings,
} from './v3WorkspacePrefs';

export interface AutoGenerateParams {
  ownerId: string;
  startDateKey: string;
  daysCount: number; // 7, 14, 30, 60, 90
  templates: DayTemplate[];
  mediaItems: MediaItem[];
  seriesList: Series[];
  playlists: Playlist[];
  adPods?: AdPod[];
  trafficConfig?: TrafficConfig;
  advanceSeriesCursors: boolean;
  forcedTemplateId?: string;
  skipUnassignedDays?: boolean;
  preserveExistingDateKeys?: string[];
}

export interface AutoGenerateResult {
  days: ScheduleDay[];
  updatedSeriesCursors: Record<string, number>;
  stats: {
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
  };
}

export interface SmartCustomSlotInput {
  id: string;
  startTime: string;
  endTime?: string;
  type: TemplateSlotType;
  refId: string;
  isFixedTime: boolean;
  allowAds: boolean;
  daysOfWeek?: number[];
}

export interface SmartChannelPlanConfig {
  ownerId: string;
  existingTemplateId?: string;
  templateName: string;
  broadcastStart: string;
  broadcastEnd: string;
  daysOfWeek: number[];
  infantilPlaylistId: string;
  infantilStart: string;
  infantilEnd: string;
  predicasPlaylistId: string;
  predicasStart: string;
  predicasStartEvening?: string;
  musicaPlaylistId: string;
  musicaStart: string;
  musicaEnd: string;
  peliculasPlaylistId: string;
  peliculasStartAfternoon?: string;
  peliculasStartNight: string;
  videosCortosPlaylistId: string;
  fillerPlaylistId?: string;
  adPodId: string;
  adIntervalMin: number;
  spotsPerBreak?: number;
  smartAdWindows?: AdWindowRule[];
  customSlots?: SmartCustomSlotInput[];
}

function buildAdBreaks(
  durationSec: number,
  adPodId: string,
  intervalMin: number,
  allowInterrupt: boolean,
  spotsPerBreak?: number
): AdBreakCue[] {
  if (!allowInterrupt || !adPodId || intervalMin <= 0) return [];
  const intervalSec = intervalMin * 60;
  if (durationSec <= intervalSec + 30) return [];

  const maxSpots = spotsPerBreak && spotsPerBreak > 0 ? spotsPerBreak : undefined;
  const cues: AdBreakCue[] = [];
  for (let offset = intervalSec; offset < durationSec - 30; offset += intervalSec) {
    cues.push({
      id: generateId('cue'),
      offsetSec: offset,
      adPodId,
      ...(maxSpots ? { maxSpots } : {}),
      triggered: false,
    });
  }
  return cues;
}

export function buildSmartChannelTemplate(plan: SmartChannelPlanConfig): DayTemplate {
  const slots: TemplateSlot[] = [];
  const broadcastStartSec = timecodeToSeconds(plan.broadcastStart || '05:45');
  const validCustomSlots = (plan.customSlots || []).filter((c) => c.refId && c.startTime);
  const firstFixedCandidates = [
    plan.infantilPlaylistId ? timecodeToSeconds(plan.infantilStart) : 86400,
    plan.predicasPlaylistId ? timecodeToSeconds(plan.predicasStart) : 86400,
    plan.musicaPlaylistId ? timecodeToSeconds(plan.musicaStart) : 86400,
    plan.peliculasPlaylistId && plan.peliculasStartAfternoon?.trim()
      ? timecodeToSeconds(plan.peliculasStartAfternoon)
      : 86400,
    plan.peliculasPlaylistId && plan.peliculasStartNight?.trim()
      ? timecodeToSeconds(plan.peliculasStartNight)
      : 86400,
    ...validCustomSlots.map((c) => timecodeToSeconds(c.startTime)),
  ];
  const earliestSlotSec = Math.min(...firstFixedCandidates);
  const usesSeparateAdWindows = Boolean(plan.smartAdWindows && plan.smartAdWindows.length > 0);
  const inlineInterval = usesSeparateAdWindows ? 0 : plan.adIntervalMin;
  const inlinePodId = usesSeparateAdWindows ? '' : plan.adPodId;
  const inlineSpotsPerBreak =
    inlinePodId && plan.spotsPerBreak && plan.spotsPerBreak > 0
      ? plan.spotsPerBreak
      : undefined;

  // Opening short-videos or music warmup between broadcastStart and first fixed block
  if (
    (plan.videosCortosPlaylistId || plan.musicaPlaylistId) &&
    earliestSlotSec < 86400 &&
    earliestSlotSec - broadcastStartSec >= 60
  ) {
    slots.push({
      id: generateId('sl'),
      startTime: plan.broadcastStart,
      endTime: secondsToTimecode(earliestSlotSec).slice(0, 5),
      type: 'playlist',
      isFixedTime: true,
      refId: plan.videosCortosPlaylistId || plan.musicaPlaylistId,
      adPodId: '',
      adBreakIntervalMin: 0,
    });
  }

  if (plan.infantilPlaylistId) {
    slots.push({
      id: generateId('sl'),
      startTime: plan.infantilStart,
      endTime: plan.infantilEnd,
      type: 'playlist',
      isFixedTime: true,
      refId: plan.infantilPlaylistId,
      adPodId: inlinePodId,
      adBreakIntervalMin: inlineInterval,
      ...(inlineSpotsPerBreak ? { spotsPerBreak: inlineSpotsPerBreak } : {}),
    });
  }

  if (plan.predicasPlaylistId) {
    slots.push({
      id: generateId('sl'),
      startTime: plan.predicasStart,
      type: 'playlist_rotate',
      isFixedTime: true,
      refId: plan.predicasPlaylistId,
      adPodId: inlinePodId,
      adBreakIntervalMin: inlineInterval,
      ...(inlineSpotsPerBreak ? { spotsPerBreak: inlineSpotsPerBreak } : {}),
    });

    if (plan.predicasStartEvening && plan.predicasStartEvening.trim()) {
      slots.push({
        id: generateId('sl'),
        startTime: plan.predicasStartEvening.trim(),
        type: 'playlist_rotate',
        isFixedTime: true,
        refId: plan.predicasPlaylistId,
        adPodId: inlinePodId,
        adBreakIntervalMin: inlineInterval,
        ...(inlineSpotsPerBreak ? { spotsPerBreak: inlineSpotsPerBreak } : {}),
      });
    }
  }

  if (plan.musicaPlaylistId) {
    slots.push({
      id: generateId('sl'),
      startTime: plan.musicaStart,
      endTime: plan.musicaEnd,
      type: 'playlist',
      isFixedTime: true,
      refId: plan.musicaPlaylistId,
      adPodId: inlinePodId,
      adBreakIntervalMin: inlineInterval,
      ...(inlineSpotsPerBreak ? { spotsPerBreak: inlineSpotsPerBreak } : {}),
    });
  }

  if (plan.peliculasPlaylistId && plan.peliculasStartAfternoon?.trim()) {
    slots.push({
      id: generateId('sl'),
      startTime: plan.peliculasStartAfternoon.trim(),
      type: 'playlist_rotate',
      isFixedTime: true,
      refId: plan.peliculasPlaylistId,
      adPodId: inlinePodId,
      adBreakIntervalMin: inlineInterval,
      ...(inlineSpotsPerBreak ? { spotsPerBreak: inlineSpotsPerBreak } : {}),
    });
  }

  if (plan.peliculasPlaylistId && plan.peliculasStartNight?.trim()) {
    slots.push({
      id: generateId('sl'),
      startTime: plan.peliculasStartNight.trim(),
      type: 'playlist_rotate',
      isFixedTime: true,
      refId: plan.peliculasPlaylistId,
      adPodId: inlinePodId,
      adBreakIntervalMin: inlineInterval,
      ...(inlineSpotsPerBreak ? { spotsPerBreak: inlineSpotsPerBreak } : {}),
    });
  }

  // User-defined custom slots (including Series, extra movies, documentaries, etc.)
  for (const cs of validCustomSlots) {
    const cleanDays =
      cs.daysOfWeek && cs.daysOfWeek.length > 0 && cs.daysOfWeek.length < 7
        ? [...new Set(cs.daysOfWeek)].sort((a, b) => a - b)
        : undefined;
    slots.push({
      id: generateId('sl'),
      startTime: cs.startTime,
      endTime: cs.endTime?.trim() ? cs.endTime.trim() : undefined,
      type: cs.type,
      isFixedTime: cs.isFixedTime,
      refId: cs.refId,
      adPodId: cs.allowAds ? inlinePodId : '',
      adBreakIntervalMin: cs.allowAds ? inlineInterval : 0,
      ...(cs.allowAds && inlineSpotsPerBreak ? { spotsPerBreak: inlineSpotsPerBreak } : {}),
      ...(cleanDays ? { daysOfWeek: cleanDays } : {}),
    });
  }

  const endWindowSec = timecodeToSeconds(plan.broadcastEnd || '23:50');
  if (slots.length === 0 && (plan.videosCortosPlaylistId || plan.musicaPlaylistId)) {
    slots.push({
      id: generateId('sl'),
      startTime: plan.broadcastStart || '05:45',
      endTime: plan.broadcastEnd || '23:50',
      type: 'playlist',
      isFixedTime: true,
      refId: plan.videosCortosPlaylistId || plan.musicaPlaylistId,
      adPodId: inlinePodId,
      adBreakIntervalMin: inlineInterval,
      ...(inlineSpotsPerBreak ? { spotsPerBreak: inlineSpotsPerBreak } : {}),
    });
  }

  const filteredSlots = slots
    .filter((s) => timecodeToSeconds(s.startTime) < endWindowSec)
    .sort((a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime));

  return {
    id: plan.existingTemplateId || generateId('tpl'),
    ownerId: plan.ownerId,
    name: plan.templateName.trim() || 'Parrilla Automática por Carpetas',
    daysOfWeek: plan.daysOfWeek.length > 0 ? plan.daysOfWeek : [0, 1, 2, 3, 4, 5, 6],
    slots: filteredSlots,
    adWindows: plan.smartAdWindows || [],
    autoFillPlaylistId:
      plan.fillerPlaylistId || plan.videosCortosPlaylistId || plan.musicaPlaylistId || '',
  };
}

function distributeAdWindowsIntoDay(
  initialBlocks: ScheduleBlock[],
  adWindows: AdWindowRule[],
  adPodMap: Map<string, AdPod>,
  mediaMap: Map<string, MediaItem>,
  spotCursorMap: Record<string, number>,
  maxDayEndSec: number,
  dateKey?: string,
  trafficConfig?: TrafficConfig,
  allMediaItems?: MediaItem[]
): {
  blocks: ScheduleBlock[];
  addedCues: number;
  addedStandaloneBlocks: number;
  skippedBreaks: number;
  skippedBreakDetails: string[];
} {
  let working = [...initialBlocks].sort(
    (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
  );
  let addedCues = 0;
  let addedStandaloneBlocks = 0;
  let skippedBreaks = 0;
  const skippedBreakDetails: string[] = [];
  const dailySpotPlays: Record<string, number> = {};

  const sortedWindows = [...adWindows].sort(
    (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
  );

  for (const win of sortedWindows) {
    const pod = adPodMap.get(win.adPodId);
    const count = Math.min(24, Math.max(0, Math.round(win.count)));
    if (!pod || count <= 0) {
      if (count > 0) {
        skippedBreaks += count;
        skippedBreakDetails.push(
          `${dateKey || ''} ${win.startTime}-${win.endTime}: Tanda eliminada o sin spots (${count})`
        );
      }
      continue;
    }
    const winStart = timecodeToSeconds(win.startTime);
    const winEnd = Math.min(maxDayEndSec, timecodeToSeconds(win.endTime));
    if (winEnd - winStart < 60) {
      skippedBreaks += count;
      skippedBreakDetails.push(
        `${dateKey || ''} ${win.startTime}-${win.endTime} (${pod.name}): Ventana menor a 1 min`
      );
      continue;
    }

    const step = (winEnd - winStart) / (count + 1);
    for (let k = 0; k < count; k++) {
      if (working.length >= 245) {
        skippedBreaks++;
        skippedBreakDetails.push(
          `${dateKey || ''} ${win.startTime}-${win.endTime} (${pod.name}): Límite de 245 bloques`
        );
        continue;
      }
      const targetSec = Math.round(winStart + step * (k + 1));

      // Resolve media items for this break
      const breakMedia: MediaItem[] = [];
      let resolvedSpotIds: string[] | undefined;
      const cueMaxSpots =
        win.mode === 'single_spot_rotate'
          ? 1
          : win.spotsPerBreak && win.spotsPerBreak > 0
            ? win.spotsPerBreak
            : undefined;

      if (trafficConfig && allMediaItems && dateKey) {
        const selection = selectTrafficSpotsForBreak({
          pod,
          mediaItems: allMediaItems,
          trafficConfig,
          dateKey,
          spotPlaysByMediaId: dailySpotPlays,
          spotCursor: spotCursorMap[pod.id] || 0,
          maxSpotsOverride: cueMaxSpots,
          includeBumpers: win.mode !== 'single_spot_rotate',
        });
        spotCursorMap[pod.id] = selection.nextCursor;
        selection.selectedSpotIds.forEach((id) => {
          dailySpotPlays[id] = (dailySpotPlays[id] || 0) + 1;
        });
        resolvedSpotIds = selection.selectedSpotIds;
        selection.queue.forEach((q) => {
          const m = mediaMap.get(q.id);
          if (m) breakMedia.push(m);
        });
      } else if (win.mode === 'single_spot_rotate') {
        if (pod.spotIds.length > 0) {
          const cur = spotCursorMap[pod.id] || 0;
          const spot = mediaMap.get(pod.spotIds[cur % pod.spotIds.length]);
          spotCursorMap[pod.id] = cur + 1;
          if (spot) {
            breakMedia.push(spot);
            resolvedSpotIds = [spot.id];
          }
        } else if (pod.introMediaId) {
          const intro = mediaMap.get(pod.introMediaId);
          if (intro) breakMedia.push(intro);
        }
      } else {
        if (pod.introMediaId) {
          const intro = mediaMap.get(pod.introMediaId);
          if (intro) breakMedia.push(intro);
        }
        const validSpotIds = pod.spotIds.filter((sId) => mediaMap.has(sId));
        const chosenIds: string[] = [];
        if (validSpotIds.length > 0) {
          const limit =
            win.spotsPerBreak && win.spotsPerBreak > 0
              ? Math.min(win.spotsPerBreak, validSpotIds.length)
              : validSpotIds.length;
          const cur = spotCursorMap[pod.id] || 0;
          for (let sIdx = 0; sIdx < limit; sIdx++) {
            const sp = mediaMap.get(validSpotIds[(cur + sIdx) % validSpotIds.length]);
            if (sp) {
              breakMedia.push(sp);
              chosenIds.push(sp.id);
            }
          }
          spotCursorMap[pod.id] = (cur + limit) % validSpotIds.length;
        }
        resolvedSpotIds = chosenIds;
        if (pod.outroMediaId) {
          const outro = mediaMap.get(pod.outroMediaId);
          if (outro) breakMedia.push(outro);
        }
      }
      if (breakMedia.length === 0) {
        skippedBreaks++;
        skippedBreakDetails.push(
          `${dateKey || ''} ${secondsToTimecode(targetSec)} (${pod.name}): Sin spots elegibles por reglas`
        );
        continue;
      }

      // Find block covering targetSec or closest non-ad block within window
      let coverIdx = working.findIndex((b) => {
        if (b.category === 'ad') return false;
        const s = timecodeToSeconds(b.startTime);
        return s <= targetSec && s + b.durationSec > targetSec;
      });
      if (coverIdx === -1) {
        let bestDist = Infinity;
        working.forEach((b, idx) => {
          if (b.category === 'ad') return;
          const s = timecodeToSeconds(b.startTime);
          const e = s + b.durationSec;
          if (e >= winStart && s < winEnd) {
            const dist = Math.abs(e - targetSec);
            if (dist < bestDist) {
              bestDist = dist;
              coverIdx = idx;
            }
          }
        });
      }
      if (coverIdx === -1) {
        skippedBreaks++;
        skippedBreakDetails.push(
          `${dateKey || ''} ${secondsToTimecode(targetSec)} (${pod.name}): Sin bloque anfitrión en la ventana`
        );
        continue;
      }

      const cover = working[coverIdx];
      const coverStart = timecodeToSeconds(cover.startTime);

      // If it's a long (> 15 min) program/movie that permits mid-roll interrupts, attach an AdBreakCue
      if (cover.durationSec > 900 && cover.allowAdInterrupt) {
        const offset = Math.max(
          120,
          Math.min(cover.durationSec - 30, targetSec - coverStart)
        );
        const tooClose = cover.adBreaks.some((c) => Math.abs(c.offsetSec - offset) < 90);
        if (!tooClose && offset < cover.durationSec - 20) {
          working[coverIdx] = {
            ...cover,
            adBreaks: [
              ...cover.adBreaks,
              {
                id: generateId('cue'),
                offsetSec: offset,
                adPodId: pod.id,
                ...(cueMaxSpots ? { maxSpots: cueMaxSpots } : {}),
                ...(resolvedSpotIds && resolvedSpotIds.length > 0 ? { resolvedSpotIds } : {}),
                ...(trafficConfig && trafficConfig.targetPodDurationSec > 0
                  ? { targetDurationSec: trafficConfig.targetPodDurationSec }
                  : {}),
                triggered: false,
              },
            ].sort((a, b) => a.offsetSec - b.offsetSec),
          };
          addedCues++;
          continue;
        }
      }

      // Otherwise (short video <= 15m or no mid-roll), place ad spots BETWEEN videos after `cover`
      const totalAdDur = breakMedia.reduce((acc, m) => acc + m.durationSec, 0);
      if (totalAdDur <= 0) {
        skippedBreaks++;
        skippedBreakDetails.push(
          `${dateKey || ''} ${secondsToTimecode(targetSec)} (${pod.name}): Duración total de tanda 0s`
        );
        continue;
      }

      // Helper to resolve available room after a candidate index
      const getBoundaryAfter = (idx: number): { nextFixedIdx: number; boundarySec: number } => {
        let nextIdx = -1;
        for (let j = idx + 1; j < working.length; j++) {
          if (working[j].isFixedTime) {
            nextIdx = j;
            break;
          }
        }
        return {
          nextFixedIdx: nextIdx,
          boundarySec:
            nextIdx !== -1
              ? Math.min(maxDayEndSec, timecodeToSeconds(working[nextIdx].startTime))
              : maxDayEndSec,
        };
      };

      let targetCoverIdx = coverIdx;
      let { nextFixedIdx, boundarySec } = getBoundaryAfter(targetCoverIdx);
      let candidateCover = working[targetCoverIdx];
      let candidateStart = timecodeToSeconds(candidateCover.startTime);
      let insertStartSec = candidateStart + candidateCover.durationSec;

      // If cover already runs right up to boundarySec, pull cover end back only if cover is sequential/filler
      if (
        insertStartSec + totalAdDur > boundarySec &&
        !candidateCover.isFixedTime &&
        candidateCover.durationSec > totalAdDur + 15
      ) {
        const trimmedCoverDur = Math.max(5, boundarySec - totalAdDur - candidateStart);
        working[targetCoverIdx] = { ...candidateCover, durationSec: trimmedCoverDur };
        insertStartSec = candidateStart + trimmedCoverDur;
      }

      // Fallback: check if the previous non-fixed block inside this window has room before the fixed anchor
      if (insertStartSec + totalAdDur > boundarySec && targetCoverIdx > 0) {
        for (let p = targetCoverIdx - 1; p >= 0; p--) {
          const prevBlk = working[p];
          if (prevBlk.category === 'ad') continue;
          const prevStart = timecodeToSeconds(prevBlk.startTime);
          if (prevStart < winStart) break;
          const bInfo = getBoundaryAfter(p);
          if (!prevBlk.isFixedTime && prevBlk.durationSec > totalAdDur + 15 && bInfo.boundarySec - prevStart > totalAdDur + 15) {
            targetCoverIdx = p;
            nextFixedIdx = bInfo.nextFixedIdx;
            boundarySec = bInfo.boundarySec;
            candidateCover = prevBlk;
            candidateStart = prevStart;
            const trimmedDur = Math.min(
              prevBlk.durationSec,
              Math.max(5, boundarySec - totalAdDur - prevStart)
            );
            working[targetCoverIdx] = { ...prevBlk, durationSec: trimmedDur };
            insertStartSec = prevStart + trimmedDur;
            break;
          }
        }
      }

      if (insertStartSec + totalAdDur > boundarySec) {
        skippedBreaks++;
        skippedBreakDetails.push(
          `${dateKey || ''} ${secondsToTimecode(targetSec)} (${pod.name}): Sin espacio antes del siguiente bloque fijo`
        );
        continue;
      }

      const adBlocksToInsert: ScheduleBlock[] = [];
      let cursor = insertStartSec;
      for (const m of breakMedia) {
        adBlocksToInsert.push({
          id: generateId('blk'),
          startTime: secondsToTimecode(cursor),
          durationSec: m.durationSec,
          title: m.title,
          subtitle: `Publicidad · ${pod.name}`,
          category: 'ad',
          sourceType: 'playlist_item',
          isFixedTime: false,
          filePath: m.filePath,
          vmixInputName: m.vmixInputName || 'Tanda_Ads',
          mediaId: m.id,
          allowAdInterrupt: false,
          adBreaks: [],
        });
        cursor += m.durationSec;
      }

      // Shift following sequential blocks inside [targetCoverIdx + 1, nextFixedIdx) so nothing overlaps
      const before = working.slice(0, targetCoverIdx + 1);
      const segmentEnd = nextFixedIdx !== -1 ? nextFixedIdx : working.length;
      const tailNonFixed = working.slice(targetCoverIdx + 1, segmentEnd);
      const afterFixed = working.slice(segmentEnd);

      const shiftedSegment: ScheduleBlock[] = [];
      let segCursor = cursor;
      for (const sb of tailNonFixed) {
        const avail = boundarySec - segCursor;
        if (avail < 3) break;
        const dur = Math.min(sb.durationSec, avail);
        shiftedSegment.push({
          ...sb,
          startTime: secondsToTimecode(segCursor),
          durationSec: dur,
        });
        segCursor += dur;
      }

      working = [...before, ...adBlocksToInsert, ...shiftedSegment, ...afterFixed];
      addedStandaloneBlocks += adBlocksToInsert.length;
    }
  }

  return {
    blocks: working.sort((a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)),
    addedCues,
    addedStandaloneBlocks,
    skippedBreaks,
    skippedBreakDetails,
  };
}

export function generateScheduleRange(
  params: AutoGenerateParams & { dayEndLimit?: string }
): AutoGenerateResult {
  const {
    ownerId,
    startDateKey,
    daysCount,
    templates,
    mediaItems,
    seriesList,
    playlists,
    adPods = [],
    trafficConfig,
    dayEndLimit,
    forcedTemplateId,
    skipUnassignedDays = false,
    preserveExistingDateKeys = [],
  } = params;

  const mediaMap = new Map(mediaItems.map((m) => [m.id, m]));
  const seriesMap = new Map(seriesList.map((s) => [s.id, s]));
  const playlistMap = new Map(playlists.map((p) => [p.id, p]));
  const adPodMap = new Map(adPods.map((p) => [p.id, p]));
  const maxDayEndSec = dayEndLimit ? Math.min(86400, timecodeToSeconds(dayEndLimit)) : 86400;
  const preserveSet = new Set(preserveExistingDateKeys);
  const forcedTemplate = forcedTemplateId
    ? templates.find((t) => t.id === forcedTemplateId) || null
    : null;

  const seriesCursors: Record<string, number> = {};
  seriesList.forEach((s) => {
    seriesCursors[s.id] = s.nextEpisodeIndex || 0;
  });

  const playlistCursors: Record<string, number> = {};
  playlists.forEach((p) => {
    playlistCursors[p.id] = 0;
  });

  const spotCursors: Record<string, number> = {};
  adPods.forEach((p) => {
    spotCursors[p.id] = 0;
  });

  const days: ScheduleDay[] = [];
  let totalBlocks = 0;
  let fixedBlocks = 0;
  let seriesEpisodesScheduled = 0;
  let playlistBlocks = 0;
  let adBreakCues = 0;
  let standaloneAdBlocks = 0;
  let skippedUnassignedDays = 0;
  let preservedExistingDays = 0;
  let skippedAdBreaks = 0;
  const skippedAdBreakDetails: string[] = [];

  for (let d = 0; d < daysCount; d++) {
    const dateKey = addDaysToDateKey(startDateKey, d);
    if (preserveSet.has(dateKey)) {
      preservedExistingDays++;
      continue;
    }

    const dayOfWeek = getDayOfWeekMonFirst(dateKey);

    const matchingTemplate = forcedTemplate
      ? forcedTemplate
      : templates.find((t) => t.daysOfWeek.includes(dayOfWeek)) ||
        (skipUnassignedDays ? null : templates[0] || null);

    if (!matchingTemplate) {
      skippedUnassignedDays++;
      continue;
    }

    const blocks: ScheduleBlock[] = [];

    if (matchingTemplate) {
      const sortedSlots = [...matchingTemplate.slots]
        .filter(
          (slot) =>
            Boolean(slot.refId) &&
            (!slot.daysOfWeek ||
              slot.daysOfWeek.length === 0 ||
              slot.daysOfWeek.includes(dayOfWeek))
        )
        .sort((a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime));

      for (let i = 0; i < sortedSlots.length; i++) {
        const slot = sortedSlots[i];
        const slotStartSec = timecodeToSeconds(slot.startTime);
        if (slotStartSec >= maxDayEndSec) continue;

        const nextSlot = sortedSlots[i + 1];
        const nextSlotStartSec = nextSlot
          ? Math.min(maxDayEndSec, timecodeToSeconds(nextSlot.startTime))
          : maxDayEndSec;

        const allowManualMidRoll =
          slot.adBreakIntervalMin > 0 || Boolean(slot.adPodId);

        const v3Prefs = loadV3Settings();
        if (slot.type === 'fixed_media') {
          const media = mediaMap.get(slot.refId);
          if (media) {
            const effDur = getEffectiveTrimmedDuration(
              media.durationSec,
              getMediaTrim(media.id, v3Prefs)
            );
            const allowInterrupt = allowManualMidRoll ? media.allowAdInterrupt : false;
            const adBreaks = buildAdBreaks(
              effDur,
              slot.adPodId,
              slot.adBreakIntervalMin,
              allowInterrupt,
              slot.spotsPerBreak
            );
            blocks.push({
              id: generateId('blk'),
              startTime: secondsToTimecode(slotStartSec),
              durationSec: effDur,
              title: media.title,
              subtitle: slot.isFixedTime ? 'Emisión en horario fijo' : 'Programa programado',
              category: media.category,
              sourceType: 'media',
              isFixedTime: slot.isFixedTime,
              filePath: media.filePath,
              vmixInputName: media.vmixInputName,
              mediaId: media.id,
              allowAdInterrupt: allowInterrupt,
              adCueEstimated: adBreaks.length > 0 && slot.adBreakIntervalMin > 0,
              adBreaks,
            });
            if (slot.isFixedTime) fixedBlocks++;
            adBreakCues += adBreaks.length;
          }
        } else if (slot.type === 'series') {
          const series = seriesMap.get(slot.refId);
          if (series && series.episodes.length > 0) {
            const orderedEps = sortSeriesEpisodes(series.episodes);
            const cursor = seriesCursors[series.id] ?? 0;
            const epIdx = cursor % orderedEps.length;
            const ep = orderedEps[epIdx];
            seriesCursors[series.id] = cursor + 1;
            const effEpDur = getEffectiveTrimmedDuration(
              ep.durationSec,
              getEpisodeTrim(series.id, ep.id, v3Prefs)
            );

            const adBreaks = buildAdBreaks(
              effEpDur,
              slot.adPodId,
              slot.adBreakIntervalMin,
              allowManualMidRoll,
              slot.spotsPerBreak
            );

            blocks.push({
              id: generateId('blk'),
              startTime: secondsToTimecode(slotStartSec),
              durationSec: effEpDur,
              title: series.title,
              subtitle: `T${ep.season}·E${String(ep.episodeNumber).padStart(2, '0')} — ${ep.title}`,
              category: 'program',
              sourceType: 'series_episode',
              isFixedTime: slot.isFixedTime,
              filePath: ep.filePath,
              vmixInputName: ep.vmixInputName,
              seriesId: series.id,
              episodeId: ep.id,
              episodeIndex: epIdx,
              allowAdInterrupt: allowManualMidRoll,
              adCueEstimated: adBreaks.length > 0 && slot.adBreakIntervalMin > 0,
              adBreaks,
            });
            if (slot.isFixedTime) fixedBlocks++;
            seriesEpisodesScheduled++;
            adBreakCues += adBreaks.length;
          }
        } else if (slot.type === 'playlist_rotate') {
          const playlist = playlistMap.get(slot.refId);
          if (playlist && playlist.mediaIds.length > 0) {
            const pIdx =
              playlist.mode === 'shuffle'
                ? Math.floor(Math.random() * playlist.mediaIds.length)
                : playlistCursors[playlist.id] % playlist.mediaIds.length;
            if (playlist.mode === 'sequential') {
              playlistCursors[playlist.id] = (playlistCursors[playlist.id] || 0) + 1;
            }
            const media = mediaMap.get(playlist.mediaIds[pIdx]);
            if (media) {
              const hasWindows = Boolean(matchingTemplate.adWindows?.length);
              const allowInterrupt =
                allowManualMidRoll || (hasWindows && media.category === 'movie')
                  ? media.allowAdInterrupt
                  : false;
              const effRotDur = getEffectiveTrimmedDuration(
                media.durationSec,
                getMediaTrim(media.id, v3Prefs)
              );
              const adBreaks = buildAdBreaks(
                effRotDur,
                slot.adPodId,
                slot.adBreakIntervalMin,
                allowInterrupt,
                slot.spotsPerBreak
              );
              blocks.push({
                id: generateId('blk'),
                startTime: secondsToTimecode(slotStartSec),
                durationSec: effRotDur,
                title: media.title,
                subtitle: `Rotación · ${playlist.name}`,
                category: media.category,
                sourceType: 'playlist_item',
                isFixedTime: slot.isFixedTime,
                filePath: media.filePath,
                vmixInputName: media.vmixInputName,
                mediaId: media.id,
                playlistId: playlist.id,
                allowAdInterrupt: allowInterrupt,
                adCueEstimated: adBreaks.length > 0 && slot.adBreakIntervalMin > 0,
                adBreaks,
              });
              if (slot.isFixedTime) fixedBlocks++;
              playlistBlocks++;
              adBreakCues += adBreaks.length;
            }
          }
        } else if (slot.type === 'playlist') {
          const playlist = playlistMap.get(slot.refId);
          if (playlist && playlist.mediaIds.length > 0) {
            const endWindowSec = slot.endTime
              ? Math.min(timecodeToSeconds(slot.endTime), nextSlotStartSec, maxDayEndSec)
              : Math.min(nextSlotStartSec, maxDayEndSec);
            let cursorSec = slotStartSec;
            let firstItem = true;
            let secSinceLastAd = 0;
            const adIntervalSec =
              slot.adPodId && slot.adBreakIntervalMin > 0 ? slot.adBreakIntervalMin * 60 : 0;

            let guard = 0;
            while (cursorSec < endWindowSec - 3 && guard < 200) {
              guard++;
              const pIdx =
                playlist.mode === 'shuffle'
                  ? Math.floor(Math.random() * playlist.mediaIds.length)
                  : playlistCursors[playlist.id] % playlist.mediaIds.length;
              if (playlist.mode === 'sequential') {
                playlistCursors[playlist.id] = (playlistCursors[playlist.id] || 0) + 1;
              }
              const mId = playlist.mediaIds[pIdx];
              const media = mediaMap.get(mId);
              if (!media) break;

              const remainingSec = endWindowSec - cursorSec;
              const clippedDuration =
                playlist.cutMode === 'hard_cut' && media.durationSec > remainingSec
                  ? Math.max(3, remainingSec)
                  : media.durationSec;

              const adBreaks =
                media.durationSec > 180 && adIntervalSec > 0
                  ? buildAdBreaks(
                      clippedDuration,
                      slot.adPodId,
                      slot.adBreakIntervalMin,
                      media.allowAdInterrupt,
                      slot.spotsPerBreak
                    )
                  : [];

              // For short clips/music videos (< 10 min), attach a cue at end if interval reached
              if (
                adBreaks.length === 0 &&
                adIntervalSec > 0 &&
                slot.adPodId &&
                secSinceLastAd + clippedDuration >= adIntervalSec &&
                clippedDuration >= 20 &&
                remainingSec - clippedDuration > 30
              ) {
                adBreaks.push({
                  id: generateId('cue'),
                  offsetSec: Math.max(5, clippedDuration - 5),
                  adPodId: slot.adPodId,
                  ...(slot.spotsPerBreak && slot.spotsPerBreak > 0
                    ? { maxSpots: slot.spotsPerBreak }
                    : {}),
                  triggered: false,
                });
                secSinceLastAd = 0;
              } else {
                secSinceLastAd += clippedDuration;
              }

              blocks.push({
                id: generateId('blk'),
                startTime: secondsToTimecode(cursorSec),
                durationSec: clippedDuration,
                title: media.title,
                subtitle: `Playlist: ${playlist.name}`,
                category: media.category,
                sourceType: 'playlist_item',
                isFixedTime: firstItem ? slot.isFixedTime : false,
                filePath: media.filePath,
                vmixInputName: media.vmixInputName,
                mediaId: media.id,
                playlistId: playlist.id,
                allowAdInterrupt: media.allowAdInterrupt,
                adBreaks,
              });

              if (firstItem && slot.isFixedTime) fixedBlocks++;
              firstItem = false;
              playlistBlocks++;
              adBreakCues += adBreaks.length;
              cursorSec += clippedDuration;

              if (playlist.cutMode === 'finish_current' && cursorSec >= endWindowSec) {
                break;
              }
            }
          }
        }

        // Auto-fill gap before next fixed slot (or day end) using short videos / filler playlist,
        // counting mid-roll ad break durations so filler never overlaps the next fixed block
        if (matchingTemplate.autoFillPlaylistId && blocks.length > 0) {
          const lastBlock = blocks[blocks.length - 1];
          const lastTotalDurWithAds = computeBlockTotalDurationWithAds(
            lastBlock,
            adPodMap,
            mediaMap
          );
          const lastEndSec = timecodeToSeconds(lastBlock.startTime) + lastTotalDurWithAds;
          const fillPl = playlistMap.get(matchingTemplate.autoFillPlaylistId);
          const gapTargetSec = Math.min(nextSlotStartSec, maxDayEndSec);

          if (fillPl && fillPl.mediaIds.length > 0 && gapTargetSec - lastEndSec >= 5) {
            let fillCursor = lastEndSec;
            let fillGuard = 0;
            while (fillCursor < gapTargetSec - 3 && fillGuard < 60) {
              fillGuard++;
              const available = gapTargetSec - fillCursor;
              if (available < 3) break;

              // Prefer a short clip that fits cleanly inside `available`, otherwise advance sequentially
              const startIdx = (playlistCursors[fillPl.id] || 0) % fillPl.mediaIds.length;
              let chosenMedia: MediaItem | undefined;

              for (let probe = 0; probe < fillPl.mediaIds.length; probe++) {
                const candidate = mediaMap.get(
                  fillPl.mediaIds[(startIdx + probe) % fillPl.mediaIds.length]
                );
                if (candidate && candidate.durationSec <= available) {
                  chosenMedia = candidate;
                  playlistCursors[fillPl.id] = startIdx + probe + 1;
                  break;
                }
              }

              if (!chosenMedia) {
                chosenMedia = mediaMap.get(fillPl.mediaIds[startIdx]);
                playlistCursors[fillPl.id] = startIdx + 1;
              }

              if (!chosenMedia) break;
              const dur = Math.min(chosenMedia.durationSec, available);
              if (dur < 3) break;

              blocks.push({
                id: generateId('blk'),
                startTime: secondsToTimecode(fillCursor),
                durationSec: dur,
                title: chosenMedia.title,
                subtitle: `Relleno · ${fillPl.name}`,
                category: chosenMedia.category,
                sourceType: 'filler',
                isFixedTime: false,
                filePath: chosenMedia.filePath,
                vmixInputName: chosenMedia.vmixInputName,
                mediaId: chosenMedia.id,
                playlistId: fillPl.id,
                allowAdInterrupt: false,
                adBreaks: [],
              });
              fillCursor += dur;
            }
          }
        }
      }
    }

    let dayBlocks = blocks.sort(
      (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
    );

    if (
      matchingTemplate?.adWindows &&
      matchingTemplate.adWindows.length > 0 &&
      adPods.length > 0
    ) {
      const distributed = distributeAdWindowsIntoDay(
        dayBlocks,
        matchingTemplate.adWindows,
        adPodMap,
        mediaMap,
        spotCursors,
        maxDayEndSec,
        dateKey,
        trafficConfig,
        mediaItems
      );
      dayBlocks = distributed.blocks;
      adBreakCues += distributed.addedCues;
      standaloneAdBlocks += distributed.addedStandaloneBlocks;
      skippedAdBreaks += distributed.skippedBreaks;
      skippedAdBreakDetails.push(...distributed.skippedBreakDetails);
    } else if (matchingTemplate?.adWindows && matchingTemplate.adWindows.length > 0) {
      const cnt = matchingTemplate.adWindows.reduce(
        (acc, w) => acc + Math.max(0, Math.round(w.count || 0)),
        0
      );
      skippedAdBreaks += cnt;
      if (cnt > 0) {
        skippedAdBreakDetails.push(`${dateKey}: No hay tandas publicitarias configuradas (${cnt})`);
      }
    }

    const totalDurationSec = dayBlocks.reduce((acc, b) => acc + b.durationSec, 0);
    totalBlocks += dayBlocks.length;

    days.push({
      id: dateKey,
      ownerId,
      dateKey,
      blocks: dayBlocks,
      totalDurationSec,
    });
  }

  return {
    days,
    updatedSeriesCursors: seriesCursors,
    stats: {
      totalDays: days.length,
      totalBlocks,
      fixedBlocks,
      seriesEpisodesScheduled,
      playlistBlocks,
      adBreakCues,
      standaloneAdBlocks,
      skippedUnassignedDays,
      preservedExistingDays,
      skippedAdBreaks,
      skippedAdBreakDetails: skippedAdBreakDetails.slice(0, 40),
    },
  };
}

export interface InstantDayBuildParams {
  ownerId: string;
  dateKey: string;
  startTimeSec: number;
  endTimeSec: number;
  mainMediaQueue: MediaItem[];
  fillerMediaPool: MediaItem[];
  shuffleMain?: boolean;
  shuffleFiller?: boolean;
  adPod?: AdPod;
  adCount?: number;
  adMode?: AdWindowPlacementMode;
  spotsPerBreak?: number;
  allMediaItems?: MediaItem[];
  existingDay?: ScheduleDay | null;
  preservePastBlocks?: boolean;
}

export interface InstantDayBuildResult {
  day: ScheduleDay;
  firstNewBlock: ScheduleBlock | null;
  stats: {
    mainBlocks: number;
    fillerBlocks: number;
    adBlocks: number;
    adCues: number;
  };
}

function shuffleArray<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function buildInstantDayFromNow(params: InstantDayBuildParams): InstantDayBuildResult {
  const {
    ownerId,
    dateKey,
    startTimeSec,
    endTimeSec,
    mainMediaQueue,
    fillerMediaPool,
    shuffleMain = false,
    shuffleFiller = true,
    adPod,
    adCount = 0,
    adMode = 'single_spot_rotate',
    spotsPerBreak,
    allMediaItems = [],
    existingDay = null,
    preservePastBlocks = false,
  } = params;

  const startSec = Math.max(0, Math.min(86340, Math.round(startTimeSec)));
  const endSec = Math.max(startSec + 60, Math.min(86400, Math.round(endTimeSec)));

  const pastBlocks: ScheduleBlock[] =
    preservePastBlocks && existingDay
      ? existingDay.blocks
          .filter((b) => timecodeToSeconds(b.startTime) < startSec)
          .map((b) => {
            const s = timecodeToSeconds(b.startTime);
            const maxDur = Math.max(1, startSec - s);
            return b.durationSec > maxDur ? { ...b, durationSec: maxDur } : b;
          })
      : [];

  const maxNewBlocks = Math.max(1, 240 - pastBlocks.length);
  const newBlocks: ScheduleBlock[] = [];
  let cursorSec = startSec;
  let mainBlocks = 0;
  let fillerBlocks = 0;

  const orderedMain = shuffleMain ? shuffleArray(mainMediaQueue) : [...mainMediaQueue];
  const hasDedicatedFiller = fillerMediaPool.length > 0;

  // 1. Place main program / movie / music queue starting at current time
  if (orderedMain.length > 0) {
    let idx = 0;
    let guard = 0;
    while (cursorSec < endSec - 3 && newBlocks.length < maxNewBlocks && guard < 300) {
      guard++;
      if (hasDedicatedFiller && idx >= orderedMain.length) {
        break;
      }
      const media = orderedMain[idx % orderedMain.length];
      idx++;
      const remaining = endSec - cursorSec;
      const dur = Math.min(media.durationSec, remaining);
      if (dur < 3) break;

      newBlocks.push({
        id: generateId('blk'),
        startTime: secondsToTimecode(cursorSec),
        durationSec: dur,
        title: media.title,
        subtitle: `Emisión Directa · ${media.categoryLabel || 'Catálogo'}`,
        category: media.category,
        sourceType: 'playlist_item',
        isFixedTime: false,
        filePath: media.filePath,
        vmixInputName: media.vmixInputName || 'Auto',
        mediaId: media.id,
        allowAdInterrupt: media.allowAdInterrupt,
        adBreaks: [],
      });
      cursorSec += dur;
      mainBlocks++;
    }
  }

  // 2. If main content finished before channel close, fill exact remainder using dedicated filler pool
  if (hasDedicatedFiller && cursorSec < endSec - 3 && newBlocks.length < maxNewBlocks) {
    const orderedFiller = shuffleFiller ? shuffleArray(fillerMediaPool) : [...fillerMediaPool];
    let fIdx = 0;
    let fGuard = 0;
    while (cursorSec < endSec - 3 && newBlocks.length < maxNewBlocks && fGuard < 200) {
      fGuard++;
      const remaining = endSec - cursorSec;
      let chosen: MediaItem | undefined;

      // Prefer a filler clip that fits cleanly inside remaining time
      for (let probe = 0; probe < orderedFiller.length; probe++) {
        const cand = orderedFiller[(fIdx + probe) % orderedFiller.length];
        if (cand.durationSec <= remaining) {
          chosen = cand;
          fIdx = fIdx + probe + 1;
          break;
        }
      }
      if (!chosen) {
        chosen = orderedFiller[fIdx % orderedFiller.length];
        fIdx++;
      }

      const dur = Math.min(chosen.durationSec, remaining);
      if (dur < 3) break;

      newBlocks.push({
        id: generateId('blk'),
        startTime: secondsToTimecode(cursorSec),
        durationSec: dur,
        title: chosen.title,
        subtitle: `Relleno · ${chosen.categoryLabel || 'Carpeta Relleno'}`,
        category: chosen.category,
        sourceType: 'filler',
        isFixedTime: false,
        filePath: chosen.filePath,
        vmixInputName: chosen.vmixInputName || 'Auto',
        mediaId: chosen.id,
        allowAdInterrupt: false,
        adBreaks: [],
      });
      cursorSec += dur;
      fillerBlocks++;
    }
  }

  // 3. Optionally distribute ads automatically across [startSec, endSec]
  let finalNewBlocks = newBlocks;
  let adBlocks = 0;
  let adCues = 0;
  if (adPod && adCount > 0 && finalNewBlocks.length > 0) {
    const combinedMedia = new Map<string, MediaItem>();
    [...allMediaItems, ...mainMediaQueue, ...fillerMediaPool].forEach((m) =>
      combinedMedia.set(m.id, m)
    );
    const podMap = new Map<string, AdPod>([[adPod.id, adPod]]);
    const spotCursors: Record<string, number> = { [adPod.id]: 0 };
    const winRule: AdWindowRule = {
      id: generateId('win'),
      startTime: secondsToTimecode(startSec).slice(0, 5),
      endTime: secondsToTimecode(endSec).slice(0, 5),
      adPodId: adPod.id,
      count: adCount,
      mode: adMode,
      ...(adMode === 'full_pod' && spotsPerBreak && spotsPerBreak > 0
        ? { spotsPerBreak }
        : {}),
    };
    const distributed = distributeAdWindowsIntoDay(
      finalNewBlocks,
      [winRule],
      podMap,
      combinedMedia,
      spotCursors,
      endSec
    );
    finalNewBlocks = distributed.blocks;
    adBlocks = distributed.addedStandaloneBlocks;
    adCues = distributed.addedCues;
  }

  const allBlocks = [...pastBlocks, ...finalNewBlocks].sort(
    (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
  );
  const totalDurationSec = allBlocks.reduce((acc, b) => acc + b.durationSec, 0);

  return {
    day: {
      id: dateKey,
      ownerId,
      dateKey,
      blocks: allBlocks,
      totalDurationSec,
    },
    firstNewBlock: finalNewBlocks[0] || null,
    stats: {
      mainBlocks,
      fillerBlocks,
      adBlocks,
      adCues,
    },
  };
}

export interface CustomDayTimeSlotSpec {
  id: string;
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  label: string;
  mediaPool: MediaItem[];
  shuffle: boolean;
  onEndShort: 'loop_slot' | 'use_filler';
  allowAds: boolean;
  hardCutAtEnd: boolean;
}

export interface TimedDayBuildParams {
  ownerId: string;
  dateKey: string;
  slots: CustomDayTimeSlotSpec[];
  fillerMediaPool: MediaItem[];
  fillGapsWithFiller: boolean;
  fillUntilClose: boolean;
  closeTime: string; // HH:MM e.g. 23:50
  adPod?: AdPod;
  adCount?: number;
  adMode?: AdWindowPlacementMode;
  spotsPerBreak?: number;
  allMediaItems?: MediaItem[];
}

export interface TimedDayBuildResult {
  day: ScheduleDay;
  firstBlock: ScheduleBlock | null;
  stats: {
    slotBlocks: number;
    fillerBlocks: number;
    adBlocks: number;
    adCues: number;
  };
}

export function buildTimedFolderDaySchedule(params: TimedDayBuildParams): TimedDayBuildResult {
  const {
    ownerId,
    dateKey,
    slots,
    fillerMediaPool,
    fillGapsWithFiller,
    fillUntilClose,
    closeTime,
    adPod,
    adCount = 0,
    adMode = 'single_spot_rotate',
    spotsPerBreak,
    allMediaItems = [],
  } = params;

  const sortedSlots = [...slots]
    .filter((s) => s.mediaPool.length > 0)
    .sort((a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime));

  const blocks: ScheduleBlock[] = [];
  let slotBlocks = 0;
  let fillerBlocks = 0;

  const orderedFillerPool =
    fillerMediaPool.length > 0 ? shuffleArray(fillerMediaPool) : [];
  let fillerIdx = 0;

  const appendFillerRange = (fromSec: number, toSec: number, maxBlocks: number): number => {
    if (orderedFillerPool.length === 0 || toSec - fromSec < 5) return fromSec;
    let cursor = fromSec;
    let guard = 0;
    while (cursor < toSec - 3 && blocks.length < maxBlocks && guard < 120) {
      guard++;
      const avail = toSec - cursor;
      let chosen: MediaItem | undefined;
      for (let probe = 0; probe < orderedFillerPool.length; probe++) {
        const cand = orderedFillerPool[(fillerIdx + probe) % orderedFillerPool.length];
        if (cand.durationSec <= avail) {
          chosen = cand;
          fillerIdx = fillerIdx + probe + 1;
          break;
        }
      }
      if (!chosen) {
        chosen = orderedFillerPool[fillerIdx % orderedFillerPool.length];
        fillerIdx++;
      }
      const dur = Math.min(chosen.durationSec, avail);
      if (dur < 3) break;

      blocks.push({
        id: generateId('blk'),
        startTime: secondsToTimecode(cursor),
        durationSec: dur,
        title: chosen.title,
        subtitle: `Relleno · ${chosen.categoryLabel || 'Carpeta Relleno'}`,
        category: chosen.category,
        sourceType: 'filler',
        isFixedTime: false,
        filePath: chosen.filePath,
        vmixInputName: chosen.vmixInputName || 'Auto',
        mediaId: chosen.id,
        allowAdInterrupt: false,
        adBreaks: [],
      });
      cursor += dur;
      fillerBlocks++;
    }
    return cursor;
  };

  const closeSec = Math.min(86400, Math.max(60, timecodeToSeconds(closeTime || '23:50')));
  let prevEndSec = sortedSlots.length > 0 ? timecodeToSeconds(sortedSlots[0].startTime) : 0;

  for (let i = 0; i < sortedSlots.length; i++) {
    if (blocks.length >= 245) break;
    const slot = sortedSlots[i];
    const sStartSec = Math.max(0, Math.min(86340, timecodeToSeconds(slot.startTime)));
    const nextSlot = sortedSlots[i + 1];
    const nextStartSec = nextSlot
      ? timecodeToSeconds(nextSlot.startTime)
      : closeSec;
    const rawEndSec = timecodeToSeconds(slot.endTime);
    const sEndSec = Math.min(
      86400,
      Math.max(sStartSec + 60, rawEndSec > sStartSec ? rawEndSec : nextStartSec)
    );
    const effectiveWindowEnd = nextSlot ? Math.min(sEndSec, nextStartSec) : sEndSec;

    // Fill gap before this slot if previous slot ended earlier
    if (fillGapsWithFiller && i > 0 && sStartSec - prevEndSec >= 5) {
      appendFillerRange(prevEndSec, sStartSec, 240);
    }

    const pool = slot.shuffle ? shuffleArray(slot.mediaPool) : [...slot.mediaPool];
    let pIdx = 0;
    let cursor = sStartSec;
    let firstInSlot = true;
    let guard = 0;

    while (cursor < effectiveWindowEnd - 3 && blocks.length < 245 && guard < 220) {
      guard++;
      // If we completed one pass of the folder and user chose filler when short
      if (pIdx >= pool.length && slot.onEndShort === 'use_filler' && orderedFillerPool.length > 0) {
        cursor = appendFillerRange(cursor, effectiveWindowEnd, 245);
        break;
      }

      const media = pool[pIdx % pool.length];
      pIdx++;
      const avail = effectiveWindowEnd - cursor;
      const dur = slot.hardCutAtEnd
        ? Math.min(media.durationSec, avail)
        : media.durationSec;
      if (dur < 3) break;

      blocks.push({
        id: generateId('blk'),
        startTime: secondsToTimecode(cursor),
        durationSec: dur,
        title: media.title,
        subtitle: `Tramo ${slot.startTime}–${slot.endTime} · ${slot.label}`,
        category: media.category,
        sourceType: 'playlist_item',
        isFixedTime: firstInSlot,
        filePath: media.filePath,
        vmixInputName: media.vmixInputName || 'Auto',
        mediaId: media.id,
        allowAdInterrupt: slot.allowAds ? media.allowAdInterrupt : false,
        adBreaks: [],
      });
      firstInSlot = false;
      cursor += dur;
      slotBlocks++;

      if (!slot.hardCutAtEnd && cursor >= effectiveWindowEnd) {
        break;
      }
    }

    prevEndSec = Math.max(prevEndSec, cursor);
  }

  if (fillUntilClose && prevEndSec < closeSec - 5) {
    appendFillerRange(prevEndSec, closeSec, 245);
  }

  let finalBlocks = blocks.sort(
    (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
  );
  let adBlocks = 0;
  let adCues = 0;

  if (adPod && adCount > 0 && finalBlocks.length > 0) {
    const combinedMedia = new Map<string, MediaItem>();
    [...allMediaItems, ...fillerMediaPool].forEach((m) => combinedMedia.set(m.id, m));
    sortedSlots.forEach((s) => s.mediaPool.forEach((m) => combinedMedia.set(m.id, m)));

    const firstStart = sortedSlots[0]?.startTime || '06:00';
    const lastEnd = fillUntilClose
      ? closeTime || '23:50'
      : sortedSlots[sortedSlots.length - 1]?.endTime || closeTime || '23:50';

    const podMap = new Map<string, AdPod>([[adPod.id, adPod]]);
    const spotCursors: Record<string, number> = { [adPod.id]: 0 };
    const winRule: AdWindowRule = {
      id: generateId('win'),
      startTime: firstStart,
      endTime: lastEnd,
      adPodId: adPod.id,
      count: adCount,
      mode: adMode,
      ...(adMode === 'full_pod' && spotsPerBreak && spotsPerBreak > 0
        ? { spotsPerBreak }
        : {}),
    };

    const distributed = distributeAdWindowsIntoDay(
      finalBlocks,
      [winRule],
      podMap,
      combinedMedia,
      spotCursors,
      closeSec
    );
    finalBlocks = distributed.blocks;
    adBlocks = distributed.addedStandaloneBlocks;
    adCues = distributed.addedCues;
  }

  const totalDurationSec = finalBlocks.reduce((acc, b) => acc + b.durationSec, 0);
  return {
    day: {
      id: dateKey,
      ownerId,
      dateKey,
      blocks: finalBlocks,
      totalDurationSec,
    },
    firstBlock: finalBlocks[0] || null,
    stats: {
      slotBlocks,
      fillerBlocks,
      adBlocks,
      adCues,
    },
  };
}

