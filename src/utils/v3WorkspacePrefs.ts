import {
  AdPod,
  DayTemplate,
  MediaItem,
  Playlist,
  ScheduleBlock,
  ScheduleDay,
  Series,
} from '../types/broadcast';

export interface MediaTrimPoints {
  trimStartSec: number;
  trimEndSec: number;
}

export interface OverlayAutoRules {
  showOnPrograms: boolean;
  hideOnAds: boolean;
  hideOnLive: boolean;
  hideOnBumpers: boolean;
}

export type TrashEntityKind =
  | 'media'
  | 'playlist'
  | 'adPod'
  | 'series'
  | 'dayTemplate'
  | 'scheduleDay';

export interface TrashEntry {
  trashId: string;
  kind: TrashEntityKind;
  entityId: string;
  title: string;
  deletedAtMs: number;
  source: 'PC' | 'Móvil';
  payload: MediaItem | Playlist | AdPod | Series | DayTemplate | ScheduleDay;
}

export interface ActivityEntry {
  id: string;
  timestampMs: number;
  source: 'PC' | 'Móvil';
  action: string;
  detail: string;
}

export interface AudioCategoryPresets {
  program: number;
  movie: number;
  ad: number;
  bumper: number;
  live: number;
}

export interface VmixTitleSlotConfig {
  enabled: boolean;
  inputNumber: number;
  overlayChannel: number;
  titleField: string;
  subtitleField: string;
  durationSec: number;
}

export type VmixBannerPosition = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

export interface VmixBrowserBannerConfig {
  enabled: boolean;
  inputNumber: number;
  overlayChannel: number;
  durationSec: number;
  position: VmixBannerPosition;
}

export interface VmixTitleTemplatesConfig {
  mode: 'browser' | 'xaml';
  browserBanner: VmixBrowserBannerConfig;
  nowPlaying: VmixTitleSlotConfig;
  upNext: VmixTitleSlotConfig;
  nowPlayingDelaySec: number;
  nowPlayingRepeatMin: number;
  upNextLeadSec: number;
  showMusicFiller: boolean;
  musicFillerLabel: string;
  hideOnAds: boolean;
  hideOnBumpers: boolean;
}

export interface V3SettingsState {
  mediaTrims: Record<string, MediaTrimPoints>;
  overlayRules: OverlayAutoRules;
  titleTemplates: VmixTitleTemplatesConfig;
  broadcastDayStartHour: number;
  audioCategoryPresets: AudioCategoryPresets;
  adminPinHash: string | null;
  adminPinSalt: string | null;
  mobileAlertLeadMin: number;
  mobileBrowserNotifications: boolean;
}

const SETTINGS_KEY = 'canalflow_v3_settings_v1';
const TRASH_KEY = 'canalflow_v3_trash_v1';
const ACTIVITY_KEY = 'canalflow_v3_activity_v1';
const TRASH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_TRASH_ITEMS = 80;
const MAX_ACTIVITY_ITEMS = 120;

export const DEFAULT_OVERLAY_AUTO_RULES: OverlayAutoRules = {
  showOnPrograms: true,
  hideOnAds: true,
  hideOnLive: false,
  hideOnBumpers: true,
};

export const DEFAULT_AUDIO_CATEGORY_PRESETS: AudioCategoryPresets = {
  program: 100,
  movie: 100,
  ad: 92,
  bumper: 95,
  live: 100,
};

export const DEFAULT_TITLE_TEMPLATES_CONFIG: VmixTitleTemplatesConfig = {
  mode: 'browser',
  browserBanner: {
    enabled: false,
    inputNumber: 5,
    overlayChannel: 2,
    durationSec: 12,
    position: 'bottom-left',
  },
  nowPlaying: {
    enabled: false,
    inputNumber: 2,
    overlayChannel: 2,
    titleField: 'Titulo.Text',
    subtitleField: 'Subtitulo.Text',
    durationSec: 12,
  },
  upNext: {
    enabled: false,
    inputNumber: 3,
    overlayChannel: 3,
    titleField: 'Titulo.Text',
    subtitleField: 'Subtitulo.Text',
    durationSec: 12,
  },
  nowPlayingDelaySec: 5,
  nowPlayingRepeatMin: 10,
  upNextLeadSec: 45,
  showMusicFiller: true,
  musicFillerLabel: 'Espacio Musical',
  hideOnAds: true,
  hideOnBumpers: true,
};

