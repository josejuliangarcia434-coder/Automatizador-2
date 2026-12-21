import { AdPod, AsRunLogEntry, MediaItem } from '../types/broadcast';

export type TrafficRotationMode = 'round_robin' | 'least_played' | 'weighted_separated';

export interface SpotTrafficRule {
  mediaId: string;
  advertiser: string;
  sector: string; // e.g., 'Alimentos', 'Salud', 'Eventos Parroquiales', 'Educación', 'Librería'
  flightStart?: string; // YYYY-MM-DD (inclusive)
  flightEnd?: string; // YYYY-MM-DD (inclusive)
  maxPlaysPerDay?: number; // 0 or undefined = unlimited
  weight?: number; // 1..5 priority
  isHousePromo?: boolean;
}

export interface TrafficConfig {
  rotationMode: TrafficRotationMode;
  enforceCompetitiveSeparation: boolean;
  targetPodDurationSec: number; // 0 = no fixed target (only count-based)
  topUpFillerIds: string[]; // House promos / bumpers used to pad break to target duration
  stationIdentId: string; // Station ID / Identidad de canal for Top-of-Hour (:00)
  maxCommercialMinPerHour: number; // Broadcast compliance limit e.g. 12 min/h
  defaultSpotsPerBreak: number; // Default spots count when break doesn't override (0 = all)
  spotRules: Record<string, SpotTrafficRule>;
}

export const TRAFFIC_CONFIG_STORAGE_KEY = 'canalflow_traffic_config_v1';

export const DEFAULT_TRAFFIC_SECTORS: string[] = [
  'General',
  'Parroquia / Eventos',
  'Librería / Medios',
  'Alimentos',
  'Salud / Farmacia',
  'Educación',
  'Comercio Local',
  'Servicios',
  'Donaciones / Campañas',
  'Institucional',
];

export const DEFAULT_TRAFFIC_CONFIG: TrafficConfig = {
  rotationMode: 'least_played',
  enforceCompetitiveSeparation: true,
  targetPodDurationSec: 0,
  topUpFillerIds: [],
  stationIdentId: '',
  maxCommercialMinPerHour: 12,
  defaultSpotsPerBreak: 2,
  spotRules: {},
};

export function loadTrafficConfig(): TrafficConfig {
  try {
    const raw = localStorage.getItem(TRAFFIC_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_TRAFFIC_CONFIG, spotRules: {}, topUpFillerIds: [] };
    const parsed = JSON.parse(raw) as Partial<TrafficConfig>;
    return {
      rotationMode:
        parsed.rotationMode === 'round_robin' ||
        parsed.rotationMode === 'least_played' ||
        parsed.rotationMode === 'weighted_separated'
          ? parsed.rotationMode
          : DEFAULT_TRAFFIC_CONFIG.rotationMode,
      enforceCompetitiveSeparation:
        typeof parsed.enforceCompetitiveSeparation === 'boolean'
          ? parsed.enforceCompetitiveSeparation
          : DEFAULT_TRAFFIC_CONFIG.enforceCompetitiveSeparation,
      targetPodDurationSec: Math.max(
        0,
        Math.min(600, Math.round(Number(parsed.targetPodDurationSec) || 0))
      ),
      topUpFillerIds: Array.isArray(parsed.topUpFillerIds)
        ? parsed.topUpFillerIds.filter((id): id is string => typeof id === 'string')
        : [],
      stationIdentId: typeof parsed.stationIdentId === 'string' ? parsed.stationIdentId : '',
      maxCommercialMinPerHour: Math.max(
        1,
        Math.min(30, Math.round(Number(parsed.maxCommercialMinPerHour) || 12))
      ),
      defaultSpotsPerBreak: Math.max(
        0,
        Math.min(
          30,
          Math.round(
            Number.isFinite(Number(parsed.defaultSpotsPerBreak))
              ? Number(parsed.defaultSpotsPerBreak)
              : DEFAULT_TRAFFIC_CONFIG.defaultSpotsPerBreak
          )
        )
      ),
      spotRules:
        parsed.spotRules && typeof parsed.spotRules === 'object' ? parsed.spotRules : {},
    };
  } catch {
    return { ...DEFAULT_TRAFFIC_CONFIG, spotRules: {}, topUpFillerIds: [] };
  }
}

