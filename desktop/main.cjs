const { app, BrowserWindow, dialog, ipcMain, powerSaveBlocker, shell } = require('electron');
const { execFile } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const net = require('node:net');
const dns = require('node:dns').promises;
const path = require('node:path');

const STATIC_PORT = 4580;
const VMIX_BRIDGE_PORT = 8090;
const DIST_DIR = path.join(__dirname, 'dist');
const authorizedMediaFiles = new Set();
const authorizedMediaDirs = new Set();
let bridgeServerStatus = { ok: false, port: VMIX_BRIDGE_PORT, error: null };
let crashRecoveryTimestamps = [];

function normalizeAbsPath(p) {
  return path.resolve(String(p || '').trim());
}

function authorizeMediaFile(filePath) {
  try {
    const resolved = normalizeAbsPath(filePath);
    if (resolved) authorizedMediaFiles.add(resolved.toLowerCase());
  } catch {
    // Ignore invalid paths
  }
}

function authorizeMediaDir(dirPath) {
  try {
    const resolved = normalizeAbsPath(dirPath);
    if (resolved) authorizedMediaDirs.add(resolved.toLowerCase());
  } catch {
    // Ignore invalid paths
  }
}

function isAuthorizedMediaPath(targetPath) {
  try {
    const resolved = normalizeAbsPath(targetPath);
    const ext = path.extname(resolved).toLowerCase();
    if (!MEDIA_EXTENSIONS.has(ext)) return false;
    const lower = resolved.toLowerCase();
    if (authorizedMediaFiles.has(lower)) return true;
    for (const dir of authorizedMediaDirs) {
      const prefix = dir.endsWith(path.sep) ? dir : dir + path.sep;
      if (lower.startsWith(prefix)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

function writeWatchdogLog(message) {
  try {
    const logPath = path.join(app.getPath('userData'), 'canalflow-watchdog.log');
    const line = `[${new Date().toISOString()}] ${String(message || '')}\n`;
    fs.appendFileSync(logPath, line, 'utf8');
  } catch {
    // Best-effort log
  }
}

function isPrivateOrLocalIp(ip) {
  if (!ip) return true;
  if (ip === '::1' || ip === '::' || ip.startsWith('fe80:') || ip.startsWith('fc') || ip.startsWith('fd')) {
    return true;
  }
  const v4 = ip.startsWith('::ffff:') ? ip.slice(7) : ip;
  const parts = v4.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = parts;
  if (a === 10 || a === 127 || a === 0) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

async function assertSafeExternalRssUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Protocolo RSS no permitido');
  }
  const host = (parsed.hostname || '').toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new Error('Destino RSS local bloqueado');
  }
  if (net.isIP(host) && isPrivateOrLocalIp(host)) {
    throw new Error('IP privada no permitida');
  }
  const resolved = await dns.lookup(host, { all: true });
  if (!resolved.length || resolved.some((r) => isPrivateOrLocalIp(r.address))) {
    throw new Error('El dominio RSS resuelve a una red privada');
  }
  return parsed.toString();
}

function isValidTargetHost(host) {
  const clean = String(host || '').trim();
  if (!clean || clean.length > 120) return false;
  if (net.isIP(clean)) return true;
  return /^[a-zA-Z0-9]([a-zA-Z0-9.-]*[a-zA-Z0-9])?$/.test(clean);
}

function setSafeLocalCors(req, res) {
  const origin = req.headers.origin;
  if (!origin) return;
  try {
    const parsed = new URL(origin);
    const isLocal =
      (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
      (parsed.port === String(STATIC_PORT) || parsed.port === String(VMIX_BRIDGE_PORT) || parsed.port === '3000');
    if (isLocal) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
  } catch {
    // Ignore malformed Origin
  }
}

function probeDurationWithFfprobe(filePath) {
  return new Promise((resolve) => {
    try {
      execFile(
        'ffprobe',
        ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
        { timeout: 4000, windowsHide: true },
        (err, stdout) => {
          if (err) {
            resolve(undefined);
            return;
          }
          const sec = parseFloat(String(stdout || '').trim());
          if (Number.isFinite(sec) && sec > 0 && sec < 172800) {
            resolve(Math.round(sec));
          } else {
            resolve(undefined);
          }
        }
      );
    } catch {
      resolve(undefined);
    }
  });
}

function getTodayDateTokens() {
  const d = new Date();
  const y = String(d.getFullYear());
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return [`${y}-${m}-${day}`, `${y}${m}${day}`, `${day}-${m}-${y}`, `${day}_${m}_${y}`, `${y}_${m}_${day}`];
}

function getAsRunDir() {
  const dir = path.join(app.getPath('userData'), 'as-run');
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  return dir;
}

const MEDIA_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.mkv',
  '.avi',
  '.ts',
  '.m4v',
  '.webm',
  '.mp3',
  '.wav',
  '.aac',
]);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

let staticServer = null;
let bridgeServer = null;
let mainWindow = null;
let powerSaveId = null;

function buildLocalPreviewUrl(filePath) {
  return `http://127.0.0.1:${STATIC_PORT}/__local_media?path=${encodeURIComponent(filePath)}`;
}

let liveGraphicsState = {
  config: null,
  snapshot: null,
  updatedAtMs: 0,
};

function readHttpBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (chunk) => {
      data += chunk;
      if (data.length > 2 * 1024 * 1024) {
        reject(new Error('Payload too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

function decodeXmlBasic(text) {
  return String(text || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssXmlBasic(xml, fallbackSource, maxItems) {
  const chTitle = xml.match(/<channel[^>]*>[\s\S]*?<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
  const fdTitle = xml.match(/<feed[^>]*>[\s\S]*?<title(?:\s[^>]*)?>([\s\S]*?)<\/title>/i);
  const source = decodeXmlBasic((chTitle && chTitle[1]) || (fdTitle && fdTitle[1]) || fallbackSource).slice(0, 80);
  const pick = (blk, tag) => {
    const m = blk.match(new RegExp('<' + tag + '(?:\\s[^>]*)?>([\\s\\S]*?)<\\/' + tag + '>', 'i'));
    return m ? decodeXmlBasic(m[1]) : '';
  };
  const items = [];
  const rss = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) || [];
  if (rss.length > 0) {
    for (const raw of rss.slice(0, maxItems)) {
      const title = pick(raw, 'title').slice(0, 220);
      if (title) items.push({ title, link: pick(raw, 'link'), pubDate: pick(raw, 'pubDate'), source });
    }
    return items;
  }
  const atom = xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) || [];
  for (const raw of atom.slice(0, maxItems)) {
    const title = pick(raw, 'title').slice(0, 220);
    const hrefM = raw.match(/<link[^>]*href=["']([^"']+)["'][^>]*\/?>/i);
    if (title) items.push({ title, link: (hrefM && hrefM[1]) || pick(raw, 'link'), pubDate: pick(raw, 'updated') || pick(raw, 'published'), source });
  }
  return items;
}

function buildDesktopOverlayHtml(mode) {
  const safeMode = mode === 'ticker' || mode === 'now' || mode === 'next' ? mode : 'all';
  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<title>CanalFlow Overlay - ${safeMode}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  :root, html, body { width: 100%; height: 100%; overflow: hidden; background: none !important; background-color: rgba(0, 0, 0, 0) !important; color-scheme: light !important; font-family: "Segoe UI", system-ui, Arial, sans-serif; user-select: none; }
  .stage { position: fixed; inset: 0; overflow: hidden; pointer-events: none; background: transparent !important; }
  .card { position: absolute; display: flex; align-items: stretch; border-radius: 10px; overflow: hidden; border: 1px solid rgba(255,255,255,0.16); box-shadow: 0 12px 32px rgba(0,0,0,0.45); opacity: 0; transform: translateY(18px); transition: opacity 0.35s ease, transform 0.35s ease; }
  .card.visible { opacity: 1; transform: translateY(0); }
  .card-bar { width: 8px; flex-shrink: 0; }
  .card-body { padding: 14px 26px; min-width: 320px; max-width: 820px; }
  .card-kicker { font-size: 13px; font-weight: 800; letter-spacing: 0.2em; text-transform: uppercase; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
  .card-time { font-family: Consolas, monospace; font-size: 13px; font-weight: 700; color: #fff; background: rgba(255,255,255,0.14); padding: 2px 8px; border-radius: 4px; }
  .card-title { font-size: 30px; font-weight: 800; line-height: 1.15; margin-top: 3px; color: #f8fafc; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .card-sub { font-size: 16px; color: rgba(226,232,240,0.9); margin-top: 2px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #nowCard { left: 48px; bottom: ${safeMode === 'now' ? '56px' : '96px'}; }
  #nextCard { ${safeMode === 'next' ? 'left: 48px; bottom: 56px;' : 'right: 48px; bottom: 96px;'} }
  #tickerBar { position: absolute; left: 0; right: 0; bottom: 0; display: flex; align-items: stretch; border-top: 3px solid #D97706; background: #0B1220; box-shadow: 0 -8px 28px rgba(0,0,0,0.45); opacity: 0; transform: translateY(100%); transition: opacity 0.3s ease, transform 0.3s ease; height: 54px; }
  #tickerBar.visible { opacity: 1; transform: translateY(0); }
  #tickerBadge { padding: 0 22px; display: flex; align-items: center; background: #D97706; color: #fff; font-weight: 800; font-size: 15px; letter-spacing: 0.14em; text-transform: uppercase; white-space: nowrap; flex-shrink: 0; }
  #tickerViewport { flex: 1; min-width: 0; overflow: hidden; display: flex; align-items: center; position: relative; }
  #tickerTrack { display: inline-flex; align-items: center; white-space: nowrap; width: max-content; font-weight: 600; font-size: 24px; color: #F8FAFC; animation: cfScroll 65s linear infinite; will-change: transform; }
  #tickerTrack span { padding-right: 72px; flex-shrink: 0; }
  #tickerClock { padding: 0 22px; display: flex; align-items: center; justify-content: center; font-family: Consolas, monospace; font-size: 22px; font-weight: 700; color: #F8FAFC; background: rgba(0,0,0,0.32); border-left: 1px solid rgba(255,255,255,0.16); flex-shrink: 0; }
  @keyframes cfScroll { 0% { transform: translate3d(0,0,0); } 100% { transform: translate3d(-50%,0,0); } }
</style>
</head>
<body>
<div class="stage">
  <div id="nowCard" class="card" style="background:rgba(11,18,32,0.92);"><div id="nowBar" class="card-bar" style="background:#D97706;"></div><div class="card-body"><div id="nowKicker" class="card-kicker" style="color:#D97706;">ESTÁS VIENDO</div><div id="nowTitle" class="card-title"></div><div id="nowSub" class="card-sub"></div></div></div>
  <div id="nextCard" class="card" style="background:rgba(11,18,32,0.92);"><div class="card-bar" style="background:#10B981;"></div><div class="card-body"><div class="card-kicker" style="color:#34D399;"><span id="nextLabel">A CONTINUACIÓN</span><span id="nextTime" class="card-time" style="display:none;"></span></div><div id="nextTitle" class="card-title"></div><div id="nextSub" class="card-sub"></div></div></div>
  <div id="tickerBar"><div id="tickerBadge">NOTICIAS CATÓLICAS</div><div id="tickerViewport"><div id="tickerTrack"><span id="t1">Conectando con CanalFlow...</span><span id="t2" aria-hidden="true">Conectando con CanalFlow...</span></div></div><div id="tickerClock">00:00</div></div>
</div>
<script>
(function(){
  const MODE=${JSON.stringify(safeMode)};
  const elNow=document.getElementById('nowCard'),elNowBar=document.getElementById('nowBar'),elNowKicker=document.getElementById('nowKicker'),elNowTitle=document.getElementById('nowTitle'),elNowSub=document.getElementById('nowSub');
  const elNext=document.getElementById('nextCard'),elNextLabel=document.getElementById('nextLabel'),elNextTime=document.getElementById('nextTime'),elNextTitle=document.getElementById('nextTitle'),elNextSub=document.getElementById('nextSub');
  const elTicker=document.getElementById('tickerBar'),elBadge=document.getElementById('tickerBadge'),elTrack=document.getElementById('tickerTrack'),elT1=document.getElementById('t1'),elT2=document.getElementById('t2'),elClock=document.getElementById('tickerClock');
  let lastText='',lastSpeed=0;
  function pad(n){return n<10?'0'+n:''+n;}
  function tick(){const d=new Date();elClock.textContent=pad(d.getHours())+':'+pad(d.getMinutes());}
  tick();setInterval(tick,1000);
  function hexAlpha(hex,a){if(!hex||!/^#[0-9a-f]{6}$/i.test(hex))return 'rgba(11,18,32,'+a+')';return 'rgba('+parseInt(hex.slice(1,3),16)+','+parseInt(hex.slice(3,5),16)+','+parseInt(hex.slice(5,7),16)+','+a+')';}
  const params=new URLSearchParams(window.location.search);
  const urlBg=(params.get('bg')||'').toLowerCase();
  function applyKeyBackground(keyMode){
    const chosen=urlBg==='green'||urlBg==='blue'||urlBg==='transparent'?urlBg:(keyMode||'transparent');
    const bgVal=chosen==='green'?'#00FF00':(chosen==='blue'?'#0000FF':'rgba(0,0,0,0)');
    document.documentElement.style.setProperty('background-color',bgVal,'important');
    document.body.style.setProperty('background-color',bgVal,'important');
  }
  applyKeyBackground('transparent');
  function apply(p){
    const cfg=(p&&p.config)||{},live=(p&&p.snapshot)||{};
    applyKeyBackground(cfg.overlayKeyMode);
    const bg=cfg.tickerBgColor||'#0B1220',accent=cfg.tickerAccentColor||'#D97706',txt=cfg.tickerTextColor||'#F8FAFC';
    const fs=Math.max(14,Math.min(40,Number(cfg.tickerFontSizePx)||22)),sp=Math.max(20,Math.min(240,Number(cfg.tickerSpeedSec)||65));
    const sep=cfg.tickerSeparator||'   \\u2726   ';
    const tickerOn=(MODE==='ticker'||MODE==='all')&&(live.tickerVisible!==undefined?Boolean(live.tickerVisible):(cfg.tickerEnabled!==false));
    elTicker.classList.toggle('visible',tickerOn);
    elTicker.style.background=bg;elTicker.style.borderTopColor=accent;elTicker.style.height=Math.max(46,Math.round(fs*2.25))+'px';
    elBadge.style.background=accent;elBadge.style.fontSize=Math.max(12,Math.round(fs*0.62))+'px';
    const pref=(cfg.showStationBadge!==false&&live.stationName)?String(live.stationName).split('·')[0].trim()+' · ':'';
    elBadge.textContent=pref+(cfg.tickerLabel||'NOTICIAS CATÓLICAS');
    elClock.style.display=cfg.showClockInTicker===false?'none':'flex';elClock.style.color=txt;elClock.style.fontSize=Math.max(15,Math.round(fs*0.88))+'px';
    const manual=Array.isArray(cfg.tickerManualMessages)?cfg.tickerManualMessages.map(s=>String(s||'').trim()).filter(Boolean):[];
    const heads=Array.isArray(live.headlines)?live.headlines.map(h=>String((h&&h.title)||'').trim()).filter(Boolean):[];
    const comb=manual.concat(heads);
    const full=(comb.length>0?comb.join(sep):'Señal en vivo · CanalFlow vMix')+sep;
    elTrack.style.color=txt;elTrack.style.fontSize=fs+'px';
    if(full!==lastText){lastText=full;elT1.textContent=full;elT2.textContent=full;}
    if(sp!==lastSpeed){lastSpeed=sp;elTrack.style.animationDuration=sp+'s';}
    elTrack.style.animationPlayState=tickerOn?'running':'paused';
    elNow.style.background=hexAlpha(bg,0.92);elNowBar.style.background=accent;elNowKicker.style.color=accent;
    elNowKicker.textContent=cfg.nowPlayingLabel||'ESTÁS VIENDO';elNowTitle.style.color=txt;elNowTitle.textContent=live.nowTitle||live.stationName||'En emisión';
    elNowSub.textContent=live.nowSubtitle||'';elNowSub.style.display=live.nowSubtitle?'block':'none';
    elNow.classList.toggle('visible',(MODE==='now'||MODE==='all')&&Boolean(MODE==='now'?(live.nowVisible!==false&&live.nowTitle):(live.nowVisible&&live.nowTitle)));
    elNext.style.background=hexAlpha(bg,0.92);elNextLabel.textContent=cfg.upNextLabel||'A CONTINUACIÓN';elNextTitle.style.color=txt;elNextTitle.textContent=live.nextTitle||'';
    elNextSub.textContent=live.nextSubtitle||'';elNextSub.style.display=live.nextSubtitle?'block':'none';
    const nt=live.nextStartTime?String(live.nextStartTime).slice(0,5):'';elNextTime.textContent=nt;elNextTime.style.display=nt?'inline-block':'none';
    elNext.classList.toggle('visible',(MODE==='next'||MODE==='all')&&Boolean(MODE==='next'?(live.nextVisible!==false&&live.nextTitle):(live.nextVisible&&live.nextTitle)));
  }
  async function poll(){try{const r=await fetch('/api/graphics/state',{cache:'no-store'});if(r.ok){apply(await r.json());return;}}catch(_){}apply(null);}
  apply(null);poll();setInterval(poll,1000);
})();
</script>
</body>
</html>`;
}

async function handleSharedGraphicsAndRss(req, res, reqUrl) {
  const pathname = reqUrl.pathname;
  if (pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return true;
  }
  if (pathname === '/overlay' || pathname.startsWith('/overlay/')) {
    const mode = pathname.replace('/overlay/', '').replace('/overlay', '') || 'all';
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(buildDesktopOverlayHtml(mode));
    return true;
  }
  if (pathname === '/api/graphics/state') {
    if (req.method === 'POST') {
      const raw = await readHttpBody(req);
      const body = raw ? JSON.parse(raw) : {};
      if (body && typeof body === 'object') {
        if (body.config && typeof body.config === 'object') liveGraphicsState.config = body.config;
        if (body.snapshot && typeof body.snapshot === 'object') liveGraphicsState.snapshot = body.snapshot;
        liveGraphicsState.updatedAtMs = Date.now();
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, updatedAtMs: liveGraphicsState.updatedAtMs }));
      return true;
    }
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ ok: true, ...liveGraphicsState }));
    return true;
  }
  const safeAssetName = (name, fallback, allowedExt) => {
    const base = String(name || fallback).replace(/[^a-zA-Z0-9._-]/g, '_');
    return base.toLowerCase().endsWith(allowedExt) ? base : fallback;
  };
  const escapeXmlOut = (text) =>
    String(text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  const getOverlayAssetsDir = () => {
    const dir = path.join(app.getPath('userData'), 'canalflow-overlays');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  };
  const buildDesktopTickerRows = () => {
    const cfg = liveGraphicsState.config || {};
    const live = liveGraphicsState.snapshot || {};
    const badge = String(cfg.tickerLabel || 'NOTICIAS CATÓLICAS');
    const nowTitle = String(live.nowTitle || live.stationName || 'En emisión');
    const nextTitle = String(live.nextTitle || '');
    const nextTime = live.nextStartTime ? String(live.nextStartTime).slice(0, 5) : '';
    const manual = Array.isArray(cfg.tickerManualMessages)
      ? cfg.tickerManualMessages.map((s) => String(s || '').trim()).filter(Boolean)
      : [];
    const heads = Array.isArray(live.headlines)
      ? live.headlines.filter((h) => h && String(h.title || '').trim())
      : [];
    const rows = [];
    manual.forEach((m) => rows.push({ badge, source: 'Canal', text: m, nowTitle, nextTitle, nextTime }));
    heads.forEach((h) => rows.push({ badge, source: String(h.source || 'Noticias'), text: String(h.title).trim(), nowTitle, nextTitle, nextTime }));
    if (rows.length === 0) {
      rows.push({ badge, source: 'CanalFlow', text: 'Señal en vivo · Noticias católicas', nowTitle, nextTitle, nextTime });
    }
    return rows;
  };
  if (pathname.startsWith('/api/graphics/save-xaml/') && req.method === 'POST') {
    const mode = pathname.replace('/api/graphics/save-xaml/', '').trim().toLowerCase();
    const raw = await readHttpBody(req);
    const body = raw ? JSON.parse(raw) : {};
    const content = String(body.content || '');
    if (!content) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Contenido XAML vacío' }));
      return true;
    }
    const filePath = path.join(getOverlayAssetsDir(), safeAssetName(body.filename, `CanalFlow_${mode || 'title'}.xaml`, '.xaml'));
    fs.writeFileSync(filePath, content, 'utf8');
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, filePath }));
    return true;
  }
  if (pathname.startsWith('/api/graphics/save-png/') && req.method === 'POST') {
    const mode = pathname.replace('/api/graphics/save-png/', '').trim().toLowerCase();
    const raw = await readHttpBody(req);
    const body = raw ? JSON.parse(raw) : {};
    const b64 = String(body.dataUrl || '').replace(/^data:image\/png;base64,/i, '');
    if (!b64) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Imagen PNG vacía' }));
      return true;
    }
    const filePath = path.join(getOverlayAssetsDir(), safeAssetName(body.filename, `CanalFlow_${mode || 'overlay'}.png`, '.png'));
    fs.writeFileSync(filePath, Buffer.from(b64, 'base64'));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, filePath }));
    return true;
  }
  if (pathname === '/api/rss/ticker.json') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(buildDesktopTickerRows()));
    return true;
  }
  if (pathname === '/api/rss/ticker.xml') {
    const rows = buildDesktopTickerRows();
    const xml = '<?xml version="1.0" encoding="utf-8"?><rss version="2.0"><channel><title>CanalFlow Ticker</title>' +
      rows.map((r) => '<item><title>' + escapeXmlOut(r.text) + '</title><source>' + escapeXmlOut(r.source) + '</source><badge>' + escapeXmlOut(r.badge) + '</badge><nowTitle>' + escapeXmlOut(r.nowTitle) + '</nowTitle><nextTitle>' + escapeXmlOut(r.nextTitle) + '</nextTitle><nextTime>' + escapeXmlOut(r.nextTime) + '</nextTime></item>').join('') +
      '</channel></rss>';
    res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(xml);
    return true;
  }
  if (pathname === '/api/rss') {
    const target = (reqUrl.searchParams.get('url') || '').trim();
    const limit = Math.max(1, Math.min(30, Number(reqUrl.searchParams.get('limit')) || 12));
    if (!target) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Falta url', items: [] }));
      return true;
    }
    let safeUrl;
    try {
      safeUrl = await assertSafeExternalRssUrl(target);
    } catch (err) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : 'URL inválida', items: [] }));
      return true;
    }
    const upstream = await fetch(safeUrl, {
      headers: {
        'User-Agent': 'CanalFlowTV-RSS/1.0',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    if (!upstream.ok) {
      res.writeHead(502, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'HTTP ' + upstream.status, items: [] }));
      return true;
    }
    const xml = (await upstream.text()).slice(0, 2 * 1024 * 1024);
    const items = parseRssXmlBasic(xml, safeUrl, limit);
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=180' });
    res.end(JSON.stringify({ ok: true, source: (items[0] && items[0].source) || safeUrl, items }));
    return true;
  }
  return false;
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer(async (req, res) => {
      setSafeLocalCors(req, res);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      try {
        const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${STATIC_PORT}`);

        if (await handleSharedGraphicsAndRss(req, res, reqUrl)) {
          return;
        }

        // Local video/audio metadata + playback stream confined to authorized user-selected paths
        if (reqUrl.pathname === '/__local_media') {
          const targetPath = reqUrl.searchParams.get('path') || '';
          if (!targetPath || !isAuthorizedMediaPath(targetPath)) {
            res.writeHead(403);
            res.end('Access denied');
            return;
          }
          const resolved = normalizeAbsPath(targetPath);
          if (!fs.existsSync(resolved)) {
            res.writeHead(404);
            res.end('File not found');
            return;
          }
          const stat = fs.statSync(resolved);
          if (!stat.isFile()) {
            res.writeHead(403);
            res.end('Not a file');
            return;
          }
          const ext = path.extname(resolved).toLowerCase();
          const mime = MIME_TYPES[ext] || 'application/octet-stream';
          const range = req.headers.range;

          if (range) {
            const parts = String(range).replace(/bytes=/, '').split('-');
            const start = Math.max(0, Math.min(stat.size - 1, parseInt(parts[0], 10) || 0));
            const endRaw = parts[1] ? parseInt(parts[1], 10) : stat.size - 1;
            const end = Math.max(start, Math.min(stat.size - 1, Number.isFinite(endRaw) ? endRaw : stat.size - 1));
            const chunkSize = end - start + 1;
            res.writeHead(206, {
              'Content-Range': `bytes ${start}-${end}/${stat.size}`,
              'Accept-Ranges': 'bytes',
              'Content-Length': chunkSize,
              'Content-Type': mime,
            });
            fs.createReadStream(resolved, { start, end }).pipe(res);
          } else {
            res.writeHead(200, {
              'Content-Length': stat.size,
              'Content-Type': mime,
              'Accept-Ranges': 'bytes',
            });
            fs.createReadStream(resolved).pipe(res);
          }
          return;
        }

        let relPath = decodeURIComponent(reqUrl.pathname);
        if (relPath === '/') relPath = '/index.html';

        const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
        let filePath = path.resolve(DIST_DIR, '.' + path.sep + safePath);
        if (!filePath.startsWith(DIST_DIR + path.sep) && filePath !== DIST_DIR) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }

        if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
          filePath = path.join(DIST_DIR, 'index.html');
        }

        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        });
        fs.createReadStream(filePath).pipe(res);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end(err.message || 'Server error');
      }
    });

    server.on('error', reject);
    server.listen(STATIC_PORT, '127.0.0.1', () => {
      staticServer = server;
      resolve(STATIC_PORT);
    });
  });
}

function startVmixBridgeServer() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      setSafeLocalCors(req, res);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      try {
        const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${VMIX_BRIDGE_PORT}`);

        if (await handleSharedGraphicsAndRss(req, res, reqUrl)) {
          return;
        }

        if (reqUrl.pathname !== '/vmix') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, service: 'CanalFlow Embedded vMix Bridge + Overlays' }));
          return;
        }

        const host = reqUrl.searchParams.get('_targetHost') || '127.0.0.1';
        const portNum = Number(reqUrl.searchParams.get('_targetPort') || '8088');
        if (!isValidTargetHost(host) || !Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Host o puerto destino inválido' }));
          return;
        }
        reqUrl.searchParams.delete('_targetHost');
        reqUrl.searchParams.delete('_targetPort');

        const vmixUrl = `http://${host}:${portNum}/api/?${reqUrl.searchParams.toString()}`;
        const upstream = await fetch(vmixUrl, { signal: AbortSignal.timeout(5000) });
        const body = await upstream.text();

        res.writeHead(upstream.status, {
          'Content-Type': upstream.headers.get('content-type') || 'text/xml; charset=utf-8',
        });
        res.end(body);
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
      }
    });

    server.on('error', (err) => {
      const msg = err && err.code === 'EADDRINUSE'
        ? `Puerto ${VMIX_BRIDGE_PORT} ya está ocupado por otra app o puente.`
        : (err && err.message) || 'Error en servidor puente vMix';
      bridgeServerStatus = { ok: false, port: VMIX_BRIDGE_PORT, error: msg };
      writeWatchdogLog(`BRIDGE ERROR: ${msg}`);
      resolve();
    });
    server.listen(VMIX_BRIDGE_PORT, '127.0.0.1', () => {
      bridgeServer = server;
      bridgeServerStatus = { ok: true, port: VMIX_BRIDGE_PORT, error: null };
      writeWatchdogLog(`Bridge ready on 127.0.0.1:${VMIX_BRIDGE_PORT}`);
      resolve();
    });
  });
}

