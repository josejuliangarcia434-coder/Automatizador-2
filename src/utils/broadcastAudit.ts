import { AdPod, MediaItem, ScheduleBlock, ScheduleDay } from '../types/broadcast';
import {
  computeBlockTotalDurationWithAds,
  generateId,
  secondsToTimecode,
  timecodeToSeconds,
} from './timecode';
import { TrafficConfig } from './trafficConfig';
import { getBlockTrim, getEffectiveTrimmedDuration, loadV3Settings } from './v3WorkspacePrefs';

function getTrimmedBlockTotalSec(
  blk: ScheduleBlock,
  adPodMap: Map<string, AdPod>,
  mediaMap: Map<string, MediaItem>
): number {
  const v3 = loadV3Settings();
  const baseDur =
    blk.sourceType === 'live'
      ? Math.max(1, blk.durationSec || 1)
      : getEffectiveTrimmedDuration(blk.durationSec, getBlockTrim(blk, v3));
  return computeBlockTotalDurationWithAds({ ...blk, durationSec: baseDur }, adPodMap, mediaMap);
}

export interface BroadcastDaypart {
  id: string;
  label: string;
  startSec: number;
  endSec: number;
  roleHint: string;
}

export const TV_DAYPARTS: BroadcastDaypart[] = [
  {
    id: 'madrugada',
    label: 'Madrugada',
    startSec: 0,
    endSec: 6 * 3600,
    roleHint: 'Repeticiones, adoración y música suave',
  },
  {
    id: 'manana',
    label: 'Mañana',
    startSec: 6 * 3600,
    endSec: 12 * 3600,
    roleHint: 'Laudes, infantil, revista matutina',
  },
  {
    id: 'mediodia',
    label: 'Mediodía',
    startSec: 12 * 3600,
    endSec: 15 * 3600,
    roleHint: 'Ángelus / Sexta, noticias, música',
  },
  {
    id: 'tarde',
    label: 'Tarde',
    startSec: 15 * 3600,
    endSec: 19 * 3600,
    roleHint: 'Cine tarde, coronilla, series',
  },
  {
    id: 'prime',
    label: 'Prime Time',
    startSec: 19 * 3600,
    endSec: 22 * 3600,
    roleHint: 'Estrenos, series estelares, prédica',
  },
  {
    id: 'nocturno',
    label: 'Nocturno',
    startSec: 22 * 3600,
    endSec: 24 * 3600,
    roleHint: 'Película nocturna y completas',
  },
];

export interface DaypartAuditRow {
  daypart: BroadcastDaypart;
  coveredSec: number;
  totalSec: number;
  coveragePct: number;
  gapSec: number;
  blockCount: number;
  adMinutes: number;
}

export interface ScheduleGap {
  afterBlockId: string;
  beforeBlockId: string;
  startSec: number;
  endSec: number;
  durationSec: number;
}

export interface ScheduleOverlap {
  firstBlockId: string;
  secondBlockId: string;
  firstTitle: string;
  secondTitle: string;
  overlapSec: number;
  atSec: number;
}

export interface HourlyAdLoad {
  hour: number;
  adSec: number;
  adMinutes: number;
  exceedsLimit: boolean;
}

export interface ScheduleAudit247 {
  totalScheduledSec: number;
  coverage24hPct: number;
  fixedAnchorCount: number;
  liveBlockCount: number;
  gapCount: number;
  totalGapSec: number;
  gaps: ScheduleGap[];
  overlapCount: number;
  overlaps: ScheduleOverlap[];
  repeatedBackToBack: { blockId: string; title: string; startTime: string }[];
  dayparts: DaypartAuditRow[];
  hourlyAds: HourlyAdLoad[];
  overLimitHours: number[];
  healthScore: number;
}