export function saveTrafficConfig(cfg: TrafficConfig): void {
  try {
    localStorage.setItem(TRAFFIC_CONFIG_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota errors
  }
}

export function getSpotRule(cfg: TrafficConfig, mediaId: string): SpotTrafficRule {
  return (
    cfg.spotRules[mediaId] || {
      mediaId,
      advertiser: '',
      sector: 'General',
      weight: 1,
      maxPlaysPerDay: 0,
      isHousePromo: false,
    }
  );
}

export function isSpotActiveOnDate(rule: SpotTrafficRule, dateKey: string): boolean {
  if (!dateKey) return true;
  if (rule.flightStart && dateKey < rule.flightStart) return false;
  if (rule.flightEnd && dateKey > rule.flightEnd) return false;
  return true;
}

export function countSpotPlaysFromAsRun(
  logs: AsRunLogEntry[],
  dateKey: string
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const entry of logs) {
    if (entry.dateKey !== dateKey) continue;
    if (entry.eventType !== 'AD_SPOT_AIRED') continue;
    const key = entry.filePath.trim().toLowerCase();
    if (!key) continue;
    counts[key] = (counts[key] || 0) + 1;
  }
  return counts;
}

export interface TrafficQueueItem {
  id: string;
  title: string;
  filePath: string;
  durationSec: number;
  role: 'intro' | 'spot' | 'outro';
  advertiser?: string;
  sector?: string;
  isTopUp?: boolean;
}

export interface TrafficSelectionResult {
  queue: TrafficQueueItem[];
  selectedSpotIds: string[];
  nextCursor: number;
  totalDurationSec: number;
  warnings: string[];
  skippedExpiredCount: number;
  skippedCapCount: number;
  separationConflicts: number;
  topUpAddedCount: number;
}

