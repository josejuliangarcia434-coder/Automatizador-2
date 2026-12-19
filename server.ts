import express from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { buildStandaloneOverlayHtml } from './src/utils/standaloneOverlayHtml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

interface RssHeadline {
  title: string;
  link: string;
  pubDate: string;
  source: string;
}

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map(Number);
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    if (lower === '::1' || lower === '::' || lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80:')) {
      return true;
    }
    if (lower.startsWith('::ffff:')) {
      return isPrivateIp(lower.slice(7));
    }
    return false;
  }
  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se permiten URLs http:// o https://');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Host no permitido');
  }
  if (net.isIP(hostname) && isPrivateIp(hostname)) {
    throw new Error('Dirección IP privada no permitida');
  }
  try {
    const records = await dns.lookup(hostname, { all: true });
    if (records.some((r) => isPrivateIp(r.address))) {
      throw new Error('La URL apunta a una red interna');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('interna')) {
      throw err;
    }
  }
  return parsed;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) && n > 0 ? String.fromCharCode(n) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const n = parseInt(hex, 16);
      return Number.isFinite(n) && n > 0 ? String.fromCharCode(n) : '';
    })
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tagName: string): string {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = block.match(re);
  return match ? decodeXmlEntities(match[1]) : '';
}

function extractAtomLink(block: string): string {
  const hrefMatch = block.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
  if (hrefMatch) return hrefMatch[1].trim();
  return extractTag(block, 'link');
}

