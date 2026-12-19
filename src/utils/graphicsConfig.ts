import {
  GraphicsLiveSnapshot,
  RssFeedSource,
  TickerGraphicsConfig,
  VmixConfig,
} from '../types/broadcast';

export const GRAPHICS_CONFIG_KEY = 'canalflow_graphics_config_v1';
export const GRAPHICS_LIVE_KEY = 'canalflow_graphics_live_v1';
export const GRAPHICS_CHANNEL_NAME = 'canalflow_graphics_bus_v1';

export const CATHOLIC_RSS_PRESETS: Omit<RssFeedSource, 'id' | 'enabled'>[] = [
  {
    name: 'Vatican News (Español)',
    url: 'https://www.vaticannews.va/es.rss.xml',
  },
  {
    name: 'ACI Prensa / EWTN News ES',
    url: 'https://www.ewtnnews.com/es/rss',
  },
  {
    name: 'Zenit (Español)',
    url: 'https://es.zenit.org/feed/',
  },
  {
    name: 'Religión en Libertad',
    url: 'https://www.religionenlibertad.com/rss/portada.xml',
  },
  {
    name: 'Alfa y Omega',
    url: 'https://alfayomega.es/feed/',
  },
  {
    name: 'Aleteia (Español)',
    url: 'https://es.aleteia.org/feed/',
  },
];

export const DEFAULT_GRAPHICS_CONFIG: TickerGraphicsConfig = {
  tickerOverlayChannel: 3, // 1 = Logo, 2 = Títulos en vivo (reservados por el usuario)
  tickerOverlayInputNumber: 7,
  tickerEnabled: true,
  tickerKeepOnDuringAds: false,
  tickerLabel: 'NOTICIAS CATÓLICAS',
  tickerSeparator: '   ✦   ',
  tickerSpeedSec: 65,
  tickerBgColor: '#0B1220',
  tickerAccentColor: '#D97706',
  tickerTextColor: '#F8FAFC',
  tickerFontSizePx: 22,
  tickerRefreshMin: 15,
  tickerManualMessages: [
    'Transmisión regular: Laudes 05:45 · Ángelus 12:00 · Rosario 18:00 · Completas 21:00',
  ],
  rssFeeds: [
    {
      id: 'rss_vatican_es',
      name: 'Vatican News (Español)',
      url: 'https://www.vaticannews.va/es.rss.xml',
      enabled: true,
    },
    {
      id: 'rss_aciprensa',
      name: 'ACI Prensa / EWTN News ES',
      url: 'https://www.ewtnnews.com/es/rss',
      enabled: true,
    },
  ],
  nowPlayingOverlayChannel: 4,
  nowPlayingOverlayInputNumber: 8,
  nowPlayingLabel: 'ESTÁS VIENDO',
  nowPlayingAutoShow: true,
  nowPlayingDurationSec: 12,
  nowPlayingRepeatMin: 10,
  nowPlayingVmixTitleField: 'Headline.Text',
  nowPlayingVmixProgramField: 'Description.Text',
  upNextOverlayChannel: 5,
  upNextOverlayInputNumber: 9,
  upNextLabel: 'A CONTINUACIÓN',
  upNextAutoShow: true,
  upNextLeadSec: 180,
  upNextDurationSec: 12,
  upNextVmixTitleField: 'Headline.Text',
  upNextVmixProgramField: 'Description.Text',
  upNextVmixTimeField: 'Time.Text',
  showClockInTicker: true,
  showStationBadge: true,
  overlayKeyMode: 'transparent',
  tickerVmixBadgeField: 'Badge.Text',
  tickerVmixTextField: 'Headline.Text',
  tickerVmixClockField: 'Clock.Text',
  tickerRotateSec: 8,
  tickerMotionMode: 'scroll',
};

function migrateLegacyRssUrl(url: string): string {
  const clean = url.trim();
  const lower = clean.toLowerCase();
  if (lower === 'https://www.aciprensa.com/rss/noticias' || lower === 'https://www.aciprensa.com/rss/news') {
    return 'https://www.ewtnnews.com/es/rss';
  }
  if (lower === 'https://www.religionenlibertad.com/rss/rss.xml') {
    return 'https://www.religionenlibertad.com/rss/portada.xml';
  }
  return clean;
}

