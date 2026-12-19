/**
 * Zero-dependency, guaranteed-transparent HTML5 broadcast overlay generator
 * designed specifically for vMix Web Browser Input (no React/Tailwind/external
 * font dependency so it loads instantly and offline inside vMix).
 */
export function buildStandaloneOverlayHtml(
  mode: 'ticker' | 'now' | 'next' | 'all'
): string {
  const safeMode =
    mode === 'ticker' || mode === 'now' || mode === 'next' ? mode : 'all';

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>CanalFlow Overlay - ${safeMode}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  :root, html, body {
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: none !important;
    background-color: rgba(0, 0, 0, 0) !important;
    color-scheme: light !important;
    font-family: "Segoe UI", system-ui, -apple-system, Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
    user-select: none;
  }
  .stage { position: fixed; inset: 0; overflow: hidden; pointer-events: none; background: transparent !important; }

  .card {
    position: absolute;
    display: flex;
    align-items: stretch;
    border-radius: 10px;
    overflow: hidden;
    border: 1px solid rgba(255,255,255,0.16);
    box-shadow: 0 12px 32px rgba(0,0,0,0.45);
    opacity: 0;
    transform: translateY(18px);
    transition: opacity 0.35s ease, transform 0.35s ease;
    pointer-events: none;
  }
  .card.visible { opacity: 1; transform: translateY(0); }
  .card-bar { width: 8px; flex-shrink: 0; }
  .card-body { padding: 14px 26px; min-width: 320px; max-width: 820px; }
  .card-kicker {
    font-size: 13px;
    font-weight: 800;
    letter-spacing: 0.2em;
    text-transform: uppercase;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  .card-time {
    font-family: Consolas, "Courier New", monospace;
    font-size: 13px;
    font-weight: 700;
    color: #fff;
    background: rgba(255,255,255,0.14);
    padding: 2px 8px;
    border-radius: 4px;
  }
  .card-title {
    font-size: 30px;
    font-weight: 800;
    line-height: 1.15;
    margin-top: 3px;
    color: #f8fafc;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .card-sub {
    font-size: 16px;
    color: rgba(226,232,240,0.9);
    margin-top: 2px;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  #nowCard { left: 48px; bottom: ${safeMode === 'now' ? '56px' : '96px'}; }
  #nextCard { ${safeMode === 'next' ? 'left: 48px; bottom: 56px;' : 'right: 48px; bottom: 96px;'} }

  #tickerBar {
    position: absolute;
    left: 0; right: 0; bottom: 0;
    display: flex;
    align-items: stretch;
    border-top: 3px solid #D97706;
    background: #0B1220;
    box-shadow: 0 -8px 28px rgba(0,0,0,0.45);
    opacity: 0;
    transform: translateY(100%);
    transition: opacity 0.3s ease, transform 0.3s ease;
    height: 54px;
  }
  #tickerBar.visible { opacity: 1; transform: translateY(0); }
  #tickerBadge {
    padding: 0 22px;
    display: flex;
    align-items: center;
    background: #D97706;
    color: #fff;
    font-weight: 800;
    font-size: 15px;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    white-space: nowrap;
    flex-shrink: 0;
  }
  #tickerViewport {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    display: flex;
    align-items: center;
    position: relative;
  }
  #tickerTrack {
    display: inline-flex;
    align-items: center;
    white-space: nowrap;
    width: max-content;
    font-weight: 600;
    font-size: 24px;
    color: #F8FAFC;
    animation: cfScroll 65s linear infinite;
    will-change: transform;
  }
  #tickerTrack span { padding-right: 72px; flex-shrink: 0; }
  #tickerClock {
    padding: 0 22px;
    display: flex;
    align-items: center;
    justify-content: center;
    font-family: Consolas, "Courier New", monospace;
    font-size: 22px;
    font-weight: 700;
    color: #F8FAFC;
    background: rgba(0,0,0,0.32);
    border-left: 1px solid rgba(255,255,255,0.16);
    flex-shrink: 0;
  }
  @keyframes cfScroll {
    0% { transform: translate3d(0,0,0); }
    100% { transform: translate3d(-50%,0,0); }
  }