function sanitizeTitleSlot(
  raw: Partial<VmixTitleSlotConfig> | undefined,
  fallback: VmixTitleSlotConfig
): VmixTitleSlotConfig {
  const inp = Number(raw?.inputNumber);
  const ch = Number(raw?.overlayChannel);
  const dur = Number(raw?.durationSec);
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : fallback.enabled,
    inputNumber: Number.isFinite(inp) ? Math.max(1, Math.min(200, Math.round(inp))) : fallback.inputNumber,
    overlayChannel: Number.isFinite(ch) ? Math.max(1, Math.min(8, Math.round(ch))) : fallback.overlayChannel,
    titleField: typeof raw?.titleField === 'string' ? raw.titleField.trim().slice(0, 80) : fallback.titleField,
    subtitleField:
      typeof raw?.subtitleField === 'string' ? raw.subtitleField.trim().slice(0, 80) : fallback.subtitleField,
    durationSec: Number.isFinite(dur) ? Math.max(3, Math.min(60, Math.round(dur))) : fallback.durationSec,
  };
}

function sanitizeBrowserBanner(
  raw: Partial<VmixBrowserBannerConfig> | undefined
): VmixBrowserBannerConfig {
  const fb = DEFAULT_TITLE_TEMPLATES_CONFIG.browserBanner;
  const inp = Number(raw?.inputNumber);
  const ch = Number(raw?.overlayChannel);
  const dur = Number(raw?.durationSec);
  const pos: VmixBannerPosition =
    raw?.position === 'bottom-right' || raw?.position === 'top-left' || raw?.position === 'top-right'
      ? raw.position
      : 'bottom-left';
  return {
    enabled: typeof raw?.enabled === 'boolean' ? raw.enabled : fb.enabled,
    inputNumber: Number.isFinite(inp) ? Math.max(1, Math.min(200, Math.round(inp))) : fb.inputNumber,
    overlayChannel: Number.isFinite(ch) ? Math.max(1, Math.min(8, Math.round(ch))) : fb.overlayChannel,
    durationSec: Number.isFinite(dur) ? Math.max(3, Math.min(60, Math.round(dur))) : fb.durationSec,
    position: pos,
  };
}

function sanitizeTitleTemplates(
  raw: Partial<VmixTitleTemplatesConfig> | undefined
): VmixTitleTemplatesConfig {
  const delay = Number(raw?.nowPlayingDelaySec);
  const repeat = Number(raw?.nowPlayingRepeatMin);
  const lead = Number(raw?.upNextLeadSec);
  const label =
    typeof raw?.musicFillerLabel === 'string' && raw.musicFillerLabel.trim()
      ? raw.musicFillerLabel.trim().slice(0, 60)
      : DEFAULT_TITLE_TEMPLATES_CONFIG.musicFillerLabel;
  return {
    mode: raw?.mode === 'xaml' ? 'xaml' : 'browser',
    browserBanner: sanitizeBrowserBanner(raw?.browserBanner),
    nowPlaying: sanitizeTitleSlot(raw?.nowPlaying, DEFAULT_TITLE_TEMPLATES_CONFIG.nowPlaying),
    upNext: sanitizeTitleSlot(raw?.upNext, DEFAULT_TITLE_TEMPLATES_CONFIG.upNext),
    nowPlayingDelaySec: Number.isFinite(delay)
      ? Math.max(0, Math.min(180, Math.round(delay)))
      : DEFAULT_TITLE_TEMPLATES_CONFIG.nowPlayingDelaySec,
    nowPlayingRepeatMin: Number.isFinite(repeat)
      ? Math.max(0, Math.min(120, Math.round(repeat)))
      : DEFAULT_TITLE_TEMPLATES_CONFIG.nowPlayingRepeatMin,
    upNextLeadSec: Number.isFinite(lead)
      ? Math.max(10, Math.min(300, Math.round(lead)))
      : DEFAULT_TITLE_TEMPLATES_CONFIG.upNextLeadSec,
    showMusicFiller:
      typeof raw?.showMusicFiller === 'boolean'
        ? raw.showMusicFiller
        : DEFAULT_TITLE_TEMPLATES_CONFIG.showMusicFiller,
    musicFillerLabel: label,
    hideOnAds: typeof raw?.hideOnAds === 'boolean' ? raw.hideOnAds : DEFAULT_TITLE_TEMPLATES_CONFIG.hideOnAds,
    hideOnBumpers:
      typeof raw?.hideOnBumpers === 'boolean'
        ? raw.hideOnBumpers
        : DEFAULT_TITLE_TEMPLATES_CONFIG.hideOnBumpers,
  };
}