export function loadGraphicsConfig(): TickerGraphicsConfig {
  try {
    const raw = localStorage.getItem(GRAPHICS_CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<TickerGraphicsConfig>;
      return {
        ...DEFAULT_GRAPHICS_CONFIG,
        ...parsed,
        nowPlayingRepeatMin:
          typeof parsed.nowPlayingRepeatMin === 'number'
            ? Math.max(0, parsed.nowPlayingRepeatMin)
            : DEFAULT_GRAPHICS_CONFIG.nowPlayingRepeatMin,
        rssFeeds: Array.isArray(parsed.rssFeeds)
          ? parsed.rssFeeds.map((f) => ({ ...f, url: migrateLegacyRssUrl(f.url || '') }))
          : DEFAULT_GRAPHICS_CONFIG.rssFeeds,
        tickerManualMessages: Array.isArray(parsed.tickerManualMessages)
          ? parsed.tickerManualMessages
          : DEFAULT_GRAPHICS_CONFIG.tickerManualMessages,
      };
    }
  } catch {
    // Ignore storage error
  }
  return DEFAULT_GRAPHICS_CONFIG;
}

export function saveGraphicsConfig(cfg: TickerGraphicsConfig): void {
  try {
    localStorage.setItem(GRAPHICS_CONFIG_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore
  }
  broadcastGraphicsMessage({ type: 'CONFIG_UPDATE', config: cfg });
}

export function loadGraphicsLiveSnapshot(): GraphicsLiveSnapshot | null {
  try {
    const raw = localStorage.getItem(GRAPHICS_LIVE_KEY);
    if (raw) return JSON.parse(raw) as GraphicsLiveSnapshot;
  } catch {
    // Ignore
  }
  return null;
}

export function saveGraphicsLiveSnapshot(snapshot: GraphicsLiveSnapshot): void {
  try {
    localStorage.setItem(GRAPHICS_LIVE_KEY, JSON.stringify(snapshot));
  } catch {
    // Ignore
  }
  broadcastGraphicsMessage({ type: 'LIVE_UPDATE', snapshot });
}

export type GraphicsBusMessage =
  | { type: 'CONFIG_UPDATE'; config: TickerGraphicsConfig }
  | { type: 'LIVE_UPDATE'; snapshot: GraphicsLiveSnapshot };

function broadcastGraphicsMessage(msg: GraphicsBusMessage): void {
  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const ch = new BroadcastChannel(GRAPHICS_CHANNEL_NAME);
      ch.postMessage(msg);
      ch.close();
    }
  } catch {
    // Ignore
  }
}

export interface RssFetchResult {
  feedId: string;
  name: string;
  url: string;
  ok: boolean;
  error?: string;
  items: { title: string; source: string; link?: string; pubDate?: string }[];
}

function parseRssXmlInBrowser(
  xmlText: string,
  fallbackSource: string,
  limitPerFeed: number
): { title: string; source: string; link?: string; pubDate?: string }[] {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    return [];
  }

  const channelTitle =
    doc.querySelector('channel > title')?.textContent?.trim() ||
    doc.querySelector('feed > title')?.textContent?.trim() ||
    fallbackSource;

  const rssItems = Array.from(doc.querySelectorAll('channel > item, item'));
  if (rssItems.length > 0) {
    return rssItems
      .slice(0, limitPerFeed)
      .map((el) => ({
        title: (el.querySelector('title')?.textContent || '').replace(/\s+/g, ' ').trim(),
        source: channelTitle,
        link: (el.querySelector('link')?.textContent || '').trim(),
        pubDate: (el.querySelector('pubDate')?.textContent || '').trim(),
      }))
      .filter((item) => item.title.length > 0);
  }

  const atomEntries = Array.from(doc.querySelectorAll('feed > entry, entry'));
  return atomEntries
    .slice(0, limitPerFeed)
    .map((el) => ({
      title: (el.querySelector('title')?.textContent || '').replace(/\s+/g, ' ').trim(),
      source: channelTitle,
      link:
        el.querySelector('link')?.getAttribute('href')?.trim() ||
        el.querySelector('link')?.textContent?.trim() ||
        '',
      pubDate: (
        el.querySelector('updated')?.textContent ||
        el.querySelector('published')?.textContent ||
        ''
      ).trim(),
    }))
    .filter((item) => item.title.length > 0);
}

