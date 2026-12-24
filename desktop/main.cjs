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
let bannerPngSlot = 0;

function saveBannerPngFile(dataUrl) {
  const raw = String(dataUrl || '');
  const prefix = 'data:image/png;base64,';
  if (!raw.startsWith(prefix)) {
    return { ok: false, error: 'Formato PNG inválido' };
  }
  const b64 = raw.slice(prefix.length);
  if (!b64 || b64.length > 6 * 1024 * 1024) {
    return { ok: false, error: 'Tamaño de imagen fuera de límite' };
  }
  const buf = Buffer.from(b64, 'base64');
  // Validate PNG signature (89 50 4E 47 0D 0A 1A 0A)
  if (
    buf.length < 8 ||
    buf[0] !== 0x89 ||
    buf[1] !== 0x50 ||
    buf[2] !== 0x4e ||
    buf[3] !== 0x47
  ) {
    return { ok: false, error: 'Firma PNG inválida' };
  }
  const dir = path.join(app.getPath('userData'), 'banners');
  fs.mkdirSync(dir, { recursive: true });
  bannerPngSlot = (bannerPngSlot + 1) % 2;
  const fileName = bannerPngSlot === 0 ? 'canalflow_banner_a.png' : 'canalflow_banner_b.png';
  const filePath = path.join(dir, fileName);
  fs.writeFileSync(filePath, buf);
  return { ok: true, filePath };
}
let currentBannerState = {
  visible: false,
  mode: 'now',
  label: 'ESTÁS VIENDO',
  title: '',
  sub: '',
  position: 'bottom-left',
  updatedAt: 0,
};

function sanitizeBannerState(input) {
  const src = input && typeof input === 'object' ? input : {};
  const mode = src.mode === 'music' || src.mode === 'next' ? src.mode : 'now';
  const position =
    src.position === 'bottom-right' || src.position === 'top-left' || src.position === 'top-right'
      ? src.position
      : 'bottom-left';
  return {
    visible: Boolean(src.visible),
    mode,
    label: String(src.label || (mode === 'next' ? 'A CONTINUACIÓN' : 'ESTÁS VIENDO')).slice(0, 60),
    title: String(src.title || '').slice(0, 140),
    sub: String(src.sub || '').slice(0, 120),
    position,
    updatedAt: Date.now(),
  };
}

let currentGraphicsState = {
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
    lat: null,
    lon: null,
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
    feeds: [],
    customMessages: [],
    position: 'bottom',
    offsetY: 0,
  },
  updatedAt: 0,
};

const graphicsSseClients = new Set();

function sanitizeGraphicsPos(val, fallback) {
  return val === 'bottom-left' || val === 'bottom-right' || val === 'top-left' || val === 'top-right'
    ? val
    : fallback;
}

function clampGraphicsNum(val, min, max, fallback) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(min, Math.min(max, Math.round(n))) : fallback;
}

function clampGraphicsScale(val) {
  const n = Number(val);
  return Number.isFinite(n) ? Math.max(0.55, Math.min(1.6, Number(n.toFixed(2)))) : 1;
}

