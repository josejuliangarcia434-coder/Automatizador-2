/**
 * Generador nativo de banners 1920x1080 en PNG transparente (RGBA) mediante Canvas HTML5.
 * 100% libre de Web Browser (CEF) y XAML: evita bloqueos en vMix y nunca interfiere
 * con inputs web externos como overlays.uno.
 */

export type BannerMode = 'now' | 'music' | 'next';
export type BannerPosition = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

export interface RenderBannerOptions {
  mode: BannerMode;
  label: string;
  title: string;
  subtitle: string;
  position: BannerPosition;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function truncateToWidth(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  const clean = text.trim();
  if (!clean) return '';
  if (ctx.measureText(clean).width <= maxWidth) return clean;
  let cut = clean;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut.trimEnd()}…`;
}

/**
 * Renders a broadcast-grade 1920x1080 transparent PNG lower-third and returns its
 * base64 data URL (data:image/png;base64,...).
 */
export function renderBannerPngDataUrl(opts: RenderBannerOptions): string {
  const W = 1920;
  const H = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Fully transparent background
  ctx.clearRect(0, 0, W, H);

  const labelFont = '800 20px "Segoe UI", "Plus Jakarta Sans", system-ui, sans-serif';
  const titleFont = '800 40px "Segoe UI", "Outfit", system-ui, sans-serif';
  const subFont =
    opts.mode === 'next'
      ? '700 24px "Segoe UI", "Plus Jakarta Sans", system-ui, sans-serif'
      : '500 24px "Segoe UI", "Plus Jakarta Sans", system-ui, sans-serif';

  const maxTextW = 980;
  const safeLabel = (
    opts.label || (opts.mode === 'next' ? 'A CONTINUACIÓN' : 'ESTÁS VIENDO')
  ).toUpperCase();

  ctx.font = labelFont;
  const labelW = ctx.measureText(safeLabel).width + 24;

  ctx.font = titleFont;
  const titleText = truncateToWidth(ctx, opts.title || 'En emisión', maxTextW);
  const titleW = ctx.measureText(titleText).width;

  ctx.font = subFont;
  const subText = truncateToWidth(ctx, opts.subtitle || '', maxTextW);
  const subW = subText ? ctx.measureText(subText).width : 0;

  const accentW = 12;
  const padLeft = 28;
  const padRight = 38;
  const padTop = 20;
  const padBottom = 22;

  const contentW = Math.max(280, Math.min(maxTextW, Math.max(labelW, titleW, subW)));
  const cardW = accentW + padLeft + contentW + padRight;
  const cardH = padTop + 26 + 8 + 46 + (subText ? 8 + 28 : 0) + padBottom;

  const marginX = 76;
  const marginY = 82;
  const isRight = opts.position === 'bottom-right' || opts.position === 'top-right';
  const isTop = opts.position === 'top-left' || opts.position === 'top-right';
  const x = isRight ? W - marginX - cardW : marginX;
  const y = isTop ? marginY : H - marginY - cardH;

  // Accent palette matching broadcast states
  const [barTop, barBot, labelColor, dotColor, subColor] =
    opts.mode === 'next'
      ? ['#38bdf8', '#0284c7', '#38bdf8', '#38bdf8', '#fcd34d']
      : opts.mode === 'music'
      ? ['#34d399', '#0d9488', '#34d399', '#34d399', '#cbd5e1']
      : ['#fbbf24', '#d97706', '#fbbf24', '#ef4444', '#cbd5e1'];

  // Soft drop shadow
  ctx.save();
  ctx.shadowColor = 'rgba(0, 0, 0, 0.58)';
  ctx.shadowBlur = 28;
  ctx.shadowOffsetX = 0;
  ctx.shadowOffsetY = 8;
  drawRoundedRect(ctx, x, y, cardW, cardH, 14);
  ctx.fillStyle = 'rgba(11, 15, 23, 0.94)';
  ctx.fill();
  ctx.restore();

  // Clip rounded corners for crisp left accent bar
  ctx.save();
  drawRoundedRect(ctx, x, y, cardW, cardH, 14);
  ctx.clip();
  const barGrad = ctx.createLinearGradient(x, y, x, y + cardH);
  barGrad.addColorStop(0, barTop);
  barGrad.addColorStop(1, barBot);
  ctx.fillStyle = barGrad;
  ctx.fillRect(x, y, accentW, cardH);
  ctx.restore();

  // Hairline glass border
  ctx.save();
  drawRoundedRect(ctx, x + 0.5, y + 0.5, cardW - 1, cardH - 1, 14);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.restore();

  const textX = x + accentW + padLeft;
  const labelY = y + padTop + 13;

  // Status dot / square
  ctx.save();
  ctx.fillStyle = dotColor;
  if (opts.mode === 'next') {
    drawRoundedRect(ctx, textX, labelY - 6, 11, 11, 2);
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.arc(textX + 6, labelY - 1, 6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Top badge label
  ctx.textBaseline = 'middle';
  ctx.font = labelFont;
  ctx.fillStyle = labelColor;
  ctx.fillText(safeLabel, textX + 22, labelY);

  // Main headline
  const titleY = labelY + 13 + 8 + 23;
  ctx.font = titleFont;
  ctx.fillStyle = '#ffffff';
  ctx.fillText(titleText, textX, titleY);

  // Optional subtitle / start time
  if (subText) {
    const subY = titleY + 23 + 8 + 14;
    ctx.font = subFont;
    ctx.fillStyle = subColor;
    ctx.fillText(subText, textX, subY);
  }

  return canvas.toDataURL('image/png');
}

export function downloadBannerPng(opts: RenderBannerOptions, fileName = 'canalflow_banner.png'): void {
  const dataUrl = renderBannerPngDataUrl(opts);
  if (!dataUrl) return;
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}
