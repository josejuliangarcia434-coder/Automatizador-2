import { VmixConfig } from '../types/broadcast';

export type GraphicsVmixEndpointConfig = Pick<VmixConfig, 'connectionMode' | 'bridgeUrl'>;

export type GraphicsPosition = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';
export type GraphicsLowerThirdMode = 'now' | 'music' | 'next' | 'live' | 'prayer' | 'alert';

export interface GraphicsFeedItem {
  id: string;
  name: string;
  url: string;
  description?: string;
}

export interface GraphicsLowerThirdState {
  visible: boolean;
  mode: GraphicsLowerThirdMode;
  label: string;
  title: string;
  sub: string;
  position: GraphicsPosition;
  offsetX: number;
  offsetY: number;
  scale: number;
}

export interface GraphicsClockState {
  visible: boolean;
  showSeconds: boolean;
  showDate: boolean;
  hour12: boolean;
  position: GraphicsPosition;
  offsetX: number;
  offsetY: number;
  scale: number;
}

export interface GraphicsWeatherState {
  visible: boolean;
  city: string;
  lat: number | null;
  lon: number | null;
  unit: 'C' | 'F';
  position: GraphicsPosition;
  offsetX: number;
  offsetY: number;
  scale: number;
  refreshToken?: number;
}

export interface GraphicsTickerState {
  visible: boolean;
  badge: string;
  speedSec: number;
  feeds: string[];
  customMessages: string[];
  position: 'bottom' | 'top';
  offsetY: number;
}

export interface GraphicsEngineState {
  accentColor: string;
  lowerThird: GraphicsLowerThirdState;
  clock: GraphicsClockState;
  weather: GraphicsWeatherState;
  ticker: GraphicsTickerState;
  updatedAt?: number;
}

export interface GraphicsEngineSettings extends GraphicsEngineState {
  autoSyncLowerThird: boolean;
  autoDurationSec: number;
  autoDelaySec: number;
  autoRepeatMin: number;
  feedLibrary: GraphicsFeedItem[];
}

export interface CatholicRssPreset {
  id: string;
  name: string;
  url: string;
  description: string;
}

export const CATHOLIC_RSS_PRESETS: CatholicRssPreset[] = [
  {
    id: 'vatican-es',
    name: 'Vatican News (ES)',
    url: 'https://www.vaticannews.va/es.rss.xml',
    description: 'Noticias oficiales de la Santa Sede en español.',
  },
  {
    id: 'aciprensa',
    name: 'ACI Prensa',
    url: 'https://www.aciprensa.com/rss/noticias',
    description: 'Actualidad católica de América Latina y el mundo.',
  },
  {
    id: 'zenit-es',
    name: 'Zenit (ES)',
    url: 'https://es.zenit.org/feed/',
    description: 'El mundo visto desde Roma.',
  },
  {
    id: 'infocatolica',
    name: 'InfoCatólica',
    url: 'https://www.infocatolica.com/?t=rss',
    description: 'Noticias y opinión católica en español.',
  },
];

export const GRAPHICS_STORAGE_KEY = 'canalflow_graphics_engine_v1';

export const DEFAULT_GRAPHICS_SETTINGS: GraphicsEngineSettings = {
  autoSyncLowerThird: true,
  autoDurationSec: 12,
  autoDelaySec: 10,
  autoRepeatMin: 10,
  feedLibrary: CATHOLIC_RSS_PRESETS.map((p) => ({ ...p })),
  accentColor: '#f59e0b',
  lowerThird: {
    visible: false,
    mode: 'now',
    label: 'ESTÁS VIENDO',
    title: '',
    sub: '',
    position: 'bottom-left',
    offsetX: 56,
    offsetY: 82,
    scale: 1,
  },
  clock: {
    visible: true,
    showSeconds: false,
    showDate: true,
    hour12: true,
    position: 'top-right',
    offsetX: 48,
    offsetY: 40,
    scale: 1,
  },
  weather: {
    visible: false,
    city: '',
    lat: null,
    lon: null,
    unit: 'C',
    position: 'top-right',
    offsetX: 250,
    offsetY: 40,
    scale: 1,
    refreshToken: 0,
  },
  ticker: {
    visible: true,
    badge: 'NOTICIAS CATÓLICAS',
    speedSec: 65,
    feeds: ['https://www.vaticannews.va/es.rss.xml'],
    customMessages: [],
    position: 'bottom',
    offsetY: 0,
  },
};