async function fetchSingleFeedWithFallback(
  feed: RssFeedSource,
  limitPerFeed: number
): Promise<RssFetchResult> {
  const targetUrl = migrateLegacyRssUrl(feed.url.trim());
  const sourceName = feed.name || targetUrl;

  // 1) Primary: local Express proxy (/api/rss) when running with server.ts
  try {
    const res = await fetch(
      `/api/rss?url=${encodeURIComponent(targetUrl)}&limit=${limitPerFeed}`,
      { signal: AbortSignal.timeout(9000) }
    );
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const rawText = await res.text();
    const looksLikeJson =
      contentType.includes('application/json') || rawText.trim().startsWith('{');

    if (looksLikeJson) {
      const data = JSON.parse(rawText) as {
        ok?: boolean;
        error?: string;
        source?: string;
        items?: { title: string; source: string; link?: string; pubDate?: string }[];
      };
      if (res.ok && data.ok && Array.isArray(data.items)) {
        return {
          feedId: feed.id,
          name: feed.name,
          url: feed.url,
          ok: true,
          items: data.items.map((item) => ({
            ...item,
            source: feed.name || item.source || sourceName,
          })),
        };
      }
      if (!res.ok || data.ok === false) {
        // Only fall through on missing/unavailable proxy; keep real upstream errors
        if (res.status !== 404 && data.error && !/<!doctype/i.test(data.error)) {
          return {
            feedId: feed.id,
            name: feed.name,
            url: feed.url,
            ok: false,
            error: data.error,
            items: [],
          };
        }
      }
    }
    // If server returned HTML (e.g. static SPA hosting without /api/rss), fall through cleanly!
  } catch {
    // Fall through to client-side fallbacks
  }

  // 2) Fallback A: Direct browser fetch (works for CORS-enabled feeds & Electron)
  try {
    const res = await fetch(targetUrl, { signal: AbortSignal.timeout(7000) });
    if (res.ok) {
      const xml = await res.text();
      const items = parseRssXmlInBrowser(xml, sourceName, limitPerFeed);
      if (items.length > 0) {
        return {
          feedId: feed.id,
          name: feed.name,
          url: feed.url,
          ok: true,
          items: items.map((item) => ({ ...item, source: feed.name || item.source })),
        };
      }
    }
  } catch {
    // CORS or network block — try next fallback
  }

  // 3) Fallback B: rss2json public converter (for static/shared SPA deployments)
  try {
    const res = await fetch(
      `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(targetUrl)}`,
      { signal: AbortSignal.timeout(8000) }
    );
    if (res.ok) {
      const data = (await res.json()) as {
        status?: string;
        feed?: { title?: string };
        items?: { title?: string; link?: string; pubDate?: string }[];
      };
      if (data.status === 'ok' && Array.isArray(data.items) && data.items.length > 0) {
        return {
          feedId: feed.id,
          name: feed.name,
          url: feed.url,
          ok: true,
          items: data.items
            .slice(0, limitPerFeed)
            .filter((i) => i.title && i.title.trim())
            .map((i) => ({
              title: (i.title || '').replace(/\s+/g, ' ').trim(),
              source: feed.name || data.feed?.title || sourceName,
              link: i.link || '',
              pubDate: i.pubDate || '',
            })),
        };
      }
    }
  } catch {
    // Try raw CORS proxy next
  }

  // 4) Fallback C: AllOrigins raw XML proxy
  try {
    const res = await fetch(
      `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`,
      { signal: AbortSignal.timeout(9000) }
    );
    if (res.ok) {
      const xml = await res.text();
      const items = parseRssXmlInBrowser(xml, sourceName, limitPerFeed);
      if (items.length > 0) {
        return {
          feedId: feed.id,
          name: feed.name,
          url: feed.url,
          ok: true,
          items: items.map((item) => ({ ...item, source: feed.name || item.source })),
        };
      }
    }
  } catch {
    // All fallbacks failed
  }

  return {
    feedId: feed.id,
    name: feed.name,
    url: feed.url,
    ok: false,
    error:
      'No se pudo leer este feed RSS. Verifica que la URL devuelva XML válido (RSS/Atom) o prueba con los botones rápidos.',
    items: [],
  };
}

export async function fetchAllRssFeeds(
  feeds: RssFeedSource[],
  limitPerFeed = 10
): Promise<RssFetchResult[]> {
  const active = feeds.filter((f) => f.enabled && f.url.trim());
  return Promise.all(active.map((feed) => fetchSingleFeedWithFallback(feed, limitPerFeed)));
}

export function buildOverlayUrl(
  mode: 'ticker' | 'now' | 'next' | 'all',
  vmixConfig?: Pick<VmixConfig, 'connectionMode' | 'bridgeUrl'>,
  keyMode?: 'transparent' | 'green' | 'blue'
): string {
  const base =
    vmixConfig?.connectionMode === 'bridge'
      ? (vmixConfig.bridgeUrl || 'http://127.0.0.1:8090').replace(/\/+$/, '')
      : typeof window !== 'undefined'
        ? window.location.origin
        : 'http://127.0.0.1:3000';
  const suffix = keyMode === 'green' || keyMode === 'blue' ? `?bg=${keyMode}` : '';
  return `${base}/overlay/${mode}${suffix}`;
}