export const DEFAULT_V3_SETTINGS: V3SettingsState = {
  mediaTrims: {},
  overlayRules: { ...DEFAULT_OVERLAY_AUTO_RULES },
  titleTemplates: sanitizeTitleTemplates(undefined),
  broadcastDayStartHour: 5,
  audioCategoryPresets: { ...DEFAULT_AUDIO_CATEGORY_PRESETS },
  adminPinHash: null,
  adminPinSalt: null,
  mobileAlertLeadMin: 10,
  mobileBrowserNotifications: false,
};

export function detectClientSource(): 'PC' | 'Móvil' {
  if (typeof window === 'undefined') return 'PC';
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('remote') === '1') return 'Móvil';
  } catch {
    // Ignore
  }
  return 'PC';
}

export function loadV3Settings(): V3SettingsState {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const p = JSON.parse(raw) as Partial<V3SettingsState>;
      const rawRules = (p.overlayRules || {}) as Partial<OverlayAutoRules>;
      const trims: Record<string, MediaTrimPoints> = {};
      if (p.mediaTrims && typeof p.mediaTrims === 'object') {
        Object.entries(p.mediaTrims).forEach(([id, val]) => {
          if (!val || typeof val !== 'object') return;
          const s = Math.max(0, Math.round(Number(val.trimStartSec) || 0));
          const e = Math.max(0, Math.round(Number(val.trimEndSec) || 0));
          if (s > 0 || e > 0) trims[id] = { trimStartSec: s, trimEndSec: e };
        });
      }
      const rawAudio = (p.audioCategoryPresets || {}) as Partial<AudioCategoryPresets>;
      const clampVol = (v: unknown, fb: number) => {
        const n = Number(v);
        if (!Number.isFinite(n)) return fb;
        return Math.max(0, Math.min(100, Math.round(n)));
      };
      const rawStartHour = Number(p.broadcastDayStartHour);
      return {
        mediaTrims: trims,
        overlayRules: {
          showOnPrograms:
            typeof rawRules.showOnPrograms === 'boolean' ? rawRules.showOnPrograms : true,
          hideOnAds: typeof rawRules.hideOnAds === 'boolean' ? rawRules.hideOnAds : true,
          hideOnLive: typeof rawRules.hideOnLive === 'boolean' ? rawRules.hideOnLive : false,
          hideOnBumpers:
            typeof rawRules.hideOnBumpers === 'boolean' ? rawRules.hideOnBumpers : true,
        },
        titleTemplates: sanitizeTitleTemplates(p.titleTemplates),
        broadcastDayStartHour: Number.isFinite(rawStartHour)
          ? Math.max(0, Math.min(8, Math.round(rawStartHour)))
          : 5,
        audioCategoryPresets: {
          program: clampVol(rawAudio.program, DEFAULT_AUDIO_CATEGORY_PRESETS.program),
          movie: clampVol(rawAudio.movie, DEFAULT_AUDIO_CATEGORY_PRESETS.movie),
          ad: clampVol(rawAudio.ad, DEFAULT_AUDIO_CATEGORY_PRESETS.ad),
          bumper: clampVol(rawAudio.bumper, DEFAULT_AUDIO_CATEGORY_PRESETS.bumper),
          live: clampVol(rawAudio.live, DEFAULT_AUDIO_CATEGORY_PRESETS.live),
        },
        adminPinHash: typeof p.adminPinHash === 'string' && p.adminPinHash ? p.adminPinHash : null,
        adminPinSalt: typeof p.adminPinSalt === 'string' && p.adminPinSalt ? p.adminPinSalt : null,
        mobileAlertLeadMin: Math.max(
          1,
          Math.min(60, Math.round(Number(p.mobileAlertLeadMin) || 10))
        ),
        mobileBrowserNotifications: Boolean(p.mobileBrowserNotifications),
      };
    }
  } catch {
    // Ignore storage issues
  }
  return {
    ...DEFAULT_V3_SETTINGS,
    overlayRules: { ...DEFAULT_OVERLAY_AUTO_RULES },
    titleTemplates: sanitizeTitleTemplates(undefined),
    audioCategoryPresets: { ...DEFAULT_AUDIO_CATEGORY_PRESETS },
    mediaTrims: {},
  };
}