export function selectTrafficSpotsForBreak(params: {
  pod: AdPod;
  mediaItems: MediaItem[];
  trafficConfig: TrafficConfig;
  dateKey: string;
  spotPlaysByMediaId?: Record<string, number>;
  spotCursor?: number;
  maxSpotsOverride?: number;
  forcedSpotIds?: string[];
  includeBumpers?: boolean;
}): TrafficSelectionResult {
  const {
    pod,
    mediaItems,
    trafficConfig,
    dateKey,
    spotPlaysByMediaId = {},
    spotCursor = 0,
    maxSpotsOverride,
    forcedSpotIds,
    includeBumpers = true,
  } = params;

  const mediaMap = new Map(mediaItems.map((m) => [m.id, m]));
  const warnings: string[] = [];
  let skippedExpiredCount = 0;
  let skippedCapCount = 0;
  let separationConflicts = 0;
  let topUpAddedCount = 0;

  const queue: TrafficQueueItem[] = [];
  const intro = includeBumpers && pod.introMediaId ? mediaMap.get(pod.introMediaId) : undefined;
  const outro = includeBumpers && pod.outroMediaId ? mediaMap.get(pod.outroMediaId) : undefined;

  if (intro) {
    queue.push({
      id: intro.id,
      title: intro.title,
      filePath: intro.filePath,
      durationSec: Math.max(1, intro.durationSec),
      role: 'intro',
    });
  }

  // If caller already resolved explicit spot IDs (from schedule cue), honor them directly
  let chosenSpots: MediaItem[] = [];
  let nextCursor = spotCursor;

  if (forcedSpotIds && forcedSpotIds.length > 0) {
    for (const id of forcedSpotIds) {
      const m = mediaMap.get(id);
      if (m) chosenSpots.push(m);
    }
  } else {
    const rawPool = pod.spotIds
      .map((id) => mediaMap.get(id))
      .filter((m): m is MediaItem => Boolean(m));

    if (rawPool.length === 0) {
      warnings.push(`La tanda "${pod.name}" no tiene spots válidos en el catálogo.`);
    }

    // Step 1: Filter by flight dates and daily frequency cap
    const eligible: MediaItem[] = [];
    for (const spot of rawPool) {
      const rule = getSpotRule(trafficConfig, spot.id);
      if (!isSpotActiveOnDate(rule, dateKey)) {
        skippedExpiredCount += 1;
        continue;
      }
      const played = spotPlaysByMediaId[spot.id] || 0;
      if (rule.maxPlaysPerDay && rule.maxPlaysPerDay > 0 && played >= rule.maxPlaysPerDay) {
        skippedCapCount += 1;
        continue;
      }
      eligible.push(spot);
    }

    const desiredCount =
      typeof maxSpotsOverride === 'number' && maxSpotsOverride > 0
        ? maxSpotsOverride
        : trafficConfig.defaultSpotsPerBreak > 0
        ? trafficConfig.defaultSpotsPerBreak
        : eligible.length;

    const targetCount = Math.min(eligible.length, Math.max(0, desiredCount));

    if (eligible.length > 0 && targetCount > 0) {
      const usedIds = new Set<string>();
      const usedAdvertisers = new Set<string>();
      const usedSectors = new Set<string>();

      const buildOrderedCandidates = (): MediaItem[] => {
        if (trafficConfig.rotationMode === 'round_robin') {
          const rotated: MediaItem[] = [];
          const start = spotCursor % eligible.length;
          for (let i = 0; i < eligible.length; i++) {
            rotated.push(eligible[(start + i) % eligible.length]);
          }
          return rotated;
        }
        if (trafficConfig.rotationMode === 'least_played') {
          return [...eligible].sort((a, b) => {
            const pa = spotPlaysByMediaId[a.id] || 0;
            const pb = spotPlaysByMediaId[b.id] || 0;
            if (pa !== pb) return pa - pb;
            const ia = (rawPool.indexOf(a) - (spotCursor % Math.max(1, rawPool.length)) + rawPool.length) % Math.max(1, rawPool.length);
            const ib = (rawPool.indexOf(b) - (spotCursor % Math.max(1, rawPool.length)) + rawPool.length) % Math.max(1, rawPool.length);
            return ia - ib;
          });
        }
        // weighted_separated: prioritize higher weight divided by (plays + 1)
        return [...eligible].sort((a, b) => {
          const ra = getSpotRule(trafficConfig, a.id);
          const rb = getSpotRule(trafficConfig, b.id);
          const scoreA = (ra.weight || 1) / ((spotPlaysByMediaId[a.id] || 0) + 1);
          const scoreB = (rb.weight || 1) / ((spotPlaysByMediaId[b.id] || 0) + 1);
          return scoreB - scoreA;
        });
      };

      const ordered = buildOrderedCandidates();

      const pickNext = (allowConflict: boolean): MediaItem | null => {
        for (const cand of ordered) {
          if (usedIds.has(cand.id)) continue;
          if (allowConflict || !trafficConfig.enforceCompetitiveSeparation) {
            return cand;
          }
          const rule = getSpotRule(trafficConfig, cand.id);
          const advKey = rule.advertiser.trim().toLowerCase();
          const secKey = rule.sector.trim().toLowerCase();
          const sameAdv = Boolean(advKey && usedAdvertisers.has(advKey));
          const sameSec = Boolean(secKey && secKey !== 'general' && usedSectors.has(secKey));
          if (!sameAdv && !sameSec) {
            return cand;
          }
        }
        return null;
      };

      while (chosenSpots.length < targetCount) {
        let picked = pickNext(false);
        if (!picked) {
          // Relax separation only if needed to fill requested slot count
          picked = pickNext(true);
          if (picked && trafficConfig.enforceCompetitiveSeparation) {
            separationConflicts += 1;
          }
        }
        if (!picked) break;
        chosenSpots.push(picked);
        usedIds.add(picked.id);
        const r = getSpotRule(trafficConfig, picked.id);
        if (r.advertiser.trim()) usedAdvertisers.add(r.advertiser.trim().toLowerCase());
        if (r.sector.trim() && r.sector.trim().toLowerCase() !== 'general') {
          usedSectors.add(r.sector.trim().toLowerCase());
        }
      }

      nextCursor = (spotCursor + chosenSpots.length) % Math.max(1, rawPool.length);
    } else if (rawPool.length > 0 && eligible.length === 0) {
      warnings.push(
        `Ningún spot de "${pod.name}" está elegible hoy (${skippedExpiredCount} fuera de vigencia, ${skippedCapCount} llegaron al tope diario).`
      );
    }
  }

  for (const sp of chosenSpots) {
    const r = getSpotRule(trafficConfig, sp.id);
    queue.push({
      id: sp.id,
      title: sp.title,
      filePath: sp.filePath,
      durationSec: Math.max(1, sp.durationSec),
      role: 'spot',
      advertiser: r.advertiser || undefined,
      sector: r.sector || undefined,
    });
  }

  // Step 2: Top-up padding to targetPodDurationSec using house promos/fillers
  const currentWithOutro = () =>
    queue.reduce((acc, q) => acc + q.durationSec, 0) + (outro ? Math.max(1, outro.durationSec) : 0);

  if (trafficConfig.targetPodDurationSec > 0 && trafficConfig.topUpFillerIds.length > 0) {
    const fillerCandidates = trafficConfig.topUpFillerIds
      .map((id) => mediaMap.get(id))
      .filter((m): m is MediaItem => Boolean(m))
      .sort((a, b) => a.durationSec - b.durationSec);

    const usedFillerIds = new Set<string>();
    let safety = 0;
    while (
      currentWithOutro() + 5 < trafficConfig.targetPodDurationSec &&
      fillerCandidates.length > 0 &&
      safety < 6
    ) {
      safety += 1;
      const remaining = trafficConfig.targetPodDurationSec - currentWithOutro();
      const fit =
        fillerCandidates.find((f) => !usedFillerIds.has(f.id) && f.durationSec <= remaining + 3) ||
        fillerCandidates.find((f) => f.durationSec <= remaining + 3);
      if (!fit) break;
      usedFillerIds.add(fit.id);
      queue.push({
        id: fit.id,
        title: fit.title,
        filePath: fit.filePath,
        durationSec: Math.max(1, fit.durationSec),
        role: 'spot',
        sector: 'Relleno / Promo Canal',
        isTopUp: true,
      });
      topUpAddedCount += 1;
    }
  }

  if (outro) {
    queue.push({
      id: outro.id,
      title: outro.title,
      filePath: outro.filePath,
      durationSec: Math.max(1, outro.durationSec),
      role: 'outro',
    });
  }

  if (separationConflicts > 0) {
    warnings.push(
      `${separationConflicts} spot(s) comparten anunciante o rubro en el mismo corte por falta de variedad en la tanda.`
    );
  }
  if (skippedExpiredCount > 0) {
    warnings.push(`${skippedExpiredCount} spot(s) omitidos por estar fuera de vigencia.`);
  }
  if (skippedCapCount > 0) {
    warnings.push(`${skippedCapCount} spot(s) omitidos por alcanzar su tope diario.`);
  }

  const totalDurationSec = queue.reduce((acc, q) => acc + q.durationSec, 0);

  return {
    queue,
    selectedSpotIds: chosenSpots.map((s) => s.id),
    nextCursor,
    totalDurationSec,
    warnings,
    skippedExpiredCount,
    skippedCapCount,
    separationConflicts,
    topUpAddedCount,
  };
}

