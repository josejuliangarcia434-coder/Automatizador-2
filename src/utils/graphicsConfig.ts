import { GraphicsLiveSnapshot, OverlayGraphicsConfig, VmixConfig } from '../types/broadcast';
import { isElectronDesktop } from './localMediaScanner';

export const GRAPHICS_STORAGE_KEY = 'canalflow_graphics_overlays_v2';
const LEGACY_STORAGE_KEY = 'canalflow_graphics_ticker_cfg_v1';
export const GRAPHICS_SNAPSHOT_KEY = 'canalflow_graphics_live_snapshot_v1';

// vMix HD 30.0.0.44 x64 supports all 8 Overlay channels (1-8).
// Channels 1 & 2 are reserved by the user for Logo and Live Titles.
export const DEFAULT_GRAPHICS_CONFIG: OverlayGraphicsConfig = {
  bgColor: '#0B1220',
  accentColor: '#D97706',
  textColor: '#F8FAFC',
  showStationBadge: true,
  overlayKeyMode: 'transparent',
  nowPlayingOverlayChannel: 4,
  nowPlayingOverlayInputNumber: 0,
  nowPlayingLabel: 'ESTÁS VIENDO',
  nowPlayingCustomTitle: '',
  nowPlayingCustomSubtitle: '',
  nowPlayingAutoShow: true,
  nowPlayingDurationSec: 12,
  nowPlayingRepeatMin: 15,
  nowPlayingVmixTitleField: 'Headline.Text',
  nowPlayingVmixProgramField: 'Description.Text',
  upNextOverlayChannel: 5,
  upNextOverlayInputNumber: 0,
  upNextLabel: 'A CONTINUACIÓN',
  upNextCustomTitle: '',
  upNextCustomSubtitle: '',
  upNextCustomTime: '',
  upNextAutoShow: true,
  upNextLeadSec: 90,
  upNextDurationSec: 15,
  upNextVmixTitleField: 'Headline.Text',
  upNextVmixProgramField: 'Description.Text',
  upNextVmixTimeField: 'Time.Text',
  customTitles: [],
};

