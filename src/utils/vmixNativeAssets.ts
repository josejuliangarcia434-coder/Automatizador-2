import { CustomOverlayTitle, GraphicsLiveSnapshot, OverlayGraphicsConfig } from '../types/broadcast';

function escapeXml(value: string): string {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Converts CSS #RRGGBB to WPF XAML #AARRGGBB (alpha first). */
function toWpfHex(cssHex: string | undefined, alphaByte = 'FF', fallback = '#FF0B1220'): string {
  const clean = (cssHex || '').trim();
  const m = clean.match(/^#([0-9a-f]{6})$/i);
  if (!m) return fallback;
  return `#${alphaByte.toUpperCase()}${m[1].toUpperCase()}`;
}

export function getXamlFilename(mode: 'now' | 'next'): string {
  if (mode === 'now') return 'CanalFlow_EstasViendo.xaml';
  return 'CanalFlow_AContinuacion.xaml';
}

export function getPngFilename(mode: 'now' | 'next' | 'all'): string {
  if (mode === 'now') return 'CanalFlow_EstasViendo.png';
  if (mode === 'next') return 'CanalFlow_AContinuacion.png';
  return 'CanalFlow_Rotulos.png';
}

/**
 * Generates valid, zero-dependency WPF XAML titles natively supported by vMix
 * (including vMix HD 30) with guaranteed transparent Background="Transparent".
 * Field names exposed to vMix SetText:
 * - now:  Label.Text, Program.Text, Subtitle.Text
 * - next: Label.Text, Program.Text, Time.Text
 */
export function buildNativeXamlTitle(
  mode: 'now' | 'next',
  config: OverlayGraphicsConfig,
  snapshot: GraphicsLiveSnapshot
): string {
  const bgSolid = toWpfHex(config.bgColor, 'EB', '#EB0B1220');
  const accent = toWpfHex(config.accentColor, 'FF', '#FFD97706');
  const textCol = toWpfHex(config.textColor, 'FF', '#FFF8FAFC');

  if (mode === 'now') {
    return `<?xml version="1.0" encoding="utf-8"?>
<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
             Width="1920" Height="1080" Background="Transparent">
  <Grid Background="Transparent">
    <Border HorizontalAlignment="Left" VerticalAlignment="Bottom"
            Margin="48,0,0,72" CornerRadius="10"
            Background="${bgSolid}" BorderBrush="#33FFFFFF" BorderThickness="1" MaxWidth="980">
      <Grid>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="10" />
          <ColumnDefinition Width="*" />
        </Grid.ColumnDefinitions>
        <Border Grid.Column="0" Background="${accent}" CornerRadius="10,0,0,10" />
        <StackPanel Grid.Column="1" Margin="24,14,32,16">
          <TextBlock x:Name="Label" Text="${escapeXml(config.nowPlayingLabel || 'ESTÁS VIENDO')}"
                     FontFamily="Segoe UI" FontSize="17" FontWeight="Bold" Foreground="${accent}" />
          <TextBlock x:Name="Program" Text="${escapeXml(snapshot.nowTitle || snapshot.stationName || 'En emisión')}"
                     FontFamily="Segoe UI" FontSize="36" FontWeight="Bold" Foreground="${textCol}"
                     TextTrimming="CharacterEllipsis" Margin="0,2,0,0" />
          <TextBlock x:Name="Subtitle" Text="${escapeXml(snapshot.nowSubtitle || '')}"
                     FontFamily="Segoe UI" FontSize="20" Foreground="#DDE2E8F0"
                     TextTrimming="CharacterEllipsis" Margin="0,2,0,0" />
        </StackPanel>
      </Grid>
    </Border>
  </Grid>
</UserControl>
`;
  }

  const timeText = snapshot.nextStartTime ? snapshot.nextStartTime.slice(0, 5) : '';
  return `<?xml version="1.0" encoding="utf-8"?>
<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
             Width="1920" Height="1080" Background="Transparent">
  <Grid Background="Transparent">
    <Border HorizontalAlignment="Right" VerticalAlignment="Bottom"
            Margin="0,0,48,72" CornerRadius="10"
            Background="${bgSolid}" BorderBrush="#33FFFFFF" BorderThickness="1" MaxWidth="900">
      <Grid>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="10" />
          <ColumnDefinition Width="*" />
        </Grid.ColumnDefinitions>
        <Border Grid.Column="0" Background="#FF10B981" CornerRadius="10,0,0,10" />
        <StackPanel Grid.Column="1" Margin="24,14,32,16">
          <StackPanel Orientation="Horizontal">
            <TextBlock x:Name="Label" Text="${escapeXml(config.upNextLabel || 'A CONTINUACIÓN')}"
                       FontFamily="Segoe UI" FontSize="17" FontWeight="Bold" Foreground="#FF34D399"
                       VerticalAlignment="Center" />
            <Border Background="#26FFFFFF" CornerRadius="4" Padding="8,2" Margin="14,0,0,0">
              <TextBlock x:Name="Time" Text="${escapeXml(timeText)}"
                         FontFamily="Consolas" FontSize="16" FontWeight="Bold" Foreground="#FFFFFFFF" />
            </Border>
          </StackPanel>
          <TextBlock x:Name="Program" Text="${escapeXml(snapshot.nextTitle || 'Próximo programa')}"
                     FontFamily="Segoe UI" FontSize="34" FontWeight="Bold" Foreground="${textCol}"
                     TextTrimming="CharacterEllipsis" Margin="0,4,0,0" />
        </StackPanel>
      </Grid>
    </Border>
  </Grid>
</UserControl>
`;
}

export function buildCustomXamlTitle(
  item: CustomOverlayTitle,
  config: OverlayGraphicsConfig
): string {
  const bgSolid = toWpfHex(config.bgColor, 'EB', '#EB0B1220');
  const accent = toWpfHex(item.accentColor || config.accentColor, 'FF', '#FFD97706');
  const textCol = toWpfHex(config.textColor, 'FF', '#FFF8FAFC');
  const hAlign = item.position === 'bottom-right' || item.position === 'top-right' ? 'Right' : 'Left';
  const vAlign = item.position === 'top-left' || item.position === 'top-right' ? 'Top' : 'Bottom';
  const margin =
    item.position === 'top-left'
      ? '48,48,0,0'
      : item.position === 'top-right'
        ? '0,48,48,0'
        : item.position === 'bottom-right'
          ? '0,0,48,180'
          : '48,0,0,180';

  return `<?xml version="1.0" encoding="utf-8"?>
<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
             Width="1920" Height="1080" Background="Transparent">
  <Grid Background="Transparent">
    <Border HorizontalAlignment="${hAlign}" VerticalAlignment="${vAlign}"
            Margin="${margin}" CornerRadius="10"
            Background="${bgSolid}" BorderBrush="#33FFFFFF" BorderThickness="1" MaxWidth="980">
      <Grid>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="10" />
          <ColumnDefinition Width="*" />
        </Grid.ColumnDefinitions>
        <Border Grid.Column="0" Background="${accent}" CornerRadius="10,0,0,10" />
        <StackPanel Grid.Column="1" Margin="24,14,32,16">
          <TextBlock x:Name="Label" Text="${escapeXml(item.badge || 'TÍTULO')}"
                     FontFamily="Segoe UI" FontSize="17" FontWeight="Bold" Foreground="${accent}" />
          <TextBlock x:Name="Program" Text="${escapeXml(item.title || '')}"
                     FontFamily="Segoe UI" FontSize="36" FontWeight="Bold" Foreground="${textCol}"
                     TextTrimming="CharacterEllipsis" Margin="0,2,0,0" />
          <TextBlock x:Name="Subtitle" Text="${escapeXml(item.subtitle || '')}"
                     FontFamily="Segoe UI" FontSize="20" Foreground="#DDE2E8F0"
                     TextTrimming="CharacterEllipsis" Margin="0,2,0,0" />
        </StackPanel>
      </Grid>
    </Border>
  </Grid>
</UserControl>
`;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function hexToRgba(hex: string | undefined, alpha: number): string {
  const m = (hex || '').trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return `rgba(11, 18, 32, ${alpha})`;
  const r = parseInt(m[1].slice(0, 2), 16);
  const g = parseInt(m[1].slice(2, 4), 16);
  const b = parseInt(m[1].slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Renders a crisp 1920x1080 true RGBA transparent PNG overlay on an offscreen
 * canvas for "Estás viendo" and/or "A continuación".
 */
export function renderOverlayPngDataUrl(
  mode: 'now' | 'next' | 'all',
  config: OverlayGraphicsConfig,
  snapshot: GraphicsLiveSnapshot
): string {
  const W = 1920;
  const H = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, W, H);
  const accent = config.accentColor || '#D97706';
  const textCol = config.textColor || '#F8FAFC';

  const drawNowCard = (bottomOffset: number) => {
    const label = (config.nowPlayingLabel || 'ESTÁS VIENDO').toUpperCase();
    const title = snapshot.nowTitle || snapshot.stationName || 'En emisión';
    const sub = snapshot.nowSubtitle || '';

    ctx.font = '800 36px "Segoe UI", Arial, sans-serif';
    const titleW = ctx.measureText(title).width;
    ctx.font = '700 17px "Segoe UI", Arial, sans-serif';
    const labelW = ctx.measureText(label).width;
    ctx.font = '400 20px "Segoe UI", Arial, sans-serif';
    const subW = sub ? ctx.measureText(sub).width : 0;

    const cardW = Math.min(920, Math.max(380, Math.max(titleW, labelW, subW) + 76));
    const cardH = sub ? 118 : 92;
    const x = 48;
    const y = H - bottomOffset - cardH;

    drawRoundedRect(ctx, x, y, cardW, cardH, 12);
    ctx.fillStyle = hexToRgba(config.bgColor, 0.92);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.stroke();

    ctx.save();
    drawRoundedRect(ctx, x, y, cardW, cardH, 12);
    ctx.clip();
    ctx.fillStyle = accent;
    ctx.fillRect(x, y, 10, cardH);
    ctx.restore();

    ctx.textBaseline = 'top';
    ctx.fillStyle = accent;
    ctx.font = '800 17px "Segoe UI", Arial, sans-serif';
    ctx.fillText(label, x + 30, y + 18);

    ctx.fillStyle = textCol;
    ctx.font = '800 36px "Segoe UI", Arial, sans-serif';
    ctx.fillText(title, x + 30, y + 44, cardW - 56);

    if (sub) {
      ctx.fillStyle = 'rgba(226,232,240,0.88)';
      ctx.font = '400 20px "Segoe UI", Arial, sans-serif';
      ctx.fillText(sub, x + 30, y + 86, cardW - 56);
    }
  };

  const drawNextCard = (bottomOffset: number, alignRight: boolean) => {
    const label = (config.upNextLabel || 'A CONTINUACIÓN').toUpperCase();
    const title = snapshot.nextTitle || 'Próximo programa';
    const timeStr = snapshot.nextStartTime ? snapshot.nextStartTime.slice(0, 5) : '';

    ctx.font = '800 34px "Segoe UI", Arial, sans-serif';
    const titleW = ctx.measureText(title).width;
    ctx.font = '700 17px "Segoe UI", Arial, sans-serif';
    const topW = ctx.measureText(label).width + (timeStr ? 96 : 0);

    const cardW = Math.min(860, Math.max(380, Math.max(titleW, topW) + 76));
    const cardH = 98;
    const x = alignRight ? W - 48 - cardW : 48;
    const y = H - bottomOffset - cardH;

    drawRoundedRect(ctx, x, y, cardW, cardH, 12);
    ctx.fillStyle = hexToRgba(config.bgColor, 0.92);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.stroke();

    ctx.save();
    drawRoundedRect(ctx, x, y, cardW, cardH, 12);
    ctx.clip();
    ctx.fillStyle = '#10B981';
    ctx.fillRect(x, y, 10, cardH);
    ctx.restore();

    ctx.textBaseline = 'top';
    ctx.fillStyle = '#34D399';
    ctx.font = '800 17px "Segoe UI", Arial, sans-serif';
    ctx.fillText(label, x + 30, y + 19);

    if (timeStr) {
      const lw = ctx.measureText(label).width;
      drawRoundedRect(ctx, x + 44 + lw, y + 15, 72, 26, 5);
      ctx.fillStyle = 'rgba(255,255,255,0.15)';
      ctx.fill();
      ctx.fillStyle = '#FFFFFF';
      ctx.font = '700 16px Consolas, monospace';
      ctx.fillText(timeStr, x + 55 + lw, y + 19);
    }

    ctx.fillStyle = textCol;
    ctx.font = '800 34px "Segoe UI", Arial, sans-serif';
    ctx.fillText(title, x + 30, y + 48, cardW - 56);
  };

  if (mode === 'now') {
    drawNowCard(72);
  } else if (mode === 'next') {
    drawNextCard(72, false);
  } else {
    if (snapshot.nowVisible && snapshot.nowTitle) drawNowCard(72);
    if (snapshot.nextVisible && snapshot.nextTitle) drawNextCard(72, true);
  }

  return canvas.toDataURL('image/png');
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = 'application/xml;charset=utf-8'
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function downloadDataUrl(filename: string, dataUrl: string): void {
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}