function registerIpcHandlers() {
  ipcMain.handle('canalflow:pick-video-files', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Seleccionar archivos de video o audio para vMix',
      properties: ['openFile', 'multiSelections'],
      filters: [
        {
          name: 'Medios Broadcast',
          extensions: ['mp4', 'mov', 'mkv', 'avi', 'ts', 'm4v', 'webm', 'mp3', 'wav'],
        },
      ],
    });
    if (result.canceled) return [];
    const out = [];
    for (const fp of result.filePaths) {
      authorizeMediaFile(fp);
      const durationSec = await probeDurationWithFfprobe(fp);
      out.push({
        name: path.basename(fp),
        filePath: fp,
        previewUrl: buildLocalPreviewUrl(fp),
        durationSec,
      });
    }
    return out;
  });

  ipcMain.handle('canalflow:pick-video-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Seleccionar carpeta de videos o capítulos de serie',
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return [];
    const folder = result.filePaths[0];
    authorizeMediaDir(folder);
    const entries = fs.readdirSync(folder, { withFileTypes: true });
    const filtered = entries
      .filter((ent) => ent.isFile() && MEDIA_EXTENSIONS.has(path.extname(ent.name).toLowerCase()))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const out = [];
    for (const ent of filtered) {
      const fp = path.join(folder, ent.name);
      authorizeMediaFile(fp);
      const durationSec = await probeDurationWithFfprobe(fp);
      out.push({
        name: ent.name,
        filePath: fp,
        previewUrl: buildLocalPreviewUrl(fp),
        durationSec,
      });
    }
    return out;
  });

  ipcMain.handle('canalflow:pick-folder-path', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Seleccionar carpeta vigilada para videos diarios',
      properties: ['openDirectory'],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    authorizeMediaDir(result.filePaths[0]);
    return result.filePaths[0];
  });

  ipcMain.handle('canalflow:inspect-daily-targets', async (_event, targets) => {
    if (!Array.isArray(targets)) return [];
    const results = [];
    const nowMs = Date.now();
    const todayTokens = getTodayDateTokens();

    for (const target of targets) {
      try {
        const folder = typeof target.dailyWatchFolder === 'string' ? target.dailyWatchFolder.trim() : '';
        if (folder && fs.existsSync(folder) && fs.statSync(folder).isDirectory()) {
          authorizeMediaDir(folder);
          const entries = fs.readdirSync(folder, { withFileTypes: true });
          const allFiles = entries
            .filter((ent) => ent.isFile() && MEDIA_EXTENSIONS.has(path.extname(ent.name).toLowerCase()))
            .map((ent) => {
              const fp = path.join(folder, ent.name);
              const stat = fs.statSync(fp);
              return { name: ent.name, filePath: fp, mtimeMs: stat.mtimeMs, size: stat.size };
            })
            // Skip empty or still-copying files (modified < 10 seconds ago)
            .filter((f) => f.size > 1024 && nowMs - f.mtimeMs > 10_000);

          const todayMatches = allFiles
            .filter((f) => todayTokens.some((tok) => f.name.includes(tok)))
            .sort((a, b) => b.mtimeMs - a.mtimeMs);
          const candidates = todayMatches.length > 0
            ? todayMatches
            : allFiles.sort((a, b) => b.mtimeMs - a.mtimeMs);

          if (candidates.length > 0) {
            const chosen = candidates[0];
            authorizeMediaFile(chosen.filePath);
            const durationSec = await probeDurationWithFfprobe(chosen.filePath);
            results.push({
              id: target.id,
              exists: true,
              resolvedFilePath: chosen.filePath,
              fileName: chosen.name,
              previewUrl: buildLocalPreviewUrl(chosen.filePath),
              durationSec,
              mtimeMs: chosen.mtimeMs,
              size: chosen.size,
            });
            continue;
          }
        }

        const directPath = typeof target.filePath === 'string' ? target.filePath.trim() : '';
        if (directPath && fs.existsSync(directPath) && fs.statSync(directPath).isFile()) {
          const stat = fs.statSync(directPath);
          authorizeMediaFile(directPath);
          const durationSec = await probeDurationWithFfprobe(directPath);
          results.push({
            id: target.id,
            exists: true,
            resolvedFilePath: directPath,
            fileName: path.basename(directPath),
            previewUrl: buildLocalPreviewUrl(directPath),
            durationSec,
            mtimeMs: stat.mtimeMs,
            size: stat.size,
          });
          continue;
        }

        results.push({ id: target.id, exists: false });
      } catch {
        results.push({ id: target.id, exists: false });
      }
    }

    return results;
  });

  ipcMain.handle('canalflow:check-media-exists', async (_event, filePaths) => {
    if (!Array.isArray(filePaths)) return [];
    const unique = Array.from(
      new Set(
        filePaths
          .filter((p) => typeof p === 'string')
          .map((p) => p.trim())
          .filter(Boolean)
          .slice(0, 600)
      )
    );
    return unique.map((fp) => {
      try {
        if (fs.existsSync(fp)) {
          const stat = fs.statSync(fp);
          if (stat.isFile()) {
            return { path: fp, exists: true, sizeBytes: stat.size };
          }
        }
        return { path: fp, exists: false, sizeBytes: 0 };
      } catch {
        return { path: fp, exists: false, sizeBytes: 0 };
      }
    });
  });

  ipcMain.handle('canalflow:get-auto-launch', () => {
    try {
      const settings = app.getLoginItemSettings();
      return { enabled: Boolean(settings.openAtLogin) };
    } catch {
      return { enabled: false };
    }
  });

  ipcMain.handle('canalflow:set-auto-launch', (_event, enabled) => {
    try {
      const active = Boolean(enabled);
      app.setLoginItemSettings({
        openAtLogin: active,
        path: process.execPath,
        args: ['--autostart'],
      });
      return { ok: true, enabled: active };
    } catch (err) {
      return { ok: false, enabled: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  ipcMain.on('canalflow:set-power-guard', (_event, active) => {
    if (active) {
      if (powerSaveId === null || !powerSaveBlocker.isStarted(powerSaveId)) {
        powerSaveId = powerSaveBlocker.start('prevent-app-suspension');
      }
    } else if (powerSaveId !== null && powerSaveBlocker.isStarted(powerSaveId)) {
      powerSaveBlocker.stop(powerSaveId);
      powerSaveId = null;
    }
  });

  ipcMain.on('canalflow:append-asrun-log', (_event, entry) => {
    try {
      if (!entry || typeof entry !== 'object') return;
      const monthKey = typeof entry.dateKey === 'string' && /^\d{4}-\d{2}/.test(entry.dateKey)
        ? entry.dateKey.slice(0, 7)
        : new Date().toISOString().slice(0, 7);
      const target = path.join(getAsRunDir(), `${monthKey}.jsonl`);
      fs.appendFileSync(target, JSON.stringify(entry) + '\n', 'utf8');
    } catch {
      // Best-effort append
    }
  });

  ipcMain.handle('canalflow:load-asrun-logs', (_event, limit = 5000) => {
    try {
      const maxRows = Math.max(100, Math.min(20000, Number(limit) || 5000));
      const dir = getAsRunDir();
      const files = fs.readdirSync(dir)
        .filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f))
        .sort()
        .reverse()
        .slice(0, 6);
      const rows = [];
      for (const file of files) {
        if (rows.length >= maxRows) break;
        const lines = fs.readFileSync(path.join(dir, file), 'utf8').trim().split('\n');
        for (let i = lines.length - 1; i >= 0 && rows.length < maxRows; i--) {
          if (!lines[i]) continue;
          try {
            rows.push(JSON.parse(lines[i]));
          } catch {
            // Skip malformed line
          }
        }
      }
      return rows;
    } catch {
      return [];
    }
  });

  ipcMain.handle('canalflow:get-bridge-status', () => bridgeServerStatus);
}

async function createWindow() {
  const port = await startStaticServer();
  await startVmixBridgeServer();

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#0B0F17',
    title: 'CanalFlow vMix',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      if (!url.startsWith(`http://127.0.0.1:${port}`)) {
        void shell.openExternal(url);
        return { action: 'deny' };
      }
    }
    return { action: 'allow' };
  });

  // Watchdog: recover automatically if renderer crashes or freezes during 24/7 broadcast
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    writeWatchdogLog(`RENDERER GONE: ${details.reason}`);
    const now = Date.now();
    crashRecoveryTimestamps = crashRecoveryTimestamps.filter((t) => now - t < 120_000);
    if (crashRecoveryTimestamps.length < 5 && mainWindow && !mainWindow.isDestroyed()) {
      crashRecoveryTimestamps.push(now);
      setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          void mainWindow.loadURL(`http://127.0.0.1:${port}`);
        }
      }, 1500);
    }
  });

  mainWindow.on('unresponsive', () => {
    writeWatchdogLog('WINDOW UNRESPONSIVE');
  });

  await mainWindow.loadURL(`http://127.0.0.1:${port}`);

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// Single-instance lock: prevents opening two CanalFlow processes that send duplicate vMix commands
const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    registerIpcHandlers();
    void createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createWindow();
      }
    });
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('will-quit', () => {
  if (powerSaveId !== null && powerSaveBlocker.isStarted(powerSaveId)) {
    powerSaveBlocker.stop(powerSaveId);
    powerSaveId = null;
  }
  if (staticServer) {
    staticServer.close();
    staticServer = null;
  }
  if (bridgeServer) {
    bridgeServer.close();
    bridgeServer = null;
  }
});