function labelFromFeedUrl(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url.slice(0, 32);
  }
}

export function loadGraphicsSettings(): GraphicsEngineSettings {
  try {
    const raw = localStorage.getItem(GRAPHICS_STORAGE_KEY);
    if (!raw) return DEFAULT_GRAPHICS_SETTINGS;
    const p = JSON.parse(raw) as Partial<GraphicsEngineSettings>;
    const savedFeeds = Array.isArray(p.ticker?.feeds)
      ? p.ticker.feeds.filter((u): u is string => typeof u === 'string' && /^https?:\/\//i.test(u))
      : DEFAULT_GRAPHICS_SETTINGS.ticker.feeds;

    // Respect explicit empty array so deleted presets stay deleted across reloads
    const baseLibrary: GraphicsFeedItem[] = Array.isArray(p.feedLibrary)
      ? p.feedLibrary
          .filter((f): f is GraphicsFeedItem => Boolean(f && typeof f.url === 'string' && /^https?:\/\//i.test(f.url)))
          .map((f) => ({
            id: typeof f.id === 'string' && f.id.trim() ? f.id.trim() : `feed-${Date.now()}`,
            name: typeof f.name === 'string' && f.name.trim() ? f.name.trim() : labelFromFeedUrl(f.url),
            url: f.url.trim(),
            ...(typeof f.description === 'string' && f.description.trim()
              ? { description: f.description.trim() }
              : {}),
          }))
      : CATHOLIC_RSS_PRESETS.map((preset) => ({ ...preset }));

    const mergedLibrary = [...baseLibrary];
    const seenUrls = new Set(mergedLibrary.map((f) => f.url));
    savedFeeds.forEach((url, idx) => {
      if (!seenUrls.has(url)) {
        seenUrls.add(url);
        mergedLibrary.push({
          id: `custom-${idx}-${Date.now()}`,
          name: labelFromFeedUrl(url),
          url,
        });
      }
    });

    return {
      autoSyncLowerThird: p.autoSyncLowerThird !== false,
      autoDurationSec: Math.max(4, Math.min(60, Number(p.autoDurationSec) || 12)),
      autoDelaySec:
        typeof p.autoDelaySec === 'number' && Number.isFinite(p.autoDelaySec)
          ? Math.max(0, Math.min(300, Math.round(p.autoDelaySec)))
          : DEFAULT_GRAPHICS_SETTINGS.autoDelaySec,
      autoRepeatMin:
        typeof p.autoRepeatMin === 'number' && Number.isFinite(p.autoRepeatMin)
          ? Math.max(0, Math.min(120, Math.round(p.autoRepeatMin)))
          : DEFAULT_GRAPHICS_SETTINGS.autoRepeatMin,
      feedLibrary: mergedLibrary,
      accentColor:
        typeof p.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(p.accentColor)
          ? p.accentColor
          : DEFAULT_GRAPHICS_SETTINGS.accentColor,
      lowerThird: { ...DEFAULT_GRAPHICS_SETTINGS.lowerThird, ...(p.lowerThird || {}) },
      clock: { ...DEFAULT_GRAPHICS_SETTINGS.clock, ...(p.clock || {}) },
      weather: { ...DEFAULT_GRAPHICS_SETTINGS.weather, ...(p.weather || {}) },
      ticker: {
        ...DEFAULT_GRAPHICS_SETTINGS.ticker,
        ...(p.ticker || {}),
        feeds: savedFeeds.slice(0, 12),
        customMessages: Array.isArray(p.ticker?.customMessages) ? p.ticker.customMessages : [],
      },
    };
  } catch {
    return DEFAULT_GRAPHICS_SETTINGS;
  }
}

export function saveGraphicsSettings(settings: GraphicsEngineSettings): void {
  try {
    localStorage.setItem(GRAPHICS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore quota errors
  }
}

export function toPublicGraphicsState(settings: GraphicsEngineSettings): GraphicsEngineState {
  return {
    accentColor: settings.accentColor,
    lowerThird: { ...settings.lowerThird },
    clock: { ...settings.clock },
    weather: { ...settings.weather },
    ticker: {
      visible: settings.ticker.visible,
      badge: settings.ticker.badge,
      speedSec: settings.ticker.speedSec,
      feeds: [...settings.ticker.feeds],
      customMessages: [...settings.ticker.customMessages],
      position: settings.ticker.position === 'top' ? 'top' : 'bottom',
      offsetY: Number(settings.ticker.offsetY) || 0,
    },
    updatedAt: Date.now(),
  };
}

export function getGraphicsApiBase(config: GraphicsVmixEndpointConfig): string {
  const isElectron =
    typeof window !== 'undefined' && Boolean((window as unknown as { canalflowDesktop?: unknown }).canalflowDesktop);
  if (config.connectionMode === 'bridge' && config.bridgeUrl?.trim()) {
    return config.bridgeUrl.trim().replace(/\/+$/, '');
  }
  if (isElectron) {
    return 'http://127.0.0.1:8090';
  }
  return '';
}

export function getGraphicsEngineUrl(config: GraphicsVmixEndpointConfig): string {
  const isElectron =
    typeof window !== 'undefined' && Boolean((window as unknown as { canalflowDesktop?: unknown }).canalflowDesktop);
  const bridgeBase = config.bridgeUrl?.trim().replace(/\/+$/, '') || '';
  if (isElectron) {
    return 'http://127.0.0.1:8090/graphics';
  }
  const baseUrl = typeof window !== 'undefined' ? window.location.origin : '';
  const pathBase =
    typeof window !== 'undefined' && window.location.pathname.startsWith('/Automatizador')
      ? '/Automatizador/'
      : '/';
  const bridgeParam = bridgeBase ? `?bridge=${encodeURIComponent(bridgeBase)}` : '';
  return `${baseUrl}${pathBase}graphics.html${bridgeParam}`;
}

export async function pushGraphicsEngineState(
  config: GraphicsVmixEndpointConfig,
  state: GraphicsEngineState
): Promise<boolean> {
  const base = getGraphicsApiBase(config);
  const url = `${base}/api/graphics`;
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
      signal: AbortSignal.timeout(2500),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export interface CityGeoResult {
  name: string;
  admin1?: string;
  country?: string;
  latitude: number;
  longitude: number;
  label: string;
}

export interface LiveWeatherReading {
  temp: number;
  code: number;
  fetchedAt: number;
}

export function weatherLabelEs(code: number): string {
  if (code === 0) return 'Despejado';
  if (code === 1 || code === 2) return 'Parc. nublado';
  if (code === 3) return 'Nublado';
  if (code === 45 || code === 48) return 'Neblina';
  if (code >= 51 && code <= 67) return 'Lluvia';
  if (code >= 71 && code <= 77) return 'Nieve';
  if (code >= 80 && code <= 82) return 'Chubascos';
  if (code >= 85 && code <= 86) return 'Nieve';
  if (code >= 95) return 'Tormenta';
  return 'Clima';
}

export async function fetchLiveWeather(
  lat: number,
  lon: number,
  unit: 'C' | 'F'
): Promise<LiveWeatherReading | null> {
  const unitParam = unit === 'F' ? '&temperature_unit=fahrenheit' : '';
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${encodeURIComponent(lat)}&longitude=${encodeURIComponent(lon)}&current=temperature_2m,weather_code${unitParam}`;
  try {
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    if (!data?.current || typeof data.current.temperature_2m !== 'number') return null;
    return {
      temp: data.current.temperature_2m,
      code: Number(data.current.weather_code || 0),
      fetchedAt: Date.now(),
    };
  } catch {
    return null;
  }
}

export async function searchCityCoords(query: string): Promise<CityGeoResult[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=5&language=es&format=json`;
  const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    results?: Array<{
      name: string;
      admin1?: string;
      country?: string;
      latitude: number;
      longitude: number;
    }>;
  };
  return (data.results || []).map((r) => ({
    name: r.name,
    admin1: r.admin1,
    country: r.country,
    latitude: r.latitude,
    longitude: r.longitude,
    label: [r.name, r.admin1, r.country].filter(Boolean).join(', '),
  }));
}