export async function pushGraphicsStateToServer(
  payload: {
    config?: TickerGraphicsConfig;
    snapshot?: GraphicsLiveSnapshot;
  },
  vmixConfig?: Pick<VmixConfig, 'connectionMode' | 'bridgeUrl'>
): Promise<void> {
  const targets = ['/api/graphics/state'];
  if (vmixConfig?.connectionMode === 'bridge') {
    const bridgeBase = (vmixConfig.bridgeUrl || 'http://127.0.0.1:8090').replace(/\/+$/, '');
    const bridgeEndpoint = `${bridgeBase}/api/graphics/state`;
    if (!targets.includes(bridgeEndpoint)) {
      targets.push(bridgeEndpoint);
    }
  }
  const body = JSON.stringify(payload);
  await Promise.all(
    targets.map((url) =>
      fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      }).catch(() => undefined)
    )
  );
}

export async function fetchGraphicsStateFromServer(): Promise<{
  config: TickerGraphicsConfig | null;
  snapshot: GraphicsLiveSnapshot | null;
  updatedAtMs: number;
} | null> {
  try {
    const res = await fetch('/api/graphics/state', { cache: 'no-store' });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      ok?: boolean;
      config?: TickerGraphicsConfig | null;
      snapshot?: GraphicsLiveSnapshot | null;
      updatedAtMs?: number;
    };
    if (!data.ok) return null;
    return {
      config: data.config || null,
      snapshot: data.snapshot || null,
      updatedAtMs: Number(data.updatedAtMs || 0),
    };
  } catch {
    return null;
  }
}

export function buildDataSourceUrl(
  format: 'json' | 'xml',
  vmixConfig?: Pick<VmixConfig, 'connectionMode' | 'bridgeUrl'>
): string {
  const base =
    vmixConfig?.connectionMode === 'bridge'
      ? (vmixConfig.bridgeUrl || 'http://127.0.0.1:8090').replace(/\/+$/, '')
      : typeof window !== 'undefined'
        ? window.location.origin
        : 'http://127.0.0.1:3000';
  return `${base}/api/rss/ticker.${format}`;
}

export async function saveXamlAssetToBridge(
  mode: 'ticker' | 'now' | 'next',
  filename: string,
  xamlContent: string,
  vmixConfig?: Pick<VmixConfig, 'connectionMode' | 'bridgeUrl'>
): Promise<{ ok: boolean; filePath?: string; error?: string }> {
  if (vmixConfig?.connectionMode !== 'bridge') {
    return { ok: false, error: 'Se requiere modo Puente local para guardar el archivo en la PC de vMix.' };
  }
  const bridgeBase = (vmixConfig.bridgeUrl || 'http://127.0.0.1:8090').replace(/\/+$/, '');
  try {
    const res = await fetch(`${bridgeBase}/api/graphics/save-xaml/${mode}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, content: xamlContent }),
      signal: AbortSignal.timeout(5000),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; filePath?: string; error?: string };
    if (!res.ok || !data.ok || !data.filePath) {
      return {
        ok: false,
        error: data.error || 'Actualiza y reinicia tu vmix-bridge.mjs para guardar archivos .xaml automáticamente.',
      };
    }
    return { ok: true, filePath: data.filePath };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'No se pudo conectar con vmix-bridge.mjs',
    };
  }
}

export async function savePngAssetToBridge(
  mode: 'ticker' | 'now' | 'next' | 'all',
  filename: string,
  dataUrl: string,
  vmixConfig?: Pick<VmixConfig, 'connectionMode' | 'bridgeUrl'>
): Promise<{ ok: boolean; filePath?: string; error?: string }> {
  if (vmixConfig?.connectionMode !== 'bridge') {
    return { ok: false, error: 'Se requiere modo Puente local para guardar PNG en la PC de vMix.' };
  }
  const bridgeBase = (vmixConfig.bridgeUrl || 'http://127.0.0.1:8090').replace(/\/+$/, '');
  try {
    const res = await fetch(`${bridgeBase}/api/graphics/save-png/${mode}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ filename, dataUrl }),
      signal: AbortSignal.timeout(5000),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; filePath?: string; error?: string };
    if (!res.ok || !data.ok || !data.filePath) {
      return {
        ok: false,
        error: data.error || 'Actualiza y reinicia tu vmix-bridge.mjs para guardar imágenes PNG automáticamente.',
      };
    }
    return { ok: true, filePath: data.filePath };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'No se pudo conectar con vmix-bridge.mjs',
    };
  }
}

