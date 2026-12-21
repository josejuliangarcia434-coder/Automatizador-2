export function pad2(n: number): string {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

export function secondsToTimecode(totalSeconds: number, showFrames = false): string {
  const safe = Math.max(0, totalSeconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  if (!showFrames) {
    return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}`;
  }
  const frames = Math.floor((safe - Math.floor(safe)) * 30);
  return `${pad2(hrs)}:${pad2(mins)}:${pad2(secs)}:${pad2(frames)}`;
}

export function formatDurationCompact(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}h ${pad2(mins)}m ${pad2(secs)}s`;
  }
  if (mins > 0) {
    return `${mins}m ${pad2(secs)}s`;
  }
  return `${secs}s`;
}

export function timecodeToSeconds(tc: string): number {
  const parts = tc.trim().split(':').map((p) => Number(p) || 0);
  if (parts.length === 2) {
    return parts[0] * 3600 + parts[1] * 60;
  }
  if (parts.length >= 3) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return 0;
}

export function normalizeHHMMSS(tc: string): string {
  const secs = timecodeToSeconds(tc) % 86400;
  return secondsToTimecode(secs, false);
}

export function getDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  return `${y}-${m}-${d}`;
}

export function parseDateKey(dateKey: string): Date {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
}

export function addDaysToDateKey(dateKey: string, days: number): string {
  const dt = parseDateKey(dateKey);
  dt.setDate(dt.getDate() + days);
  return getDateKey(dt);
}

export function clampBroadcastDayStartHour(hour: number | undefined): number {
  const n = Number(hour);
  if (!Number.isFinite(n)) return 5;
  return Math.max(0, Math.min(8, Math.round(n)));
}

/**
 * Returns the broadcast day key (YYYY-MM-DD) for a given wall-clock Date.
 * Example: with startHour = 5, 02:30 on Dec 22 belongs to broadcast day Dec 21.
 */
export function getBroadcastDateKey(date: Date, startHour = 0): string {
  const safeHour = clampBroadcastDayStartHour(startHour);
  if (safeHour <= 0) return getDateKey(date);
  const shifted = new Date(date.getTime() - safeHour * 3600 * 1000);
  return getDateKey(shifted);
}

/**
 * Converts a wall-clock second-of-day (0..86399) into seconds elapsed since
 * the broadcast day start hour (0..86399).
 */
export function toBroadcastOffsetSec(wallSeconds: number, startHour = 0): number {
  const safeHour = clampBroadcastDayStartHour(startHour);
  const norm = ((wallSeconds % 86400) + 86400) % 86400;
  return (norm - safeHour * 3600 + 86400) % 86400;
}

// 0 = Lunes .. 6 = Domingo
export function getDayOfWeekMonFirst(dateKey: string): number {
  const jsDay = parseDateKey(dateKey).getDay(); // 0 = Sun .. 6 = Sat
  return jsDay === 0 ? 6 : jsDay - 1;
}

export const DAY_NAMES_SHORT = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
export const DAY_NAMES_FULL = [
  'Lunes',
  'Martes',
  'Miércoles',
  'Jueves',
  'Viernes',
  'Sábado',
  'Domingo',
];

export function formatDateSpanish(dateKey: string): string {
  const dt = parseDateKey(dateKey);
  const dayIdx = getDayOfWeekMonFirst(dateKey);
  const months = [
    'ene',
    'feb',
    'mar',
    'abr',
    'may',
    'jun',
    'jul',
    'ago',
    'sep',
    'oct',
    'nov',
    'dic',
  ];
  return `${DAY_NAMES_FULL[dayIdx]}, ${dt.getDate()} ${months[dt.getMonth()]} ${dt.getFullYear()}`;
}

export function generateId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function listDateKeysInRange(startDateKey: string, endDateKey: string, maxDays = 90): string[] {
  if (!startDateKey || !endDateKey) return [];
  const start = startDateKey <= endDateKey ? startDateKey : endDateKey;
  const end = startDateKey <= endDateKey ? endDateKey : startDateKey;
  const result: string[] = [];
  let cursor = start;
  while (cursor <= end && result.length < maxDays) {
    result.push(cursor);
    cursor = addDaysToDateKey(cursor, 1);
  }
  return result;
}

export function computeAdPodDurationSec(
  pod: { introMediaId: string; outMediaId?: string; outroMediaId: string; spotIds: string[] } | undefined,
  mediaMap: Map<string, { durationSec: number }>,
  maxSpots?: number
): number {
  if (!pod) return 0;
  let total = 0;
  if (pod.introMediaId) total += mediaMap.get(pod.introMediaId)?.durationSec || 0;
  const spotCount = pod.spotIds.length;
  if (spotCount > 0) {
    const allSpotsDur = pod.spotIds.reduce(
      (acc, spotId) => acc + (mediaMap.get(spotId)?.durationSec || 0),
      0
    );
    if (maxSpots && maxSpots > 0 && maxSpots < spotCount) {
      total += Math.round((allSpotsDur / spotCount) * maxSpots);
    } else {
      total += allSpotsDur;
    }
  }
  if (pod.outroMediaId) total += mediaMap.get(pod.outroMediaId)?.durationSec || 0;
  return total;
}

export function computeBlockTotalDurationWithAds(
  block: {
    durationSec: number;
    allowAdInterrupt: boolean;
    adBreaks: { adPodId: string; maxSpots?: number }[];
  },
  adPodMap: Map<string, { introMediaId: string; outroMediaId: string; spotIds: string[] }>,
  mediaMap: Map<string, { durationSec: number }>
): number {
  let total = Math.max(0, block.durationSec || 0);
  if (block.allowAdInterrupt && Array.isArray(block.adBreaks)) {
    for (const cue of block.adBreaks) {
      total += computeAdPodDurationSec(adPodMap.get(cue.adPodId), mediaMap, cue.maxSpots);
    }
  }
  return total;
}

export function computeBlockEndTimeWithAds(
  block: {
    startTime: string;
    durationSec: number;
    allowAdInterrupt: boolean;
    adBreaks: { adPodId: string; maxSpots?: number }[];
  },
  adPodMap: Map<string, { introMediaId: string; outroMediaId: string; spotIds: string[] }>,
  mediaMap: Map<string, { durationSec: number }>
): string {
  const startSec = timecodeToSeconds(block.startTime);
  const totalSec = computeBlockTotalDurationWithAds(block, adPodMap, mediaMap);
  return secondsToTimecode((startSec + totalSec) % 86400);
}

