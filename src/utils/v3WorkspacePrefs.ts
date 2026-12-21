import {
  AdPod,
  DayTemplate,
  MediaItem,
  Playlist,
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

export interface V3SettingsState {
  mediaTrims: Record<string, MediaTrimPoints>;
  overlayRules: OverlayAutoRules;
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

export const DEFAULT_V3_SETTINGS: V3SettingsState = {
  mediaTrims: {},
  overlayRules: { ...DEFAULT_OVERLAY_AUTO_RULES },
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