export function saveV3Settings(next: V3SettingsState): V3SettingsState {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
  return next;
}

export function getMediaTrim(
  mediaId: string | undefined,
  settings?: V3SettingsState
): MediaTrimPoints {
  if (!mediaId) return { trimStartSec: 0, trimEndSec: 0 };
  const src = settings || loadV3Settings();
  return src.mediaTrims[mediaId] || { trimStartSec: 0, trimEndSec: 0 };
}

export function setMediaTrim(
  mediaId: string,
  trimStartSec: number,
  trimEndSec: number
): V3SettingsState {
  const cur = loadV3Settings();
  const s = Math.max(0, Math.round(Number(trimStartSec) || 0));
  const e = Math.max(0, Math.round(Number(trimEndSec) || 0));
  const nextTrims = { ...cur.mediaTrims };
  if (s === 0 && e === 0) {
    delete nextTrims[mediaId];
  } else {
    nextTrims[mediaId] = { trimStartSec: s, trimEndSec: e };
  }
  return saveV3Settings({ ...cur, mediaTrims: nextTrims });
}

export function getEffectiveTrimmedDuration(
  rawDurationSec: number,
  trim: MediaTrimPoints
): number {
  const base = Math.max(1, Math.round(rawDurationSec || 1));
  return Math.max(1, base - Math.max(0, trim.trimStartSec) - Math.max(0, trim.trimEndSec));
}

export function getEpisodeTrimKey(seriesId: string, episodeId: string): string {
  return `${seriesId}__${episodeId}`;
}

export function getEpisodeTrim(
  seriesId: string | undefined,
  episodeId: string | undefined,
  settings?: V3SettingsState
): MediaTrimPoints {
  if (!seriesId || !episodeId) return { trimStartSec: 0, trimEndSec: 0 };
  return getMediaTrim(getEpisodeTrimKey(seriesId, episodeId), settings);
}

export function getBlockTrim(
  block: Pick<ScheduleBlock, 'sourceType' | 'mediaId' | 'seriesId' | 'episodeId'> | undefined,
  settings?: V3SettingsState
): MediaTrimPoints {
  if (!block) return { trimStartSec: 0, trimEndSec: 0 };
  if (block.sourceType === 'series_episode' && block.seriesId && block.episodeId) {
    return getEpisodeTrim(block.seriesId, block.episodeId, settings);
  }
  if (block.mediaId) {
    return getMediaTrim(block.mediaId, settings);
  }
  return { trimStartSec: 0, trimEndSec: 0 };
}

export function getEffectiveBlockDurationSec(
  block: Pick<ScheduleBlock, 'sourceType' | 'mediaId' | 'seriesId' | 'episodeId' | 'durationSec'>,
  settings?: V3SettingsState
): number {
  if (block.sourceType === 'live') return Math.max(1, Math.round(block.durationSec || 1));
  const trim = getBlockTrim(block, settings);
  return getEffectiveTrimmedDuration(block.durationSec, trim);
}