</style>
</head>
<body>
<div class="stage">
  <div id="nowCard" class="card" style="background: rgba(11,18,32,0.92);">
    <div id="nowBar" class="card-bar" style="background:#D97706;"></div>
    <div class="card-body">
      <div id="nowKicker" class="card-kicker" style="color:#D97706;">ESTÁS VIENDO</div>
      <div id="nowTitle" class="card-title"></div>
      <div id="nowSub" class="card-sub"></div>
    </div>
  </div>

  <div id="nextCard" class="card" style="background: rgba(11,18,32,0.92);">
    <div class="card-bar" style="background:#10B981;"></div>
    <div class="card-body">
      <div class="card-kicker" style="color:#34D399;">
        <span id="nextLabel">A CONTINUACIÓN</span>
        <span id="nextTime" class="card-time" style="display:none;"></span>
      </div>
      <div id="nextTitle" class="card-title"></div>
      <div id="nextSub" class="card-sub"></div>
    </div>
  </div>

  <div id="tickerBar">
    <div id="tickerBadge">NOTICIAS CATÓLICAS</div>
    <div id="tickerViewport">
      <div id="tickerTrack">
        <span id="t1">Conectando con CanalFlow...</span>
        <span id="t2" aria-hidden="true">Conectando con CanalFlow...</span>
      </div>
    </div>
    <div id="tickerClock">00:00</div>
  </div>