export function loadGraphicsConfig(): OverlayGraphicsConfig {
  try {
    const raw =
      localStorage.getItem(GRAPHICS_STORAGE_KEY) || localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_GRAPHICS_CONFIG };
    const parsed = JSON.parse(raw) as Partial<OverlayGraphicsConfig> & {
      tickerBgColor?: string;
      tickerAccentColor?: string;
      tickerTextColor?: string;
    };
    return {
      bgColor: parsed.bgColor || parsed.tickerBgColor || DEFAULT_GRAPHICS_CONFIG.bgColor,
      accentColor:
        parsed.accentColor || parsed.tickerAccentColor || DEFAULT_GRAPHICS_CONFIG.accentColor,
      textColor: parsed.textColor || parsed.tickerTextColor || DEFAULT_GRAPHICS_CONFIG.textColor,
      showStationBadge:
        typeof parsed.showStationBadge === 'boolean'
          ? parsed.showStationBadge
          : DEFAULT_GRAPHICS_CONFIG.showStationBadge,
      overlayKeyMode:
        parsed.overlayKeyMode === 'green' || parsed.overlayKeyMode === 'blue'
          ? parsed.overlayKeyMode
          : 'transparent',
      nowPlayingOverlayChannel: Math.max(
        1,
        Math.min(8, Number(parsed.nowPlayingOverlayChannel) || 4)
      ),
      nowPlayingOverlayInputNumber: Math.max(
        0,
        Math.min(200, Number(parsed.nowPlayingOverlayInputNumber) || 0)
      ),
      nowPlayingLabel: parsed.nowPlayingLabel || DEFAULT_GRAPHICS_CONFIG.nowPlayingLabel,
      nowPlayingCustomTitle:
        typeof parsed.nowPlayingCustomTitle === 'string' ? parsed.nowPlayingCustomTitle : '',
      nowPlayingCustomSubtitle:
        typeof parsed.nowPlayingCustomSubtitle === 'string' ? parsed.nowPlayingCustomSubtitle : '',
      nowPlayingAutoShow:
        typeof parsed.nowPlayingAutoShow === 'boolean'
          ? parsed.nowPlayingAutoShow
          : DEFAULT_GRAPHICS_CONFIG.nowPlayingAutoShow,
      nowPlayingDurationSec: Math.max(
        0,
        Math.min(300, Number(parsed.nowPlayingDurationSec ?? 12))
      ),
      nowPlayingRepeatMin: Math.max(
        0,
        Math.min(180, Number(parsed.nowPlayingRepeatMin ?? 15))
      ),
      nowPlayingVmixTitleField:
        parsed.nowPlayingVmixTitleField || DEFAULT_GRAPHICS_CONFIG.nowPlayingVmixTitleField,
      nowPlayingVmixProgramField:
        parsed.nowPlayingVmixProgramField || DEFAULT_GRAPHICS_CONFIG.nowPlayingVmixProgramField,
      upNextOverlayChannel: Math.max(
        1,
        Math.min(8, Number(parsed.upNextOverlayChannel) || 5)
      ),
      upNextOverlayInputNumber: Math.max(
        0,
        Math.min(200, Number(parsed.upNextOverlayInputNumber) || 0)
      ),
      upNextLabel: parsed.upNextLabel || DEFAULT_GRAPHICS_CONFIG.upNextLabel,
      upNextCustomTitle:
        typeof parsed.upNextCustomTitle === 'string' ? parsed.upNextCustomTitle : '',
      upNextCustomSubtitle:
        typeof parsed.upNextCustomSubtitle === 'string' ? parsed.upNextCustomSubtitle : '',
      upNextCustomTime:
        typeof parsed.upNextCustomTime === 'string' ? parsed.upNextCustomTime : '',
      upNextAutoShow:
        typeof parsed.upNextAutoShow === 'boolean'
          ? parsed.upNextAutoShow
          : DEFAULT_GRAPHICS_CONFIG.upNextAutoShow,
      upNextLeadSec: Math.max(10, Math.min(600, Number(parsed.upNextLeadSec ?? 90))),
      upNextDurationSec: Math.max(5, Math.min(180, Number(parsed.upNextDurationSec ?? 15))),
      upNextVmixTitleField:
        parsed.upNextVmixTitleField || DEFAULT_GRAPHICS_CONFIG.upNextVmixTitleField,
      upNextVmixProgramField:
        parsed.upNextVmixProgramField || DEFAULT_GRAPHICS_CONFIG.upNextVmixProgramField,
      upNextVmixTimeField:
        parsed.upNextVmixTimeField || DEFAULT_GRAPHICS_CONFIG.upNextVmixTimeField,
      customTitles: Array.isArray(parsed.customTitles)
        ? parsed.customTitles
            .filter((t) => t && typeof t.id === 'string')
            .map((t) => ({
              id: t.id,
              badge: typeof t.badge === 'string' ? t.badge : 'TÍTULO',
              title: typeof t.title === 'string' ? t.title : '',
              subtitle: typeof t.subtitle === 'string' ? t.subtitle : '',
              overlayChannel: Math.max(1, Math.min(8, Number(t.overlayChannel) || 6)),
              inputNumber: Math.max(0, Math.min(200, Number(t.inputNumber) || 0)),
              vmixTitleField:
                typeof t.vmixTitleField === 'string' && t.vmixTitleField
                  ? t.vmixTitleField
                  : 'Label.Text',
              vmixProgramField:
                typeof t.vmixProgramField === 'string' && t.vmixProgramField
                  ? t.vmixProgramField
                  : 'Program.Text',
              vmixSubtitleField:
                typeof t.vmixSubtitleField === 'string' ? t.vmixSubtitleField : 'Subtitle.Text',
              accentColor:
                typeof t.accentColor === 'string' && t.accentColor ? t.accentColor : '#D97706',
              position:
                t.position === 'bottom-right' ||
                t.position === 'top-left' ||
                t.position === 'top-right'
                  ? t.position
                  : 'bottom-left',
              visible: Boolean(t.visible),
            }))
        : [],
    };
  } catch {
    return { ...DEFAULT_GRAPHICS_CONFIG };
  }
}