export function getCategoryVolumePreset(
  sourceType: ScheduleBlock['sourceType'],
  category: ScheduleBlock['category'],
  settings?: V3SettingsState
): number {
  const src = settings || loadV3Settings();
  const presets = src.audioCategoryPresets || DEFAULT_AUDIO_CATEGORY_PRESETS;
  if (sourceType === 'live') return presets.live;
  if (category === 'ad') return presets.ad;
  if (category === 'bumper') return presets.bumper;
  if (category === 'movie') return presets.movie;
  return presets.program;
}

export function updateOverlayRules(patch: Partial<OverlayAutoRules>): V3SettingsState {
  const cur = loadV3Settings();
  return saveV3Settings({
    ...cur,
    overlayRules: {
      ...cur.overlayRules,
      ...patch,
    },
  });
}

export function updateTitleTemplatesConfig(
  next: VmixTitleTemplatesConfig
): V3SettingsState {
  const cur = loadV3Settings();
  return saveV3Settings({
    ...cur,
    titleTemplates: sanitizeTitleTemplates(next),
  });
}

export function updateBroadcastDayStartHour(hour: number): V3SettingsState {
  const cur = loadV3Settings();
  const safe = Math.max(0, Math.min(8, Math.round(Number(hour) || 0)));
  return saveV3Settings({ ...cur, broadcastDayStartHour: safe });
}

export function updateAudioCategoryPresets(
  patch: Partial<AudioCategoryPresets>
): V3SettingsState {
  const cur = loadV3Settings();
  const clampVol = (v: unknown, fb: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fb;
    return Math.max(0, Math.min(100, Math.round(n)));
  };
  return saveV3Settings({
    ...cur,
    audioCategoryPresets: {
      program: clampVol(patch.program, cur.audioCategoryPresets.program),
      movie: clampVol(patch.movie, cur.audioCategoryPresets.movie),
      ad: clampVol(patch.ad, cur.audioCategoryPresets.ad),
      bumper: clampVol(patch.bumper, cur.audioCategoryPresets.bumper),
      live: clampVol(patch.live, cur.audioCategoryPresets.live),
    },
  });
}

export interface SyncableOperationalPrefs {
  mediaTrims: Record<string, MediaTrimPoints>;
  overlayRules: OverlayAutoRules;
  broadcastDayStartHour: number;
  audioCategoryPresets: AudioCategoryPresets;
}

export function extractSyncablePrefs(settings?: V3SettingsState): SyncableOperationalPrefs {
  const src = settings || loadV3Settings();
  return {
    mediaTrims: { ...src.mediaTrims },
    overlayRules: { ...src.overlayRules },
    broadcastDayStartHour: src.broadcastDayStartHour,
    audioCategoryPresets: { ...src.audioCategoryPresets },
  };
}

export function mergeSyncablePrefs(incoming: Partial<SyncableOperationalPrefs>): V3SettingsState {
  const cur = loadV3Settings();
  const nextTrims: Record<string, MediaTrimPoints> = {};
  if (incoming.mediaTrims && typeof incoming.mediaTrims === 'object') {
    Object.entries(incoming.mediaTrims).forEach(([id, val]) => {
      if (!val || typeof val !== 'object') return;
      const s = Math.max(0, Math.round(Number(val.trimStartSec) || 0));
      const e = Math.max(0, Math.round(Number(val.trimEndSec) || 0));
      if (s > 0 || e > 0) nextTrims[id] = { trimStartSec: s, trimEndSec: e };
    });
  }
  const rules = incoming.overlayRules || cur.overlayRules;
  const rawHour = Number(incoming.broadcastDayStartHour);
  const rawAudio = incoming.audioCategoryPresets || cur.audioCategoryPresets;
  const clampVol = (v: unknown, fb: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fb;
    return Math.max(0, Math.min(100, Math.round(n)));
  };
  return saveV3Settings({
    ...cur,
    mediaTrims: incoming.mediaTrims ? nextTrims : cur.mediaTrims,
    overlayRules: {
      showOnPrograms:
        typeof rules.showOnPrograms === 'boolean'
          ? rules.showOnPrograms
          : cur.overlayRules.showOnPrograms,
      hideOnAds: typeof rules.hideOnAds === 'boolean' ? rules.hideOnAds : cur.overlayRules.hideOnAds,
      hideOnLive:
        typeof rules.hideOnLive === 'boolean' ? rules.hideOnLive : cur.overlayRules.hideOnLive,
      hideOnBumpers:
        typeof rules.hideOnBumpers === 'boolean'
          ? rules.hideOnBumpers
          : cur.overlayRules.hideOnBumpers,
    },
    broadcastDayStartHour: Number.isFinite(rawHour)
      ? Math.max(0, Math.min(8, Math.round(rawHour)))
      : cur.broadcastDayStartHour,
    audioCategoryPresets: {
      program: clampVol(rawAudio.program, cur.audioCategoryPresets.program),
      movie: clampVol(rawAudio.movie, cur.audioCategoryPresets.movie),
      ad: clampVol(rawAudio.ad, cur.audioCategoryPresets.ad),
      bumper: clampVol(rawAudio.bumper, cur.audioCategoryPresets.bumper),
      live: clampVol(rawAudio.live, cur.audioCategoryPresets.live),
    },
  });
}

