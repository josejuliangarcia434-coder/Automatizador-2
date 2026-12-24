import express from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';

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

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });


  let graphicsState = {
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
      visible: false,
      showSeconds: false,
      showDate: true,
      hour12: false,
      position: 'top-right',
      offsetX: 48,
      offsetY: 40,
      scale: 1,
    },
    weather: {
      visible: false,
      city: '',
      lat: null as number | null,
      lon: null as number | null,
      unit: 'C',
      position: 'top-right',
      offsetX: 250,
      offsetY: 40,
      scale: 1,
    },
    ticker: {
      visible: false,
      badge: 'NOTICIAS',
      speedSec: 60,
      feeds: [] as string[],
      customMessages: [] as string[],
      position: 'bottom',
      offsetY: 0,
    },
    updatedAt: 0,
  };
  const graphicsSseClients = new Set<express.Response>();

  const sanitizePos = (val: unknown, fallback: string) =>
    val === 'bottom-left' || val === 'bottom-right' || val === 'top-left' || val === 'top-right'
      ? val
      : fallback;

  const clampNum = (val: unknown, min: number, max: number, fallback: number) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
  };
  const clampScale = (val: unknown) => {
    const n = Number(val);
    return Number.isFinite(n) ? Math.max(0.55, Math.min(1.6, Number(n.toFixed(2)))) : 1;
  };

  const sanitizeGraphics = (input: unknown) => {
    const src = (input && typeof input === 'object' ? input : {}) as Record<string, any>;
    const lt = (src.lowerThird && typeof src.lowerThird === 'object' ? src.lowerThird : {}) as Record<string, any>;
    const ck = (src.clock && typeof src.clock === 'object' ? src.clock : {}) as Record<string, any>;
    const wt = (src.weather && typeof src.weather === 'object' ? src.weather : {}) as Record<string, any>;
    const tk = (src.ticker && typeof src.ticker === 'object' ? src.ticker : {}) as Record<string, any>;
    const accentColor =
      typeof src.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(src.accentColor)
        ? src.accentColor
        : '#f59e0b';
    const allowedModes = new Set(['now', 'music', 'next', 'live', 'prayer', 'alert']);
    const mode = allowedModes.has(lt.mode) ? lt.mode : 'now';
    const latNum = typeof wt.lat === 'number' && Number.isFinite(wt.lat) && Math.abs(wt.lat) <= 90 ? wt.lat : null;
    const lonNum = typeof wt.lon === 'number' && Number.isFinite(wt.lon) && Math.abs(wt.lon) <= 180 ? wt.lon : null;
    return {
      accentColor,
      lowerThird: {
        visible: Boolean(lt.visible),
        mode,
        label: String(lt.label || (mode === 'next' ? 'A CONTINUACIÓN' : 'ESTÁS VIENDO')).slice(0, 60),
        title: String(lt.title || '').slice(0, 140),
        sub: String(lt.sub || '').slice(0, 120),
        position: sanitizePos(lt.position, 'bottom-left'),
        offsetX: clampNum(lt.offsetX, 0, 1500, 56),
        offsetY: clampNum(lt.offsetY, 0, 920, 82),
        scale: clampScale(lt.scale),
      },
      clock: {
        visible: Boolean(ck.visible),
        showSeconds: Boolean(ck.showSeconds),
        showDate: ck.showDate !== false,
        hour12: Boolean(ck.hour12),
        position: sanitizePos(ck.position, 'top-right'),
        offsetX: clampNum(ck.offsetX, 0, 1500, 48),
        offsetY: clampNum(ck.offsetY, 0, 920, 40),
        scale: clampScale(ck.scale),
      },
      weather: {
        visible: Boolean(wt.visible),
        city: String(wt.city || '').slice(0, 80),
        lat: latNum,
        lon: lonNum,
        unit: wt.unit === 'F' ? 'F' : 'C',
        position: sanitizePos(wt.position, 'top-right'),
        offsetX: clampNum(wt.offsetX, 0, 1500, 250),
        offsetY: clampNum(wt.offsetY, 0, 920, 40),
        scale: clampScale(wt.scale),
        refreshToken: Number.isFinite(Number(wt.refreshToken)) ? Math.max(0, Math.round(Number(wt.refreshToken))) : 0,
      },
      ticker: {
        visible: Boolean(tk.visible),
        badge: String(tk.badge || 'NOTICIAS').slice(0, 24),
        speedSec: Math.max(20, Math.min(200, Math.round(Number(tk.speedSec) || 60))),
        feeds: (Array.isArray(tk.feeds) ? tk.feeds : [])
          .map((u: unknown) => String(u || '').trim())
          .filter((u: string) => /^https?:\/\//i.test(u))
          .slice(0, 12),
        customMessages: (Array.isArray(tk.customMessages) ? tk.customMessages : [])
          .map((m: unknown) => String(m || '').trim().slice(0, 220))
          .filter(Boolean)
          .slice(0, 12),
        position: tk.position === 'top' ? 'top' : 'bottom',
        offsetY: clampNum(tk.offsetY, 0, 320, 0),
      },
      updatedAt: Date.now(),
    };
  };

  app.get('/api/graphics/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.flushHeaders?.();
    res.write(`data: ${JSON.stringify(graphicsState)}\n\n`);
    graphicsSseClients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(keepAlive);
        graphicsSseClients.delete(res);
      }
    }, 25000);
    req.on('close', () => {
      clearInterval(keepAlive);
      graphicsSseClients.delete(res);
    });
  });

  app.get('/api/graphics', (_req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    res.json(graphicsState);
  });

  app.post('/api/graphics', (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store');
    graphicsState = sanitizeGraphics(req.body);
    const payload = `data: ${JSON.stringify(graphicsState)}\n\n`;
    for (const client of graphicsSseClients) {
      try {
        client.write(payload);
      } catch {
        graphicsSseClients.delete(client);
      }
    }
    res.json(graphicsState);
  });

  app.get('/graphics', (_req, res) => {
    const filePath = IS_PROD
      ? path.resolve(__dirname, 'dist', 'graphics.html')
      : path.resolve(__dirname, 'public', 'graphics.html');
    res.sendFile(filePath);
  });

  app.get('/api/rss', async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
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