function estimateAdSecondsForBlock(
  blk: ScheduleBlock,
  adPodMap: Map<string, AdPod>,
  mediaMap: Map<string, MediaItem>
): number {
  if (blk.category === 'ad') return Math.max(0, blk.durationSec);
  let total = 0;
  for (const cue of blk.adBreaks || []) {
    if (cue.resolvedSpotIds && cue.resolvedSpotIds.length > 0) {
      total += cue.resolvedSpotIds.reduce((s, id) => s + (mediaMap.get(id)?.durationSec || 30), 0);
      continue;
    }
    const pod = adPodMap.get(cue.adPodId);
    if (!pod) continue;
    if (pod.introMediaId) total += mediaMap.get(pod.introMediaId)?.durationSec || 0;
    const spots = cue.maxSpots && cue.maxSpots > 0 ? pod.spotIds.slice(0, cue.maxSpots) : pod.spotIds;
    spots.forEach((id) => {
      total += mediaMap.get(id)?.durationSec || 0;
    });
    if (pod.outroMediaId) total += mediaMap.get(pod.outroMediaId)?.durationSec || 0;
  }
  return total;
}

export function auditScheduleDay247(
  day: ScheduleDay,
  adPods: AdPod[],
  mediaItems: MediaItem[],
  trafficConfig: TrafficConfig
): ScheduleAudit247 {
  const adPodMap = new Map(adPods.map((p) => [p.id, p]));
  const mediaMap = new Map(mediaItems.map((m) => [m.id, m]));

  const sorted = [...day.blocks].sort(
    (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
  );

  const intervals: { start: number; end: number; block: ScheduleBlock }[] = sorted.map((blk) => {
    const start = Math.max(0, timecodeToSeconds(blk.startTime));
    const dur = Math.max(1, getTrimmedBlockTotalSec(blk, adPodMap, mediaMap));
    return { start, end: start + dur, block: blk };
  });

  const gaps: ScheduleGap[] = [];
  const overlaps: ScheduleOverlap[] = [];
  const repeatedBackToBack: { blockId: string; title: string; startTime: string }[] = [];

  for (let i = 0; i < intervals.length - 1; i++) {
    const cur = intervals[i];
    const nxt = intervals[i + 1];
    const diff = nxt.start - cur.end;
    if (diff > 10) {
      gaps.push({
        afterBlockId: cur.block.id,
        beforeBlockId: nxt.block.id,
        startSec: cur.end,
        endSec: nxt.start,
        durationSec: diff,
      });
    } else if (diff < -2) {
      overlaps.push({
        firstBlockId: cur.block.id,
        secondBlockId: nxt.block.id,
        firstTitle: cur.block.title,
        secondTitle: nxt.block.title,
        overlapSec: Math.abs(diff),
        atSec: nxt.start,
      });
    }
    if (
      cur.block.title.trim().toLowerCase() === nxt.block.title.trim().toLowerCase() &&
      cur.block.category !== 'ad' &&
      cur.block.sourceType !== 'filler'
    ) {
      repeatedBackToBack.push({
        blockId: nxt.block.id,
        title: nxt.block.title,
        startTime: nxt.block.startTime,
      });
    }
  }

  // Hourly commercial load
  const hourlyAdSec = new Array<number>(24).fill(0);
  for (const iv of intervals) {
    const adSec = estimateAdSecondsForBlock(iv.block, adPodMap, mediaMap);
    if (adSec <= 0) continue;
    if (iv.block.category === 'ad') {
      const h = Math.min(23, Math.floor(iv.start / 3600));
      hourlyAdSec[h] += adSec;
    } else {
      const cueCount = Math.max(1, iv.block.adBreaks.length);
      const perCue = adSec / cueCount;
      for (const cue of iv.block.adBreaks) {
        const h = Math.min(23, Math.floor((iv.start + cue.offsetSec) / 3600));
        hourlyAdSec[h] += perCue;
      }
    }
  }

  const hourlyAds: HourlyAdLoad[] = hourlyAdSec.map((adSec, hour) => {
    const adMinutes = Number((adSec / 60).toFixed(1));
    return {
      hour,
      adSec: Math.round(adSec),
      adMinutes,
      exceedsLimit: adMinutes > trafficConfig.maxCommercialMinPerHour,
    };
  });

  const overLimitHours = hourlyAds.filter((h) => h.exceedsLimit).map((h) => h.hour);

  // Daypart coverage
  const dayparts: DaypartAuditRow[] = TV_DAYPARTS.map((dp) => {
    const totalSec = dp.endSec - dp.startSec;
    // Merge overlapping intervals clipped to daypart
    const clipped = intervals
      .map((iv) => [Math.max(dp.startSec, iv.start), Math.min(dp.endSec, iv.end)] as [number, number])
      .filter(([s, e]) => e > s)
      .sort((a, b) => a[0] - b[0]);

    let coveredSec = 0;
    let lastEnd = -1;
    for (const [s, e] of clipped) {
      if (s > lastEnd) {
        coveredSec += e - s;
        lastEnd = e;
      } else if (e > lastEnd) {
        coveredSec += e - lastEnd;
        lastEnd = e;
      }
    }

    const blockCount = intervals.filter((iv) => iv.start >= dp.startSec && iv.start < dp.endSec).length;
    const startH = Math.floor(dp.startSec / 3600);
    const endH = Math.floor(dp.endSec / 3600);
    let dpAdSec = 0;
    for (let h = startH; h < endH; h++) {
      dpAdSec += hourlyAdSec[h] || 0;
    }

    return {
      daypart: dp,
      coveredSec,
      totalSec,
      coveragePct: Math.min(100, Math.round((coveredSec / Math.max(1, totalSec)) * 100)),
      gapSec: Math.max(0, totalSec - coveredSec),
      blockCount,
      adMinutes: Number((dpAdSec / 60).toFixed(1)),
    };
  });

  const totalScheduledSec = dayparts.reduce((acc, d) => acc + d.coveredSec, 0);
  const coverage24hPct = Math.min(100, Math.round((totalScheduledSec / 86400) * 100));
  const totalGapSec = gaps.reduce((acc, g) => acc + g.durationSec, 0);
  const fixedAnchorCount = sorted.filter((b) => b.isFixedTime).length;
  const liveBlockCount = sorted.filter((b) => b.sourceType === 'live').length;

  // Broadcast health score (0-100)
  let score = 100;
  score -= Math.min(35, gaps.length * 5);
  score -= Math.min(25, overlaps.length * 8);
  score -= Math.min(15, repeatedBackToBack.length * 5);
  score -= Math.min(15, overLimitHours.length * 5);
  if (coverage24hPct < 50) score -= 10;
  if (fixedAnchorCount === 0 && sorted.length > 0) score -= 5;
  score = Math.max(0, Math.min(100, Math.round(score)));

  return {
    totalScheduledSec,
    coverage24hPct,
    fixedAnchorCount,
    liveBlockCount,
    gapCount: gaps.length,
    totalGapSec,
    gaps,
    overlapCount: overlaps.length,
    overlaps,
    repeatedBackToBack,
    dayparts,
    hourlyAds,
    overLimitHours,
    healthScore: score,
  };
}

/**
 * Fills dead-air gaps (> minGapSec) using a pool of fillers/bumpers/station IDs.
 */
export function fillScheduleGapsWithPool(params: {
  day: ScheduleDay;
  fillerPoolIds: string[];
  stationIdentId: string;
  adPods: AdPod[];
  mediaItems: MediaItem[];
  minGapSec?: number;
}): { updatedDay: ScheduleDay; filledBlocksCount: number; filledSeconds: number } {
  const { day, fillerPoolIds, stationIdentId, adPods, mediaItems, minGapSec = 10 } = params;
  const mediaMap = new Map(mediaItems.map((m) => [m.id, m]));
  const adPodMap = new Map(adPods.map((p) => [p.id, p]));

  const pool: MediaItem[] = [];
  if (stationIdentId && mediaMap.get(stationIdentId)) {
    pool.push(mediaMap.get(stationIdentId)!);
  }
  for (const id of fillerPoolIds) {
    const m = mediaMap.get(id);
    if (m && !pool.some((p) => p.id === m.id)) pool.push(m);
  }
  if (pool.length === 0) {
    // Fallback to any bumper items in catalog
    mediaItems.filter((m) => m.category === 'bumper').forEach((m) => pool.push(m));
  }
  if (pool.length === 0) {
    return { updatedDay: day, filledBlocksCount: 0, filledSeconds: 0 };
  }

  const sorted = [...day.blocks].sort(
    (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
  );
  const newBlocks: ScheduleBlock[] = [];
  let filledBlocksCount = 0;
  let filledSeconds = 0;
  let cursorIdx = 0;

  for (let i = 0; i < sorted.length; i++) {
    const cur = sorted[i];
    newBlocks.push(cur);
    if (i >= sorted.length - 1) continue;

    const curStart = timecodeToSeconds(cur.startTime);
    const curEnd = curStart + Math.max(1, getTrimmedBlockTotalSec(cur, adPodMap, mediaMap));
    const nxtStart = timecodeToSeconds(sorted[i + 1].startTime);
    let gap = nxtStart - curEnd;
    let fillCursorSec = curEnd;

    let guard = 0;
    while (gap >= minGapSec && guard < 12) {
      guard += 1;
      // Pick best fitting clip <= gap + 2s, otherwise shortest available
      const fitting = pool.filter((p) => p.durationSec <= gap + 2);
      const picked =
        fitting.length > 0
          ? fitting[cursorIdx % fitting.length]
          : [...pool].sort((a, b) => a.durationSec - b.durationSec)[0];
      cursorIdx += 1;

      const useDur = Math.min(gap, Math.max(1, picked.durationSec));
      if (useDur < 5) break;

      newBlocks.push({
        id: generateId('blk'),
        startTime: secondsToTimecode(fillCursorSec),
        durationSec: useDur,
        title: picked.title,
        subtitle: picked.id === stationIdentId ? 'ID de Estación (Auto-relleno)' : 'Relleno automático de hueco',
        category: picked.category,
        sourceType: 'filler',
        isFixedTime: false,
        filePath: picked.filePath,
        vmixInputName: picked.vmixInputName,
        mediaId: picked.id,
        allowAdInterrupt: false,
        adBreaks: [],
      });
      fillCursorSec += useDur;
      gap -= useDur;
      filledBlocksCount += 1;
      filledSeconds += useDur;
    }
  }

  return {
    updatedDay: {
      ...day,
      blocks: newBlocks,
      totalDurationSec: newBlocks.reduce((acc, b) => acc + b.durationSec, 0),
    },
    filledBlocksCount,
    filledSeconds,
  };
}

/**
 * Injects Top-of-Hour (:00) Station ID bumpers right before/at the start of each scheduled hour.
 */
export function injectTopOfHourIdents(params: {
  day: ScheduleDay;
  stationIdentId: string;
  mediaItems: MediaItem[];
}): { updatedDay: ScheduleDay; addedCount: number } {
  const { day, stationIdentId, mediaItems } = params;
  const ident = mediaItems.find((m) => m.id === stationIdentId);
  if (!ident) return { updatedDay: day, addedCount: 0 };

  const sorted = [...day.blocks].sort(
    (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
  );
  if (sorted.length === 0) return { updatedDay: day, addedCount: 0 };

  const firstHour = Math.floor(timecodeToSeconds(sorted[0].startTime) / 3600);
  const lastHour = Math.floor(timecodeToSeconds(sorted[sorted.length - 1].startTime) / 3600);

  const existingIdentHours = new Set(
    sorted
      .filter((b) => b.mediaId === ident.id || b.subtitle.toLowerCase().includes('top of hour'))
      .map((b) => Math.floor((timecodeToSeconds(b.startTime) + 120) / 3600))
  );

  const working = sorted.map((b) => ({ ...b }));
  const toAdd: ScheduleBlock[] = [];
  const identDur = Math.max(5, Math.min(ident.durationSec || 10, 30));

  for (let h = firstHour; h <= lastHour; h++) {
    if (existingIdentHours.has(h)) continue;
    const targetSec = h * 3600;
    const startSec = Math.max(0, targetSec - identDur);

    // Skip if a live or fixed block overlaps the ident slot (never cut fixed/live anchors)
    const blocked = working.some((b) => {
      const bStart = timecodeToSeconds(b.startTime);
      const bEnd = bStart + b.durationSec;
      const overlaps = bStart < targetSec && bEnd > startSec;
      if (!overlaps) return false;
      return b.sourceType === 'live' || b.isFixedTime;
    });
    if (blocked) continue;

    // Trim any non-fixed preceding block that bleeds into [startSec, targetSec] so there is zero overlap
    let skippedDueToShort = false;
    for (let i = 0; i < working.length; i++) {
      const b = working[i];
      const bStart = timecodeToSeconds(b.startTime);
      const bEnd = bStart + b.durationSec;
      if (bStart < targetSec && bEnd > startSec) {
        if (bStart >= startSec) {
          skippedDueToShort = true;
          break;
        }
        const trimmedDur = startSec - bStart;
        if (trimmedDur < 15) {
          skippedDueToShort = true;
          break;
        }
        working[i] = { ...b, durationSec: trimmedDur };
      }
    }
    if (skippedDueToShort) continue;

    toAdd.push({
      id: generateId('blk'),
      startTime: secondsToTimecode(startSec),
      durationSec: identDur,
      title: ident.title,
      subtitle: 'ID de Estación (Top of Hour :00)',
      category: 'bumper',
      sourceType: 'filler',
      isFixedTime: false,
      filePath: ident.filePath,
      vmixInputName: ident.vmixInputName,
      mediaId: ident.id,
      allowAdInterrupt: false,
      adBreaks: [],
    });
  }

  if (toAdd.length === 0) return { updatedDay: day, addedCount: 0 };

  const merged = [...working, ...toAdd].sort(
    (a, b) => timecodeToSeconds(a.startTime) - timecodeToSeconds(b.startTime)
  );
  return {
    updatedDay: {
      ...day,
      blocks: merged,
      totalDurationSec: merged.reduce((acc, b) => acc + b.durationSec, 0),
    },
    addedCount: toAdd.length,
  };
}

export interface ClockWheelSlot {
  minuteStart: number;
  minuteEnd: number;
  label: string;
  kind: 'ident' | 'content' | 'ads' | 'promo';
}

export const STANDARD_CLOCK_WHEEL: ClockWheelSlot[] = [
  { minuteStart: 0, minuteEnd: 1, label: 'ID de Estación :00', kind: 'ident' },
  { minuteStart: 1, minuteEnd: 15, label: 'Bloque A (Programa)', kind: 'content' },
  { minuteStart: 15, minuteEnd: 18, label: 'Corte Comercial 1', kind: 'ads' },
  { minuteStart: 18, minuteEnd: 30, label: 'Bloque B (Continuación)', kind: 'content' },
  { minuteStart: 30, minuteEnd: 32, label: 'Corte Comercial 2 / Promo', kind: 'ads' },
  { minuteStart: 32, minuteEnd: 45, label: 'Bloque C (Programa)', kind: 'content' },
  { minuteStart: 45, minuteEnd: 48, label: 'Corte Comercial 3', kind: 'ads' },
  { minuteStart: 48, minuteEnd: 59, label: 'Bloque D / Cierre', kind: 'content' },
  { minuteStart: 59, minuteEnd: 60, label: 'Promo / Avance', kind: 'promo' },
];
