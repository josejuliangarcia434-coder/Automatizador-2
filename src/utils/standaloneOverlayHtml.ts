/**
 * Zero-dependency, guaranteed-transparent HTML5 broadcast overlay generator
 * for vMix Web Browser Input supporting ONLY "Estás viendo" (now) and
 * "A continuación" (next).
 */
export function buildStandaloneOverlayHtml(mode: 'now' | 'next' | 'all'): string {
  const safeMode = mode === 'now' || mode === 'next' ? mode : 'all';

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>CanalFlow Rótulos - ${safeMode}</title>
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

  #nowCard { left: 48px; bottom: 56px; }
  #nextCard { ${safeMode === 'next' ? 'left: 48px; bottom: 56px;' : 'right: 48px; bottom: 56px;'} }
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
    const bg = cfg.bgColor || '#0B1220';
    const accent = cfg.accentColor || '#D97706';
    const txt = cfg.textColor || '#F8FAFC';

    // Estás viendo
    elNow.style.background = hexAlpha(bg, 0.92);
    elNowBar.style.background = accent;
    elNowKicker.style.color = accent;
    const stationPrefix = (cfg.showStationBadge !== false && live.stationName)
      ? String(live.stationName).split('·')[0].trim() + ' · '
      : '';
    elNowKicker.textContent = stationPrefix + (cfg.nowPlayingLabel || 'ESTÁS VIENDO');
    elNowTitle.style.color = txt;
    elNowTitle.textContent = live.nowTitle || live.stationName || 'En emisión';
    elNowSub.textContent = live.nowSubtitle || '';
    elNowSub.style.display = live.nowSubtitle ? 'block' : 'none';
    const nowOn = (MODE === 'now' || MODE === 'all') && Boolean(live.nowVisible && live.nowTitle && !live.isAdBreak);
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
    const nextOn = (MODE === 'next' || MODE === 'all') && Boolean(live.nextVisible && live.nextTitle && !live.isAdBreak);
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