// ---------- Admin PIN (salted SHA-256 hash) ----------
async function hashWithSalt(pin: string, salt: string): Promise<string> {
  const input = `${salt}:${pin.trim()}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const encoded = new TextEncoder().encode(input);
      const buf = await crypto.subtle.digest('SHA-256', encoded);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // Fallback below
  }
  // Lightweight deterministic fallback hash if Web Crypto is unavailable
  let h1 = 0xdeadbeef ^ input.length;
  let h2 = 0x41c6ce57 ^ input.length;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(h2 >>> 0).toString(16).padStart(8, '0')}${(h1 >>> 0).toString(16).padStart(8, '0')}`;
}

export function hasAdminPin(): boolean {
  const cur = loadV3Settings();
  return Boolean(cur.adminPinHash && cur.adminPinSalt);
}

export async function setAdminPin(pin: string): Promise<boolean> {
  const clean = pin.trim();
  if (!/^\d{4,6}$/.test(clean)) return false;
  const saltBytes = new Uint8Array(12);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(saltBytes);
  } else {
    for (let i = 0; i < saltBytes.length; i++) saltBytes[i] = Math.floor(Math.random() * 256);
  }
  const salt = Array.from(saltBytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  const hash = await hashWithSalt(clean, salt);
  const cur = loadV3Settings();
  saveV3Settings({ ...cur, adminPinHash: hash, adminPinSalt: salt });
  return true;
}

export function clearAdminPin(): void {
  const cur = loadV3Settings();
  saveV3Settings({ ...cur, adminPinHash: null, adminPinSalt: null });
}

export async function verifyAdminPin(pin: string): Promise<boolean> {
  const cur = loadV3Settings();
  if (!cur.adminPinHash || !cur.adminPinSalt) return true;
  const computed = await hashWithSalt(pin.trim(), cur.adminPinSalt);
  return computed === cur.adminPinHash;
}

