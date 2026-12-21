import {
  AdPod,
  DayTemplate,
  MediaItem,
  Playlist,
  ScheduleDay,
  Series,
} from '../types/broadcast';
import { getItemCategoryLabel } from './mediaCategories';
import { getDateKey } from './timecode';
import { TrafficConfig } from './trafficConfig';

export interface PlaylistRemnant {
  playlistId: string;
  name: string;
  missingMediaIds: string[];
  isEmpty: boolean;
}

export interface AdPodRemnant {
  podId: string;
  name: string;
  missingIntro: boolean;
  missingOutro: boolean;
  missingSpotIds: string[];
}

export interface TemplateRemnant {
  templateId: string;
  name: string;
  brokenAutoFill: boolean;
  brokenSlots: { slotId: string; startTime: string; reason: string }[];
  brokenAdWindows: { windowId: string; startTime: string; reason: string }[];
}

export interface ScheduleDayRemnant {
  dateKey: string;
  isPast: boolean;
  brokenMediaCount: number;
  brokenSeriesCount: number;
  brokenPlaylistCount: number;
  brokenAdBreakCount: number;
}

export interface SeriesRemnant {
  seriesId: string;
  title: string;
  isEmpty: boolean;
  cursorOutOfRange: boolean;
  missingPathEpisodes: number;
}

export interface DuplicateMediaGroup {
  normalizedPath: string;
  keepId: string;
  duplicateItems: MediaItem[];
}

export interface WorkspaceIntegrityReport {
  todayKey: string;
  pastScheduleDays: ScheduleDay[];
  playlistRemnants: PlaylistRemnant[];
  adPodRemnants: AdPodRemnant[];
  templateRemnants: TemplateRemnant[];
  scheduleRemnants: ScheduleDayRemnant[];
  seriesRemnants: SeriesRemnant[];
  orphanTrafficSpotRuleIds: string[];
  orphanTrafficFillerIds: string[];
  orphanTrafficIdentId: string | null;
  duplicateMediaGroups: DuplicateMediaGroup[];
  unusedMediaItems: MediaItem[];
  emptyCategories: string[];
  missingCategoryLabels: string[];
  totalCriticalIssues: number;
}

export function collectReferencedMediaIds(input: {
  playlists: Playlist[];
  adPods: AdPod[];
  dayTemplates: DayTemplate[];
  scheduleDays: ScheduleDay[];
  trafficConfig?: TrafficConfig;
}): Set<string> {
  const refs = new Set<string>();
  input.playlists.forEach((p) => {
    p.mediaIds.forEach((id) => refs.add(id));
  });
  input.adPods.forEach((pod) => {
    if (pod.introMediaId) refs.add(pod.introMediaId);
    if (pod.outroMediaId) refs.add(pod.outroMediaId);
    pod.spotIds.forEach((id) => refs.add(id));
  });
  input.dayTemplates.forEach((tpl) => {
    tpl.slots.forEach((sl) => {
      if (sl.type === 'fixed_media' && sl.refId) refs.add(sl.refId);
    });
  });
  input.scheduleDays.forEach((day) => {
    day.blocks.forEach((b) => {
      if (b.mediaId) refs.add(b.mediaId);
    });
  });
  if (input.trafficConfig) {
    if (input.trafficConfig.stationIdentId) refs.add(input.trafficConfig.stationIdentId);
    input.trafficConfig.topUpFillerIds.forEach((id) => refs.add(id));
  }
  return refs;
}