export function saveGraphicsConfig(cfg: OverlayGraphicsConfig): void {
  try {
    localStorage.setItem(GRAPHICS_STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore storage quota errors
  }
}

export function writeGraphicsSnapshot(snapshot: GraphicsLiveSnapshot): void {
  try {
    localStorage.setItem(GRAPHICS_SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore storage quota errors
  }
}

export function readGraphicsSnapshot(): GraphicsLiveSnapshot | null {
  try {
    const raw = localStorage.getItem(GRAPHICS_SNAPSHOT_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as GraphicsLiveSnapshot;
  } catch {
    return null;
  }
}

export function getOverlayApiBaseUrl(vmixConfig?: VmixConfig | null): string {
  if (isElectronDesktop()) {
    return 'http://127.0.0.1:8090';
  }
  if (vmixConfig?.connectionMode === 'bridge' && vmixConfig.bridgeUrl) {
    try {
      const u = new URL(vmixConfig.bridgeUrl);
      return `${u.protocol}//${u.host}`;
    } catch {
      return 'http://127.0.0.1:8090';
    }
  }
  if (typeof window !== 'undefined' && window.location.origin) {
    return window.location.origin;
  }
  return 'http://127.0.0.1:8090';
}

export function buildOverlayUrl(
  mode: 'now' | 'next' | 'all',
  vmixConfig?: VmixConfig | null,
  keyMode?: 'transparent' | 'green' | 'blue'
): string {
  const base = getOverlayApiBaseUrl(vmixConfig);
  const query = keyMode && keyMode !== 'transparent' ? `?bg=${keyMode}` : '';
  if (
    isElectronDesktop() ||
    (vmixConfig?.connectionMode === 'bridge' && vmixConfig.bridgeUrl)
  ) {
    return `${base}/overlay/${mode}${query}`;
  }
  return `${base}/?overlay=${mode}${keyMode && keyMode !== 'transparent' ? `&bg=${keyMode}` : ''}`;
}

export async function pushGraphicsStateToLocalServer(
  config: OverlayGraphicsConfig,
  snapshot: GraphicsLiveSnapshot,
  vmixConfig?: VmixConfig | null
): Promise<void> {
  const payload = JSON.stringify({ config, snapshot });
  const targets = new Set<string>();

  if (typeof window !== 'undefined' && window.location.origin.startsWith('http')) {
    targets.add(`${window.location.origin}/api/graphics/state`);
  }
  if (vmixConfig?.connectionMode === 'bridge' && vmixConfig.bridgeUrl) {
    try {
      const u = new URL(vmixConfig.bridgeUrl);
      targets.add(`${u.protocol}//${u.host}/api/graphics/state`);
    } catch {
      // Ignore malformed URL
    }
  }
  if (isElectronDesktop()) {
    targets.add('http://127.0.0.1:8090/api/graphics/state');
  }

  for (const url of targets) {
    try {
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
        signal: AbortSignal.timeout(2000),
      });
    } catch {
      // Silent best-effort sync
    }
  }
}

export async function fetchGraphicsStateFromServer(): Promise<{
  config: OverlayGraphicsConfig | null;
  snapshot: GraphicsLiveSnapshot | null;
} | null> {
  try {
    const res = await fetch('/api/graphics/state', {
      cache: 'no-store',
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      config?: OverlayGraphicsConfig | null;
      snapshot?: GraphicsLiveSnapshot | null;
    };
    if (!data?.ok) return null;
    return {
      config: data.config || null,
      snapshot: data.snapshot || null,
    };
  } catch {
    return null;
  }
}