// ---------- 7-Day Recycle Bin ----------
export function loadTrashEntries(): TrashEntry[] {
  try {
    const raw = localStorage.getItem(TRASH_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - TRASH_RETENTION_MS;
    const valid = parsed.filter(
      (e): e is TrashEntry =>
        Boolean(e) &&
        typeof e === 'object' &&
        typeof (e as TrashEntry).trashId === 'string' &&
        typeof (e as TrashEntry).deletedAtMs === 'number' &&
        (e as TrashEntry).deletedAtMs >= cutoff &&
        (e as TrashEntry).payload != null
    );
    if (valid.length !== parsed.length) {
      localStorage.setItem(TRASH_KEY, JSON.stringify(valid));
    }
    return valid.sort((a, b) => b.deletedAtMs - a.deletedAtMs);
  } catch {
    return [];
  }
}

export function pushTrashEntry(
  kind: TrashEntityKind,
  entityId: string,
  title: string,
  payload: TrashEntry['payload'],
  source?: 'PC' | 'Móvil'
): TrashEntry {
  const entry: TrashEntry = {
    trashId: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    kind,
    entityId,
    title: (title || 'Elemento').slice(0, 120),
    deletedAtMs: Date.now(),
    source: source || detectClientSource(),
    payload,
  };
  try {
    const existing = loadTrashEntries();
    const next = [entry, ...existing].slice(0, MAX_TRASH_ITEMS);
    localStorage.setItem(TRASH_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota
  }
  return entry;
}

export function removeTrashEntry(trashId: string): TrashEntry[] {
  const next = loadTrashEntries().filter((e) => e.trashId !== trashId);
  try {
    localStorage.setItem(TRASH_KEY, JSON.stringify(next));
  } catch {
    // Ignore
  }
  return next;
}

export function clearAllTrash(): void {
  try {
    localStorage.setItem(TRASH_KEY, JSON.stringify([]));
  } catch {
    // Ignore
  }
}

// ---------- Activity Log (PC vs Móvil) ----------
export function loadActivityLog(): ActivityEntry[] {
  try {
    const raw = localStorage.getItem(ACTIVITY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (e): e is ActivityEntry =>
          Boolean(e) &&
          typeof e === 'object' &&
          typeof (e as ActivityEntry).id === 'string' &&
          typeof (e as ActivityEntry).timestampMs === 'number'
      )
      .sort((a, b) => b.timestampMs - a.timestampMs);
  } catch {
    return [];
  }
}

export function appendActivityLog(
  action: string,
  detail: string,
  source?: 'PC' | 'Móvil'
): ActivityEntry {
  const entry: ActivityEntry = {
    id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestampMs: Date.now(),
    source: source || detectClientSource(),
    action: action.slice(0, 60),
    detail: detail.slice(0, 180),
  };
  try {
    const existing = loadActivityLog();
    const next = [entry, ...existing].slice(0, MAX_ACTIVITY_ITEMS);
    localStorage.setItem(ACTIVITY_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota
  }
  return entry;
}

export function clearActivityLog(): void {
  try {
    localStorage.setItem(ACTIVITY_KEY, JSON.stringify([]));
  } catch {
    // Ignore
  }
}

// ---------- Helper for Disk Verification ----------
export interface DiskCheckItem {
  id: string;
  kind: 'media' | 'series_ep';
  label: string;
  filePath: string;
  exists: boolean;
  seriesId?: string;
  episodeId?: string;
}

export async function verifyWorkspaceFilesOnDisk(
  mediaItems: MediaItem[],
  seriesList: Series[]
): Promise<{ mode: 'desktop' | 'web'; items: DiskCheckItem[] }> {
  const targets: Omit<DiskCheckItem, 'exists'>[] = [];
  mediaItems.forEach((m) => {
    targets.push({
      id: m.id,
      kind: 'media',
      label: m.title,
      filePath: (m.filePath || '').trim(),
    });
  });
  seriesList.forEach((s) => {
    s.episodes.forEach((ep) => {
      targets.push({
        id: `${s.id}__${ep.id}`,
        kind: 'series_ep',
        label: `${s.title} · T${ep.season}E${ep.episodeNumber} ${ep.title}`,
        filePath: (ep.filePath || '').trim(),
        seriesId: s.id,
        episodeId: ep.id,
      });
    });
  });

  const desktop = (
    window as unknown as {
      canalflowDesktop?: {
        checkMediaExists?: (
          paths: string[]
        ) => Promise<{ path: string; exists: boolean; sizeBytes: number }[]>;
      };
    }
  ).canalflowDesktop;

  if (desktop?.checkMediaExists) {
    const uniquePaths = Array.from(new Set(targets.map((t) => t.filePath).filter(Boolean)));
    const res = uniquePaths.length > 0 ? await desktop.checkMediaExists(uniquePaths) : [];
    const existsMap = new Map(res.map((r) => [r.path.trim(), r.exists]));
    return {
      mode: 'desktop',
      items: targets.map((t) => ({
        ...t,
        exists: Boolean(t.filePath && existsMap.get(t.filePath)),
      })),
    };
  }

  return {
    mode: 'web',
    items: targets.map((t) => ({
      ...t,
      exists: Boolean(t.filePath && (t.filePath.includes('\\') || t.filePath.includes('/'))),
    })),
  };
}
