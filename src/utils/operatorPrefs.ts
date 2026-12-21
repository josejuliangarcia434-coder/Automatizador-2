export interface LocalBroadcastPrefs {
  defaultAudioVolume: number; // 0..100 for regular programs/movies
  adAudioVolume: number; // 0..100 for ad breaks
  liveAudioVolume: number; // 0..100 for live inputs (Mass/Adoration)
  operatorModeLocked: boolean; // Booth lock: allows On-Air playout, hides destructive/admin edits
  autoPrunePastDays: boolean; // Automatically delete scheduleDays strictly before today
}

const PREFS_STORAGE_KEY = 'canalflow_local_broadcast_prefs_v1';

export const DEFAULT_LOCAL_BROADCAST_PREFS: LocalBroadcastPrefs = {
  defaultAudioVolume: 100,
  adAudioVolume: 92,
  liveAudioVolume: 100,
  operatorModeLocked: false,
  autoPrunePastDays: true,
};

function clampVol(v: unknown, fallback: number): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, Math.round(n)));
}

export function loadLocalBroadcastPrefs(): LocalBroadcastPrefs {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<LocalBroadcastPrefs>;
      return {
        defaultAudioVolume: clampVol(parsed.defaultAudioVolume, 100),
        adAudioVolume: clampVol(parsed.adAudioVolume, 92),
        liveAudioVolume: clampVol(parsed.liveAudioVolume, 100),
        operatorModeLocked: Boolean(parsed.operatorModeLocked),
        autoPrunePastDays:
          typeof parsed.autoPrunePastDays === 'boolean' ? parsed.autoPrunePastDays : true,
      };
    }
  } catch {
    // Ignore storage issues
  }
  return { ...DEFAULT_LOCAL_BROADCAST_PREFS };
}

export function saveLocalBroadcastPrefs(prefs: LocalBroadcastPrefs): LocalBroadcastPrefs {
  const normalized: LocalBroadcastPrefs = {
    defaultAudioVolume: clampVol(prefs.defaultAudioVolume, 100),
    adAudioVolume: clampVol(prefs.adAudioVolume, 92),
    liveAudioVolume: clampVol(prefs.liveAudioVolume, 100),
    operatorModeLocked: Boolean(prefs.operatorModeLocked),
    autoPrunePastDays: Boolean(prefs.autoPrunePastDays),
  };
  try {
    localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore storage quota
  }
  return normalized;
}