export function auditWorkspaceIntegrity(input: {
  mediaItems: MediaItem[];
  mediaCategories: string[];
  seriesList: Series[];
  playlists: Playlist[];
  adPods: AdPod[];
  dayTemplates: DayTemplate[];
  scheduleDays: ScheduleDay[];
  trafficConfig: TrafficConfig;
  todayKey?: string;
}): WorkspaceIntegrityReport {
  const todayKey = input.todayKey || getDateKey(new Date());
  const mediaIds = new Set(input.mediaItems.map((m) => m.id));
  const seriesIds = new Set(input.seriesList.map((s) => s.id));
  const playlistIds = new Set(input.playlists.map((p) => p.id));
  const podIds = new Set(input.adPods.map((p) => p.id));
  const savedCatLower = new Set(input.mediaCategories.map((c) => c.trim().toLowerCase()));

  const pastScheduleDays = input.scheduleDays
    .filter((d) => d.dateKey < todayKey)
    .sort((a, b) => a.dateKey.localeCompare(b.dateKey));

  const playlistRemnants: PlaylistRemnant[] = [];
  input.playlists.forEach((pl) => {
    const missingMediaIds = pl.mediaIds.filter((id) => !mediaIds.has(id));
    const validCount = pl.mediaIds.length - missingMediaIds.length;
    if (missingMediaIds.length > 0 || validCount === 0) {
      playlistRemnants.push({
        playlistId: pl.id,
        name: pl.name,
        missingMediaIds,
        isEmpty: validCount === 0,
      });
    }
  });

  const adPodRemnants: AdPodRemnant[] = [];
  input.adPods.forEach((pod) => {
    const missingIntro = Boolean(pod.introMediaId && !mediaIds.has(pod.introMediaId));
    const missingOutro = Boolean(pod.outroMediaId && !mediaIds.has(pod.outroMediaId));
    const missingSpotIds = pod.spotIds.filter((id) => !mediaIds.has(id));
    if (missingIntro || missingOutro || missingSpotIds.length > 0) {
      adPodRemnants.push({
        podId: pod.id,
        name: pod.name,
        missingIntro,
        missingOutro,
        missingSpotIds,
      });
    }
  });

  const templateRemnants: TemplateRemnant[] = [];
  input.dayTemplates.forEach((tpl) => {
    const brokenAutoFill = Boolean(tpl.autoFillPlaylistId && !playlistIds.has(tpl.autoFillPlaylistId));
    const brokenSlots: TemplateRemnant['brokenSlots'] = [];
    tpl.slots.forEach((sl) => {
      const reasons: string[] = [];
      if (sl.type === 'fixed_media' && sl.refId && !mediaIds.has(sl.refId)) {
        reasons.push('video eliminado');
      } else if (sl.type === 'series' && sl.refId && !seriesIds.has(sl.refId)) {
        reasons.push('serie eliminada');
      } else if (
        (sl.type === 'playlist' || sl.type === 'playlist_rotate') &&
        sl.refId &&
        !playlistIds.has(sl.refId)
      ) {
        reasons.push('playlist eliminada');
      }
      if (sl.adPodId && !podIds.has(sl.adPodId)) {
        reasons.push('tanda publicitaria eliminada');
      }
      if (reasons.length > 0) {
        brokenSlots.push({
          slotId: sl.id,
          startTime: sl.startTime,
          reason: reasons.join(', '),
        });
      }
    });

    const brokenAdWindows: TemplateRemnant['brokenAdWindows'] = [];
    (tpl.adWindows || []).forEach((w) => {
      if (w.adPodId && !podIds.has(w.adPodId)) {
        brokenAdWindows.push({
          windowId: w.id,
          startTime: w.startTime,
          reason: 'tanda publicitaria eliminada',
        });
      }
    });

    if (brokenAutoFill || brokenSlots.length > 0 || brokenAdWindows.length > 0) {
      templateRemnants.push({
        templateId: tpl.id,
        name: tpl.name,
        brokenAutoFill,
        brokenSlots,
        brokenAdWindows,
      });
    }
  });

  const scheduleRemnants: ScheduleDayRemnant[] = [];
  input.scheduleDays.forEach((day) => {
    let brokenMediaCount = 0;
    let brokenSeriesCount = 0;
    let brokenPlaylistCount = 0;
    let brokenAdBreakCount = 0;

    day.blocks.forEach((b) => {
      if (b.mediaId && !mediaIds.has(b.mediaId)) brokenMediaCount++;
      if (b.seriesId && !seriesIds.has(b.seriesId)) brokenSeriesCount++;
      if (b.playlistId && !playlistIds.has(b.playlistId)) brokenPlaylistCount++;
      (b.adBreaks || []).forEach((cue) => {
        if (cue.adPodId && !podIds.has(cue.adPodId)) brokenAdBreakCount++;
      });
    });

    if (
      brokenMediaCount > 0 ||
      brokenSeriesCount > 0 ||
      brokenPlaylistCount > 0 ||
      brokenAdBreakCount > 0
    ) {
      scheduleRemnants.push({
        dateKey: day.dateKey,
        isPast: day.dateKey < todayKey,
        brokenMediaCount,
        brokenSeriesCount,
        brokenPlaylistCount,
        brokenAdBreakCount,
      });
    }
  });

  const seriesRemnants: SeriesRemnant[] = [];
  input.seriesList.forEach((s) => {
    const isEmpty = s.episodes.length === 0;
    const cursorOutOfRange = !isEmpty && s.nextEpisodeIndex >= s.episodes.length;
    const missingPathEpisodes = s.episodes.filter((ep) => !ep.filePath || !ep.filePath.trim()).length;
    if (isEmpty || cursorOutOfRange || missingPathEpisodes > 0) {
      seriesRemnants.push({
        seriesId: s.id,
        title: s.title,
        isEmpty,
        cursorOutOfRange,
        missingPathEpisodes,
      });
    }
  });

  const orphanTrafficSpotRuleIds = Object.keys(input.trafficConfig.spotRules || {}).filter(
    (id) => !mediaIds.has(id)
  );
  const orphanTrafficFillerIds = (input.trafficConfig.topUpFillerIds || []).filter(
    (id) => !mediaIds.has(id)
  );
  const orphanTrafficIdentId =
    input.trafficConfig.stationIdentId && !mediaIds.has(input.trafficConfig.stationIdentId)
      ? input.trafficConfig.stationIdentId
      : null;

  // Duplicate mediaItems by normalized filePath
  const byPath = new Map<string, MediaItem[]>();
  input.mediaItems.forEach((m) => {
    const norm = (m.filePath || '').trim().toLowerCase();
    if (!norm) return;
    const arr = byPath.get(norm) || [];
    arr.push(m);
    byPath.set(norm, arr);
  });
  const duplicateMediaGroups: DuplicateMediaGroup[] = [];
  const referencedMediaIds = collectReferencedMediaIds({
    playlists: input.playlists,
    adPods: input.adPods,
    dayTemplates: input.dayTemplates,
    scheduleDays: input.scheduleDays.filter((d) => d.dateKey >= todayKey),
    trafficConfig: input.trafficConfig,
  });

  byPath.forEach((items, normalizedPath) => {
    if (items.length <= 1) return;
    // Prefer keeping one that is referenced somewhere
    const preferred = items.find((i) => referencedMediaIds.has(i.id)) || items[0];
    duplicateMediaGroups.push({
      normalizedPath,
      keepId: preferred.id,
      duplicateItems: items.filter((i) => i.id !== preferred.id),
    });
  });

  const unusedMediaItems = input.mediaItems.filter((m) => !referencedMediaIds.has(m.id));

  // Category checks
  const usedCatLabels = new Map<string, string>();
  input.mediaItems.forEach((m) => {
    const lbl = getItemCategoryLabel(m);
    usedCatLabels.set(lbl.trim().toLowerCase(), lbl);
  });

  const emptyCategories = input.mediaCategories.filter(
    (c) => !usedCatLabels.has(c.trim().toLowerCase())
  );

  const missingCategoryLabels: string[] = [];
  usedCatLabels.forEach((originalLabel, lowerKey) => {
    if (!savedCatLower.has(lowerKey)) {
      missingCategoryLabels.push(originalLabel);
    }
  });

  const totalCriticalIssues =
    pastScheduleDays.length +
    playlistRemnants.reduce((acc, p) => acc + p.missingMediaIds.length + (p.isEmpty ? 1 : 0), 0) +
    adPodRemnants.reduce(
      (acc, p) => acc + p.missingSpotIds.length + (p.missingIntro ? 1 : 0) + (p.missingOutro ? 1 : 0),
      0
    ) +
    templateRemnants.reduce(
      (acc, t) => acc + t.brokenSlots.length + t.brokenAdWindows.length + (t.brokenAutoFill ? 1 : 0),
      0
    ) +
    scheduleRemnants.filter((s) => !s.isPast).length +
    seriesRemnants.length +
    orphanTrafficSpotRuleIds.length +
    orphanTrafficFillerIds.length +
    (orphanTrafficIdentId ? 1 : 0) +
    duplicateMediaGroups.reduce((acc, g) => acc + g.duplicateItems.length, 0);

  return {
    todayKey,
    pastScheduleDays,
    playlistRemnants,
    adPodRemnants,
    templateRemnants,
    scheduleRemnants,
    seriesRemnants,
    orphanTrafficSpotRuleIds,
    orphanTrafficFillerIds,
    orphanTrafficIdentId,
    duplicateMediaGroups,
    unusedMediaItems,
    emptyCategories,
    missingCategoryLabels,
    totalCriticalIssues,
  };
}