function sanitizeGraphicsState(input) {
  const src = input && typeof input === 'object' ? input : {};
  const lt = src.lowerThird && typeof src.lowerThird === 'object' ? src.lowerThird : {};
  const ck = src.clock && typeof src.clock === 'object' ? src.clock : {};
  const wt = src.weather && typeof src.weather === 'object' ? src.weather : {};
  const tk = src.ticker && typeof src.ticker === 'object' ? src.ticker : {};

  const accentColor =
    typeof src.accentColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(src.accentColor)
      ? src.accentColor
      : '#f59e0b';
  const allowedModes = new Set(['now', 'music', 'next', 'live', 'prayer', 'alert']);
  const mode = allowedModes.has(lt.mode) ? lt.mode : 'now';
  const latNum = typeof wt.lat === 'number' && Number.isFinite(wt.lat) && Math.abs(wt.lat) <= 90 ? wt.lat : null;
  const lonNum = typeof wt.lon === 'number' && Number.isFinite(wt.lon) && Math.abs(wt.lon) <= 180 ? wt.lon : null;

  const feeds = (Array.isArray(tk.feeds) ? tk.feeds : [])
    .map((u) => String(u || '').trim())
    .filter((u) => /^https?:\/\//i.test(u))
    .slice(0, 12);
  const customMessages = (Array.isArray(tk.customMessages) ? tk.customMessages : [])
    .map((m) => String(m || '').trim().slice(0, 220))
    .filter(Boolean)
    .slice(0, 12);

  return {
    accentColor,
    lowerThird: {
      visible: Boolean(lt.visible),
      mode,
      label: String(lt.label || (mode === 'next' ? 'A CONTINUACIÓN' : 'ESTÁS VIENDO')).slice(0, 60),
      title: String(lt.title || '').slice(0, 140),
      sub: String(lt.sub || '').slice(0, 120),
      position: sanitizeGraphicsPos(lt.position, 'bottom-left'),
      offsetX: clampGraphicsNum(lt.offsetX, 0, 1500, 56),
      offsetY: clampGraphicsNum(lt.offsetY, 0, 920, 82),
      scale: clampGraphicsScale(lt.scale),
    },
    clock: {
      visible: Boolean(ck.visible),
      showSeconds: Boolean(ck.showSeconds),
      showDate: ck.showDate !== false,
      hour12: Boolean(ck.hour12),
      position: sanitizeGraphicsPos(ck.position, 'top-right'),
      offsetX: clampGraphicsNum(ck.offsetX, 0, 1500, 48),
      offsetY: clampGraphicsNum(ck.offsetY, 0, 920, 40),
      scale: clampGraphicsScale(ck.scale),
    },
    weather: {
      visible: Boolean(wt.visible),
      city: String(wt.city || '').slice(0, 80),
      lat: latNum,
      lon: lonNum,
      unit: wt.unit === 'F' ? 'F' : 'C',
      position: sanitizeGraphicsPos(wt.position, 'top-right'),
      offsetX: clampGraphicsNum(wt.offsetX, 0, 1500, 250),
      offsetY: clampGraphicsNum(wt.offsetY, 0, 920, 40),
      scale: clampGraphicsScale(wt.scale),
      refreshToken: Number.isFinite(Number(wt.refreshToken)) ? Math.max(0, Math.round(Number(wt.refreshToken))) : 0,
    },
    ticker: {
      visible: Boolean(tk.visible),
      badge: String(tk.badge || 'NOTICIAS').slice(0, 24),
      speedSec: Math.max(20, Math.min(200, Math.round(Number(tk.speedSec) || 60))),
      feeds,
      customMessages,
      position: tk.position === 'top' ? 'top' : 'bottom',
      offsetY: clampGraphicsNum(tk.offsetY, 0, 320, 0),
    },
    updatedAt: Date.now(),
  };
}

function broadcastGraphicsState() {
  const payload = `data: ${JSON.stringify(currentGraphicsState)}\n\n`;
  for (const client of graphicsSseClients) {
    try {
      client.write(payload);
    } catch {
      graphicsSseClients.delete(client);
    }
  }
}

function buildStandaloneBannerHtml() {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>CanalFlow Banner</title>
<style>
  html, body {
    margin: 0; padding: 0; width: 100%; height: 100%;
    background: transparent !important; overflow: hidden;
    font-family: "Segoe UI", system-ui, -apple-system, Roboto, sans-serif;
    user-select: none; pointer-events: none;
  }
  #wrap {
    position: fixed;
    max-width: 1100px;
    opacity: 0;
    transform: translateY(24px);
    transition: opacity 0.45s cubic-bezier(.16,1,.3,1), transform 0.45s cubic-bezier(.16,1,.3,1);
  }
  #wrap.visible { opacity: 1; transform: translateY(0); }
  #wrap.pos-bottom-left { bottom: 82px; left: 74px; }
  #wrap.pos-bottom-right { bottom: 82px; right: 74px; }
  #wrap.pos-top-left { top: 72px; left: 74px; }
  #wrap.pos-top-right { top: 72px; right: 74px; }
  .card {
    display: flex; align-items: stretch;
    background: rgba(11, 15, 23, 0.92);
    border: 1px solid rgba(255, 255, 255, 0.22);
    border-radius: 12px;
    box-shadow: 0 14px 38px rgba(0, 0, 0, 0.62);
    overflow: hidden;
    min-width: 320px;
  }
  .bar { width: 10px; flex-shrink: 0; background: linear-gradient(180deg, #fbbf24, #d97706); }
  .content { padding: 16px 32px 18px 26px; display: flex; flex-direction: column; justify-content: center; }
  .meta { display: flex; align-items: center; gap: 10px; margin-bottom: 5px; }
  .dot { width: 10px; height: 10px; border-radius: 999px; background: #ef4444; flex-shrink: 0; }
  .label { font-size: 18px; font-weight: 800; letter-spacing: 0.08em; text-transform: uppercase; color: #fbbf24; }
  .title { font-size: 36px; line-height: 1.15; font-weight: 800; color: #ffffff; max-width: 980px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sub { font-size: 21px; line-height: 1.25; font-weight: 500; color: #cbd5e1; margin-top: 3px; max-width: 980px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #wrap.mode-music .bar { background: linear-gradient(180deg, #34d399, #0d9488); }
  #wrap.mode-music .dot { background: #34d399; }
  #wrap.mode-music .label { color: #34d399; }
  #wrap.mode-next .bar { background: linear-gradient(180deg, #38bdf8, #0284c7); }
  #wrap.mode-next .dot { background: #38bdf8; border-radius: 2px; }
  #wrap.mode-next .label { color: #38bdf8; }
  #wrap.mode-next .sub { color: #fcd34d; font-weight: 700; }
</style>
</head>
<body>
  <div id="wrap" class="pos-bottom-left mode-now">
    <div class="card">
      <div class="bar"></div>
      <div class="content">
        <div class="meta">
          <span class="dot"></span>
          <span id="label" class="label">ESTÁS VIENDO</span>
        </div>
        <div id="title" class="title"></div>
        <div id="sub" class="sub"></div>
      </div>
    </div>
  </div>
<script>
  (function () {
    var wrap = document.getElementById('wrap');
    var elLabel = document.getElementById('label');
    var elTitle = document.getElementById('title');
    var elSub = document.getElementById('sub');
    var validModes = { now: 1, music: 1, next: 1 };
    var validPos = { 'bottom-left': 1, 'bottom-right': 1, 'top-left': 1, 'top-right': 1 };

    function render(state) {
      var mode = validModes[state.mode] ? state.mode : 'now';
      var pos = validPos[state.position] ? state.position : 'bottom-left';
      var title = String(state.title || '').trim();
      var sub = String(state.sub || '').trim();
      var label = String(state.label || (mode === 'next' ? 'A CONTINUACIÓN' : 'ESTÁS VIENDO')).trim();
      elLabel.textContent = label;
      elTitle.textContent = title;
      elSub.textContent = sub;
      elSub.style.display = sub ? 'block' : 'none';
      wrap.className = 'pos-' + pos + ' mode-' + mode + (state.visible && title ? ' visible' : '');
    }

    var sp = new URLSearchParams(window.location.search);
    var hasUrlTitle = sp.has('title') && String(sp.get('title') || '').trim().length > 0;
    if (hasUrlTitle) {
      render({
        visible: sp.get('show') !== '0',
        mode: sp.get('mode') || 'now',
        position: sp.get('pos') || 'bottom-left',
        label: sp.get('label') || '',
        title: sp.get('title') || '',
        sub: sp.get('sub') || ''
      });
    }

    function poll() {
      fetch('/api/banner', { cache: 'no-store' })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (data) {
          if (!data || typeof data.updatedAt !== 'number') return;
          if (data.updatedAt === 0 && hasUrlTitle) return;
          render(data);
        })
        .catch(function () {});
    }
    poll();
    setInterval(poll, 300);
  })();
</script>
</body>
</html>`;
}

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
    const isAllowedWeb =
      parsed.hostname === 'josejuliangarcia434-coder.github.io' ||
      parsed.hostname.endsWith('.run.app');
    if (isLocal || isAllowedWeb) {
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
let latestShutdownState = null;
let isClosingAfterCleanup = false;

async function sendDirectVmixCmd(host, port, params, timeoutMs = 1200) {
  const qs = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => qs.set(k, String(v)));
  const url = `http://${host}:${port}/api/?${qs.toString()}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  return res.ok;
}

async function performVmixShutdownCleanup(state) {
  if (!state || typeof state !== 'object') return;
  const host = String(state.host || '').trim();
  const port = Number(state.port || 8088);
  const connectionMode = String(state.connectionMode || 'simulator');
  if (connectionMode === 'simulator' || !isValidTargetHost(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    return;
  }

  currentBannerState = { ...currentBannerState, visible: false, updatedAt: Date.now() };
  currentGraphicsState = {
    ...currentGraphicsState,
    lowerThird: { ...currentGraphicsState.lowerThird, visible: false },
    updatedAt: Date.now(),
  };
  broadcastGraphicsState();

  // 1. Hide logo & both title overlay channels (1..8 deduplicated)
  const overlayChannels = Array.from(
    new Set(
      (Array.isArray(state.overlayChannels) ? state.overlayChannels : [])
        .map((c) => Number(c))
        .filter((c) => Number.isInteger(c) && c >= 1 && c <= 8)
    )
  );
  for (const ch of overlayChannels) {
    try {
      await sendDirectVmixCmd(host, port, { Function: `OverlayInput${ch}Out` }, 800);
    } catch {
      // Best-effort
    }
  }

  // 2. Fetch current vMix XML once so we can stop every Running video/audio/list input cleanly
  let xmlText = '';
  try {
    const res = await fetch(`http://${host}:${port}/api/`, { signal: AbortSignal.timeout(1500) });
    if (res.ok) xmlText = await res.text();
  } catch {
    return; // vMix unreachable or closed — skip remaining calls immediately
  }

  const managedKeys = Array.from(
    new Set(
      (Array.isArray(state.managedKeys) ? state.managedKeys : [])
        .map((k) => String(k || '').trim())
        .filter(Boolean)
    )
  );
  const staticVideoRefs = Array.from(
    new Set(
      (Array.isArray(state.staticVideoRefs) ? state.staticVideoRefs : [])
        .map((k) => String(k || '').trim())
        .filter(Boolean)
    )
  );
  const managedSet = new Set(managedKeys.map((k) => k.toLowerCase()));
  const adInputNum = Number(state.adInputNumber || 0);

  // Parse <input ...> attributes from XML without needing external DOM libraries
  const inputTagMatches = xmlText.match(/<input\b[^>]*>/gi) || [];
  const parsedInputs = inputTagMatches.map((tag) => {
    const attr = (name) => {
      const m = tag.match(new RegExp(`\\b${name}="([^"]*)"`, 'i'));
      return m ? m[1] : '';
    };
    return {
      key: attr('key'),
      number: Number(attr('number') || 0),
      type: attr('type'),
      state: attr('state'),
    };
  });

  const keysToPauseAndRewind = new Set();
  const keysToRemove = new Set(managedKeys);

  for (const inp of parsedInputs) {
    const typeLower = (inp.type || '').toLowerCase();
    const isMediaType =
      typeLower === 'video' ||
      typeLower === 'videolist' ||
      typeLower === 'list' ||
      typeLower === 'audiofile' ||
      typeLower === 'audio';
    const isManaged = Boolean(inp.key && managedSet.has(inp.key.toLowerCase()));
    const targetRef = inp.key || (inp.number > 0 ? String(inp.number) : '');
    if (!targetRef) continue;

    if (isManaged || (isMediaType && inp.state === 'Running')) {
      keysToPauseAndRewind.add(targetRef);
    }
    if (adInputNum > 0 && inp.number === adInputNum && typeLower.includes('list')) {
      keysToPauseAndRewind.add(targetRef);
      try {
        await sendDirectVmixCmd(host, port, { Function: 'ListRemoveAll', Input: targetRef }, 800);
      } catch {
        // Best-effort
      }
    }
  }

  for (const ref of staticVideoRefs) {
    keysToPauseAndRewind.add(ref);
  }

  for (const key of keysToPauseAndRewind) {
    try {
      await sendDirectVmixCmd(host, port, { Function: 'Pause', Input: key }, 800);
      await sendDirectVmixCmd(host, port, { Function: 'SetPosition', Input: key, Value: 0 }, 800);
    } catch {
      // Best-effort
    }
  }

  // Remove dynamically added video/ad/preload inputs so no CanalFlow videos remain in vMix
  for (const key of keysToRemove) {
    try {
      await sendDirectVmixCmd(host, port, { Function: 'RemoveInput', Input: key }, 800);
    } catch {
      // Best-effort
    }
  }
}

function buildLocalPreviewUrl(filePath) {
  return `http://127.0.0.1:${STATIC_PORT}/__local_media?path=${encodeURIComponent(filePath)}`;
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

async function handleSharedGraphicsAndRss(req, res, reqUrl) {
  const pathname = reqUrl.pathname;
  if (pathname === '/api/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return true;
  }

  if (pathname === '/banner') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(buildStandaloneBannerHtml());
    return true;
  }

  if (pathname === '/api/banner') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'POST') {
      const chunks = [];
      let total = 0;
      for await (const chunk of req) {
        total += chunk.length;
        if (total > 8192) break;
        chunks.push(chunk);
      }
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        currentBannerState = sanitizeBannerState(body);
      } catch {
        // Ignore malformed body
      }
    }
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(currentBannerState));
    return true;
  }

  if (pathname === '/api/banner/set') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    currentBannerState = sanitizeBannerState({
      visible: reqUrl.searchParams.get('show') !== '0',
      mode: reqUrl.searchParams.get('mode') || 'now',
      label: reqUrl.searchParams.get('label') || '',
      title: reqUrl.searchParams.get('title') || '',
      sub: reqUrl.searchParams.get('sub') || '',
      position: reqUrl.searchParams.get('pos') || 'bottom-left',
    });
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify({ ok: true, state: currentBannerState }));
    return true;
  }

  if (pathname === '/api/banner-image' && req.method === 'POST') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const chunks = [];
    let total = 0;
    for await (const chunk of req) {
      total += chunk.length;
      if (total > 7 * 1024 * 1024) {
        res.writeHead(413, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Imagen demasiado grande' }));
        return true;
      }
      chunks.push(chunk);
    }
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
      const saved = saveBannerPngFile(body.dataUrl);
      res.writeHead(saved.ok ? 200 : 400, {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      });
      res.end(JSON.stringify(saved));
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'JSON inválido' }));
    }
    return true;
  }

  if (pathname === '/graphics') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    const candidates = [
      path.join(DIST_DIR, 'graphics.html'),
      path.join(__dirname, '..', 'public', 'graphics.html'),
    ];
    const htmlFile = candidates.find((p) => fs.existsSync(p));
    if (!htmlFile) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('graphics.html no encontrado. Recompila el ejecutable.');
      return true;
    }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(htmlFile).pipe(res);
    return true;
  }

  if (pathname === '/api/graphics/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Access-Control-Allow-Origin': '*',
      'X-Accel-Buffering': 'no',
    });
    res.write(`data: ${JSON.stringify(currentGraphicsState)}\n\n`);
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
    return true;
  }

  if (pathname === '/api/graphics') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'POST') {
      const chunks = [];
      let total = 0;
      for await (const chunk of req) {
        total += chunk.length;
        if (total > 64 * 1024) break;
        chunks.push(chunk);
      }
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
        currentGraphicsState = sanitizeGraphicsState(body);
        broadcastGraphicsState();
      } catch {
        // Ignore malformed body
      }
    }
    res.writeHead(200, {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
    });
    res.end(JSON.stringify(currentGraphicsState));
    return true;
  }

  if (pathname === '/api/rss') {
    res.setHeader('Access-Control-Allow-Origin', '*');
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
          res.end(JSON.stringify({ ok: true, service: 'CanalFlow Embedded vMix Bridge' }));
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

  const getAutoLaunchContext = () => {
    const portableExe = process.env.PORTABLE_EXECUTABLE_FILE || '';
    const isPortable = Boolean(portableExe);
    const exePath = portableExe || process.execPath;
    const startupDir =
      process.platform === 'win32'
        ? path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup')
        : '';
    const shortcutPath = startupDir ? path.join(startupDir, 'CanalFlow vMix.lnk') : '';
    return { isPortable, exePath, shortcutPath, isPackaged: app.isPackaged };
  };

  const readAutoLaunchState = () => {
    const ctx = getAutoLaunchContext();
    if (!ctx.isPackaged) {
      return {
        enabled: false,
        isPackaged: false,
        isPortable: ctx.isPortable,
        exePath: ctx.exePath,
        method: 'none',
      };
    }

    let registryEnabled = false;
    try {
      const settings = app.getLoginItemSettings({
        path: ctx.exePath,
        args: ['--autostart'],
      });
      registryEnabled = Boolean(settings.openAtLogin);
    } catch {
      registryEnabled = false;
    }

    let shortcutEnabled = false;
    if (process.platform === 'win32' && ctx.shortcutPath) {
      try {
        shortcutEnabled = fs.existsSync(ctx.shortcutPath);
      } catch {
        shortcutEnabled = false;
      }
    }

    const enabled = registryEnabled || shortcutEnabled;
    const method = registryEnabled ? 'registry' : shortcutEnabled ? 'startup_shortcut' : 'none';
    return {
      enabled,
      isPackaged: true,
      isPortable: ctx.isPortable,
      exePath: ctx.exePath,
      method,
    };
  };

  ipcMain.handle('canalflow:get-auto-launch', () => {
    try {
      return readAutoLaunchState();
    } catch (err) {
      return {
        enabled: false,
        isPackaged: app.isPackaged,
        isPortable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
        method: 'none',
        error: err instanceof Error ? err.message : String(err),
      };
    }
  });

  ipcMain.handle('canalflow:set-auto-launch', (_event, enabled) => {
    const active = Boolean(enabled);
    const ctx = getAutoLaunchContext();

    if (!ctx.isPackaged) {
      return {
        ok: false,
        enabled: false,
        isPackaged: false,
        isPortable: ctx.isPortable,
        method: 'none',
        error:
          'El inicio automático con Windows solo puede registrarse desde el ejecutable compilado (.exe), no en modo desarrollo.',
      };
    }

    if (active && !fs.existsSync(ctx.exePath)) {
      return {
        ok: false,
        enabled: false,
        isPackaged: true,
        isPortable: ctx.isPortable,
        method: 'none',
        error: `No se encontró el ejecutable en: ${ctx.exePath}`,
      };
    }

    const removeShortcutIfExists = () => {
      if (process.platform === 'win32' && ctx.shortcutPath && fs.existsSync(ctx.shortcutPath)) {
        try {
          fs.unlinkSync(ctx.shortcutPath);
        } catch {
          // Best-effort cleanup
        }
      }
    };

    try {
      if (!active) {
        // Clear both args-matched entry, legacy default entry, and Startup shortcut fallback
        try {
          app.setLoginItemSettings({
            openAtLogin: false,
            path: ctx.exePath,
            args: ['--autostart'],
          });
        } catch {
          // Continue clearing fallback entries
        }
        try {
          app.setLoginItemSettings({
            openAtLogin: false,
            path: process.execPath,
          });
        } catch {
          // Ignore
        }
        removeShortcutIfExists();
        writeWatchdogLog('AUTO-LAUNCH disabled');
        return {
          ok: true,
          enabled: false,
          isPackaged: true,
          isPortable: ctx.isPortable,
          exePath: ctx.exePath,
          method: 'none',
        };
      }

      // First try native OS login item (Windows Registry Run / macOS Login Item)
      let registryOk = false;
      let registryErr = null;
      try {
        app.setLoginItemSettings({
          openAtLogin: true,
          path: ctx.exePath,
          args: ['--autostart'],
        });
        const verify = app.getLoginItemSettings({
          path: ctx.exePath,
          args: ['--autostart'],
        });
        registryOk = Boolean(verify.openAtLogin);
      } catch (err) {
        registryErr = err instanceof Error ? err.message : String(err);
      }

      if (registryOk) {
        removeShortcutIfExists();
        writeWatchdogLog(`AUTO-LAUNCH enabled via registry: ${ctx.exePath}`);
        return {
          ok: true,
          enabled: true,
          isPackaged: true,
          isPortable: ctx.isPortable,
          exePath: ctx.exePath,
          method: 'registry',
        };
      }

      // Windows fallback: native Startup folder .lnk shortcut (reliable for portable & policy-restricted PCs)
      if (process.platform === 'win32' && ctx.shortcutPath) {
        const startupDir = path.dirname(ctx.shortcutPath);
        if (!fs.existsSync(startupDir)) {
          fs.mkdirSync(startupDir, { recursive: true });
        }
        const created = shell.writeShortcutLink(ctx.shortcutPath, 'create', {
          target: ctx.exePath,
          args: '--autostart',
          cwd: path.dirname(ctx.exePath),
          description: 'CanalFlow vMix - Inicio automático',
        });
        if (created && fs.existsSync(ctx.shortcutPath)) {
          writeWatchdogLog(`AUTO-LAUNCH enabled via startup shortcut: ${ctx.shortcutPath} -> ${ctx.exePath}`);
          return {
            ok: true,
            enabled: true,
            isPackaged: true,
            isPortable: ctx.isPortable,
            exePath: ctx.exePath,
            method: 'startup_shortcut',
          };
        }
      }

      return {
        ok: false,
        enabled: false,
        isPackaged: true,
        isPortable: ctx.isPortable,
        exePath: ctx.exePath,
        method: 'none',
        error:
          registryErr ||
          'Windows no confirmó el registro de inicio automático. Puedes verificar permisos o crear un acceso directo en shell:startup.',
      };
    } catch (err) {
      return {
        ok: false,
        enabled: false,
        isPackaged: true,
        isPortable: ctx.isPortable,
        exePath: ctx.exePath,
        method: 'none',
        error: err instanceof Error ? err.message : String(err),
      };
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

  ipcMain.on('canalflow:sync-shutdown-state', (_event, payload) => {
    if (payload && typeof payload === 'object') {
      latestShutdownState = payload;
    } else {
      latestShutdownState = null;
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

  ipcMain.handle('canalflow:save-banner-png', (_event, dataUrl) => {
    try {
      return saveBannerPngFile(dataUrl);
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'No se pudo guardar el PNG' };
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

  function isAllowedAuthPopupUrl(rawUrl) {
    if (!rawUrl || rawUrl === 'about:blank') return true;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      return (
        host === 'accounts.google.com' ||
        host.endsWith('.firebaseapp.com') ||
        host.endsWith('.web.app') ||
        host === 'apis.google.com' ||
        host.endsWith('.googleusercontent.com')
      );
    } catch {
      return false;
    }
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAuthPopupUrl(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          backgroundColor: '#0B0F17',
          webPreferences: {
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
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

  mainWindow.on('close', (event) => {
    if (isClosingAfterCleanup) return;
    isClosingAfterCleanup = true;
    event.preventDefault();

    const finishClose = () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.destroy();
      }
    };

    const run = async () => {
      // Finalize persisted playout state so next startup opens clean (not stuck ON AIR)
      if (mainWindow && !mainWindow.isDestroyed()) {
        try {
          await mainWindow.webContents.executeJavaScript(
            `try {
              var k = 'canalflow_playout_live_v2';
              var raw = localStorage.getItem(k);
              if (raw) {
                var s = JSON.parse(raw);
                s.isRunning = false;
                s.elapsedSec = 0;
                s.anchorElapsedSec = 0;
                s.anchorTimestampMs = Date.now();
                s.overlayActive = false;
                s.interruptedProgram = null;
                s.emergencyActive = false;
                s.preloadedBlockId = null;
                s.preloadedAdBreakId = null;
                s.pendingFixedBlock = null;
                s.qcAlert = null;
                localStorage.setItem(k, JSON.stringify(s));
              }
            } catch (e) {}`
          );
        } catch {
          // Ignore if renderer already exited
        }
      }
      if (latestShutdownState) {
        writeWatchdogLog('Window close -> running vMix cleanup');
        await performVmixShutdownCleanup(latestShutdownState);
      }
    };

    // Hard 4.5s cap so closing the app never hangs even if vMix is unresponsive
    const safetyTimer = setTimeout(finishClose, 4500);
    void run()
      .catch((err) => {
        writeWatchdogLog(`SHUTDOWN CLEANUP ERROR: ${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => {
        clearTimeout(safetyTimer);
        finishClose();
      });
  });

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
    const launchedAtBoot = process.argv.includes('--autostart');
    if (launchedAtBoot) {
      writeWatchdogLog('Launched with --autostart flag');
    }
    registerIpcHandlers();
    void createWindow().catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      writeWatchdogLog(`STARTUP ERROR: ${msg}`);
      dialog.showErrorBox(
        'Error al iniciar CanalFlow vMix',
        `No se pudo abrir la interfaz local (puerto ${STATIC_PORT}).\n\nDetalle: ${msg}`
      );
      app.quit();
    });

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        void createWindow().catch((err) => {
          writeWatchdogLog(`ACTIVATE ERROR: ${err instanceof Error ? err.message : String(err)}`);
        });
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