</div>
<script>
(function(){
  const MODE = ${JSON.stringify(safeMode)};
  const elNow = document.getElementById('nowCard');
  const elNowBar = document.getElementById('nowBar');
  const elNowKicker = document.getElementById('nowKicker');
  const elNowTitle = document.getElementById('nowTitle');
  const elNowSub = document.getElementById('nowSub');
  const elNext = document.getElementById('nextCard');
  const elNextLabel = document.getElementById('nextLabel');
  const elNextTime = document.getElementById('nextTime');
  const elNextTitle = document.getElementById('nextTitle');
  const elNextSub = document.getElementById('nextSub');
  const elTicker = document.getElementById('tickerBar');
  const elBadge = document.getElementById('tickerBadge');
  const elTrack = document.getElementById('tickerTrack');
  const elT1 = document.getElementById('t1');
  const elT2 = document.getElementById('t2');
  const elClock = document.getElementById('tickerClock');

  let lastText = '';
  let lastSpeed = 0;

  function pad(n){ return n < 10 ? '0' + n : '' + n; }
  function updateClock(){
    const d = new Date();
    elClock.textContent = pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  updateClock();
  setInterval(updateClock, 1000);

  function hexAlpha(hex, alpha){
    if (!hex || typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return 'rgba(11,18,32,' + alpha + ')';
    const r = parseInt(hex.slice(1,3), 16);
    const g = parseInt(hex.slice(3,5), 16);
    const b = parseInt(hex.slice(5,7), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  const params = new URLSearchParams(window.location.search);
  const urlBg = (params.get('bg') || '').toLowerCase();

  function applyKeyBackground(keyMode){
    const chosen = urlBg === 'green' || urlBg === 'blue' || urlBg === 'transparent' ? urlBg : (keyMode || 'transparent');
    const bgVal = chosen === 'green' ? '#00FF00' : (chosen === 'blue' ? '#0000FF' : 'rgba(0,0,0,0)');
    document.documentElement.style.setProperty('background-color', bgVal, 'important');
    document.body.style.setProperty('background-color', bgVal, 'important');
  }
  applyKeyBackground('transparent');

  function applyState(payload){
    const cfg = (payload && payload.config) || {};
    const live = (payload && payload.snapshot) || {};
    applyKeyBackground(cfg.overlayKeyMode);
    const bg = cfg.tickerBgColor || '#0B1220';
    const accent = cfg.tickerAccentColor || '#D97706';
    const txt = cfg.tickerTextColor || '#F8FAFC';
    const fontSize = Math.max(14, Math.min(40, Number(cfg.tickerFontSizePx) || 22));
    const speed = Math.max(20, Math.min(240, Number(cfg.tickerSpeedSec) || 65));
    const sep = cfg.tickerSeparator || '   \\u2726   ';

    // Ticker
    const tickerOn = (MODE === 'ticker' || MODE === 'all') &&
      (live.tickerVisible !== undefined ? Boolean(live.tickerVisible) : (cfg.tickerEnabled !== false));
    elTicker.classList.toggle('visible', tickerOn);
    elTicker.style.background = bg;
    elTicker.style.borderTopColor = accent;
    elTicker.style.height = Math.max(46, Math.round(fontSize * 2.25)) + 'px';
    elBadge.style.background = accent;
    elBadge.style.fontSize = Math.max(12, Math.round(fontSize * 0.62)) + 'px';
    const stationPrefix = (cfg.showStationBadge !== false && live.stationName)
      ? String(live.stationName).split('·')[0].trim() + ' · '
      : '';
    elBadge.textContent = stationPrefix + (cfg.tickerLabel || 'NOTICIAS CATÓLICAS');
    elClock.style.display = cfg.showClockInTicker === false ? 'none' : 'flex';
    elClock.style.color = txt;
    elClock.style.fontSize = Math.max(15, Math.round(fontSize * 0.88)) + 'px';

    const manual = Array.isArray(cfg.tickerManualMessages)
      ? cfg.tickerManualMessages.map(function(s){ return String(s || '').trim(); }).filter(Boolean)
      : [];
    const headlines = Array.isArray(live.headlines)
      ? live.headlines.map(function(h){ return String((h && h.title) || '').trim(); }).filter(Boolean)
      : [];
    const combined = manual.concat(headlines);
    const fullText = (combined.length > 0 ? combined.join(sep) : 'Señal en vivo · CanalFlow vMix') + sep;
    elTrack.style.color = txt;
    elTrack.style.fontSize = fontSize + 'px';
    if (fullText !== lastText) {
      lastText = fullText;
      elT1.textContent = fullText;
      elT2.textContent = fullText;
    }
    if (speed !== lastSpeed) {
      lastSpeed = speed;
      elTrack.style.animationDuration = speed + 's';
    }
    elTrack.style.animationPlayState = tickerOn ? 'running' : 'paused';

    // Estás viendo
    elNow.style.background = hexAlpha(bg, 0.92);
    elNowBar.style.background = accent;
    elNowKicker.style.color = accent;
    elNowKicker.textContent = cfg.nowPlayingLabel || 'ESTÁS VIENDO';
    elNowTitle.style.color = txt;
    elNowTitle.textContent = live.nowTitle || live.stationName || 'En emisión';
    elNowSub.textContent = live.nowSubtitle || '';
    elNowSub.style.display = live.nowSubtitle ? 'block' : 'none';
    const nowOn = (MODE === 'now' || MODE === 'all') && Boolean(MODE === 'now' ? (live.nowVisible !== false && live.nowTitle) : (live.nowVisible && live.nowTitle));
    elNow.classList.toggle('visible', nowOn);

    // A continuación
    elNext.style.background = hexAlpha(bg, 0.92);
    elNextLabel.textContent = cfg.upNextLabel || 'A CONTINUACIÓN';
    elNextTitle.style.color = txt;
    elNextTitle.textContent = live.nextTitle || '';
    elNextSub.textContent = live.nextSubtitle || '';
    elNextSub.style.display = live.nextSubtitle ? 'block' : 'none';
    const nt = live.nextStartTime ? String(live.nextStartTime).slice(0,5) : '';
    elNextTime.textContent = nt;
    elNextTime.style.display = nt ? 'inline-block' : 'none';
    const nextOn = (MODE === 'next' || MODE === 'all') && Boolean(MODE === 'next' ? (live.nextVisible !== false && live.nextTitle) : (live.nextVisible && live.nextTitle));
    elNext.classList.toggle('visible', nextOn);
  }

  async function poll(){
    try {
      const res = await fetch('/api/graphics/state', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        applyState(data);
        return;
      }
    } catch (_) {}
    applyState(null);
  }

  applyState(null);
  poll();
  setInterval(poll, 1000);
})();
</script>
</body>
</html>`;
}