function parseFeedXml(xml: string, fallbackSource: string, maxItems = 15): RssHeadline[] {
  const channelTitleMatch = xml.match(/<channel[^>]*>[\s\S]*?<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
  const feedTitleMatch = xml.match(/<feed[^>]*>[\s\S]*?<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
  const source =
    decodeXmlEntities(channelTitleMatch?.[1] || feedTitleMatch?.[1] || fallbackSource).slice(0, 80) ||
    fallbackSource;

  const items: RssHeadline[] = [];
  const rssMatches = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];

  if (rssMatches.length > 0) {
    for (const raw of rssMatches.slice(0, maxItems)) {
      const title = extractTag(raw, 'title').slice(0, 220);
      if (!title) continue;
      const link = extractTag(raw, 'link').slice(0, 400);
      const pubDate = extractTag(raw, 'pubDate').slice(0, 80);
      items.push({ title, link, pubDate, source });
    }
    return items;
  }

  const atomMatches = xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) || [];
  for (const raw of atomMatches.slice(0, maxItems)) {
    const title = extractTag(raw, 'title').slice(0, 220);
    if (!title) continue;
    const link = extractAtomLink(raw).slice(0, 400);
    const pubDate = (extractTag(raw, 'updated') || extractTag(raw, 'published')).slice(0, 80);
    items.push({ title, link, pubDate, source });
  }
  return items;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  let liveGraphicsState: {
    config: Record<string, unknown> | null;
    snapshot: Record<string, unknown> | null;
    updatedAtMs: number;
  } = {
    config: null,
    snapshot: null,
    updatedAtMs: 0,
  };

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  app.options('/api/graphics/state', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.status(204).end();
  });

  app.get('/api/graphics/state', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, ...liveGraphicsState });
  });

  app.post('/api/graphics/state', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const body = req.body as {
      config?: Record<string, unknown> | null;
      snapshot?: Record<string, unknown> | null;
    } | null;
    if (body && typeof body === 'object') {
      if (body.config && typeof body.config === 'object') {
        liveGraphicsState.config = body.config;
      }
      if (body.snapshot && typeof body.snapshot === 'object') {
        liveGraphicsState.snapshot = body.snapshot;
      }
      liveGraphicsState.updatedAtMs = Date.now();
    }
    res.json({ ok: true, updatedAtMs: liveGraphicsState.updatedAtMs });
  });

  app.get('/overlay/:mode', (req, res) => {
    const raw = String(req.params.mode || 'all').toLowerCase();
    const mode =
      raw === 'ticker' || raw === 'now' || raw === 'next' ? raw : 'all';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(buildStandaloneOverlayHtml(mode));
  });

  const escapeXmlOut = (text: string) =>
    String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');

  const buildTickerRows = () => {
    const cfg = (liveGraphicsState.config || {}) as Record<string, unknown>;
    const live = (liveGraphicsState.snapshot || {}) as Record<string, unknown>;
    const badge = String(cfg.tickerLabel || 'NOTICIAS CATÓLICAS');
    const nowTitle = String(live.nowTitle || live.stationName || 'En emisión');
    const nextTitle = String(live.nextTitle || '');
    const nextTime = live.nextStartTime ? String(live.nextStartTime).slice(0, 5) : '';
    const manual = Array.isArray(cfg.tickerManualMessages)
      ? cfg.tickerManualMessages.map((s) => String(s || '').trim()).filter(Boolean)
      : [];
    const heads = Array.isArray(live.headlines)
      ? live.headlines.filter((h) => h && typeof h === 'object' && String((h as Record<string, unknown>).title || '').trim())
      : [];
    const rows: { badge: string; source: string; text: string; nowTitle: string; nextTitle: string; nextTime: string }[] = [];
    manual.forEach((m) => rows.push({ badge, source: 'Canal', text: m, nowTitle, nextTitle, nextTime }));
    heads.forEach((h) => {
      const rec = h as Record<string, unknown>;
      rows.push({
        badge,
        source: String(rec.source || 'Noticias'),
        text: String(rec.title || '').trim(),
        nowTitle,
        nextTitle,
        nextTime,
      });
    });
    if (rows.length === 0) {
      rows.push({ badge, source: 'CanalFlow', text: 'Señal en vivo · Noticias católicas', nowTitle, nextTitle, nextTime });
    }
    return rows;
  };

  app.get('/api/rss/ticker.json', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.json(buildTickerRows());
  });

  app.get('/api/rss/ticker.xml', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    const rows = buildTickerRows();
    const xml =
      '<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>CanalFlow Ticker</title>' +
      rows
        .map(
          (r) =>
            `<item><title>${escapeXmlOut(r.text)}</title><source>${escapeXmlOut(r.source)}</source><badge>${escapeXmlOut(r.badge)}</badge><nowTitle>${escapeXmlOut(r.nowTitle)}</nowTitle><nextTitle>${escapeXmlOut(r.nextTitle)}</nextTitle><nextTime>${escapeXmlOut(r.nextTime)}</nextTime></item>`
        )
        .join('') +
      '</channel></rss>';
    res.send(xml);
  });

  app.get('/api/rss', async (req, res) => {
    const rawUrl = String(req.query.url || '').trim();
    const limitParam = Math.max(1, Math.min(30, Number(req.query.limit) || 12));
    if (!rawUrl) {
      res.status(400).json({ ok: false, error: 'Falta el parámetro url', items: [] });
      return;
    }

    try {
      const safeUrl = await assertSafeExternalUrl(rawUrl);
      const upstream = await fetch(safeUrl.toString(), {
        method: 'GET',
        redirect: 'follow',
        headers: {
          'User-Agent': 'CanalFlowTV-RSS/1.0 (+Broadcast Ticker Reader)',
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
        },
        signal: AbortSignal.timeout(7000),
      });

      if (!upstream.ok) {
        res.status(502).json({
          ok: false,
          error: `El sitio RSS respondió HTTP ${upstream.status}`,
          items: [],
        });
        return;
      }

      const xml = await upstream.text();
      if (!xml.trim()) {
        res.status(502).json({ ok: false, error: 'Feed RSS vacío', items: [] });
        return;
      }

      const items = parseFeedXml(xml, safeUrl.hostname, limitParam);
      res.setHeader('Cache-Control', 'public, max-age=180');
      res.json({
        ok: true,
        fetchedAt: new Date().toISOString(),
        source: items[0]?.source || safeUrl.hostname,
        items,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'No se pudo leer el RSS',
        items: [],
      });
    }
  });

  if (!IS_PROD) {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[CanalFlow Server] Escuchando en http://0.0.0.0:${PORT}`);
  });
}

void startServer();
