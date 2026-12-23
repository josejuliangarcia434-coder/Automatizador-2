import { VmixConfig } from '../types/broadcast';

export type GraphicsVmixEndpointConfig = Pick<VmixConfig, 'connectionMode' | 'bridgeUrl'>;

export type GraphicsPosition = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';
export type GraphicsLowerThirdMode = 'now' | 'music' | 'next' | 'live' | 'prayer' | 'alert';

export interface GraphicsLiveTemplate {
  id: string;
  name: string;
  mode: GraphicsLowerThirdMode;
  label: string;
  title: string;
  sub: string;
  durationSec: number; // 0 = permanecer fijo hasta pulsar Ocultar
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
  customTemplates: GraphicsLiveTemplate[];
}

export const DEFAULT_LIVE_TEMPLATES: GraphicsLiveTemplate[] = [
  {
    id: 'tpl-live-main',
    name: 'Transmisión en Vivo',
    mode: 'live',
    label: 'EN VIVO',
    title: 'Santa Misa Dominical',
    sub: 'Desde la Catedral Metropolitana',
    durationSec: 0,
  },
  {
    id: 'tpl-guest',
    name: 'Invitado / Expositor',
    mode: 'now',
    label: 'INVITADO ESPECIAL',
    title: 'P. Juan Pérez',
    sub: 'Párroco invitado · Reflexión del día',
    durationSec: 12,
  },
  {
    id: 'tpl-gospel',
    name: 'Lectura / Evangelio',
    mode: 'prayer',
    label: 'PALABRA DE DIOS',
    title: 'Evangelio según San Lucas',
    sub: 'Capítulo 1, versículos 26-38',
    durationSec: 0,
  },
  {
    id: 'tpl-intention',
    name: 'Intención / Oración',
    mode: 'prayer',
    label: 'EN ORACIÓN',
    title: 'Por las familias y los enfermos',
    sub: 'Envía tu intención en los comentarios',
    durationSec: 15,
  },
  {
    id: 'tpl-alert',
    name: 'Aviso Urgente',
    mode: 'alert',
    label: 'AVISO IMPORTANTE',
    title: 'Cambio en la programación',
    sub: 'Volvemos en unos minutos',
    durationSec: 0,
  },
  {
    id: 'tpl-section',
    name: 'Sección / Tema',
    mode: 'next',
    label: 'TEMA DEL DÍA',
    title: 'Preguntas y Respuestas',
    sub: 'Participa en vivo con nosotros',
    durationSec: 12,
  },
];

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
  customTemplates: DEFAULT_LIVE_TEMPLATES,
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

export function loadGraphicsSettings(): GraphicsEngineSettings {
  try {
    const raw = localStorage.getItem(GRAPHICS_STORAGE_KEY);
    if (!raw) return DEFAULT_GRAPHICS_SETTINGS;
    const p = JSON.parse(raw) as Partial<GraphicsEngineSettings>;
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
      customTemplates:
        Array.isArray(p.customTemplates) && p.customTemplates.length > 0
          ? p.customTemplates
          : DEFAULT_LIVE_TEMPLATES,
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
        feeds: Array.isArray(p.ticker?.feeds) ? p.ticker.feeds : DEFAULT_GRAPHICS_SETTINGS.ticker.feeds,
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