/**
 * Checks a single AdPod for competitive separation conflicts inside its static spot list.
 */
export function auditPodSeparation(
  pod: AdPod,
  mediaItems: MediaItem[],
  trafficConfig: TrafficConfig
): { conflicts: string[]; missingCount: number } {
  const mediaMap = new Map(mediaItems.map((m) => [m.id, m]));
  const conflicts: string[] = [];
  const bySector = new Map<string, string[]>();
  const byAdv = new Map<string, string[]>();
  let missingCount = 0;

  for (const id of pod.spotIds) {
    const m = mediaMap.get(id);
    if (!m) {
      missingCount += 1;
      continue;
    }
    const r = getSpotRule(trafficConfig, id);
    const sec = r.sector.trim();
    if (sec && sec.toLowerCase() !== 'general') {
      const list = bySector.get(sec) || [];
      list.push(m.title);
      bySector.set(sec, list);
    }
    const adv = r.advertiser.trim();
    if (adv) {
      const list = byAdv.get(adv) || [];
      list.push(m.title);
      byAdv.set(adv, list);
    }
  }

  byAdv.forEach((titles, adv) => {
    if (titles.length > 1) {
      conflicts.push(`Anunciante "${adv}" tiene ${titles.length} spots en la tanda`);
    }
  });
  bySector.forEach((titles, sec) => {
    if (titles.length > 1) {
      conflicts.push(`Rubro "${sec}" repetido (${titles.length} spots)`);
    }
  });

  return { conflicts, missingCount };
}
