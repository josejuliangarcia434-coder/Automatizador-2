import { GraphicsLiveSnapshot, TickerGraphicsConfig } from '../types/broadcast';
import { pad2 } from './timecode';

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

export function getXamlFilename(mode: 'ticker' | 'now' | 'next'): string {
  if (mode === 'ticker') return 'CanalFlow_Ticker.xaml';
  if (mode === 'now') return 'CanalFlow_EstasViendo.xaml';
  return 'CanalFlow_AContinuacion.xaml';
}

export function getPngFilename(mode: 'ticker' | 'now' | 'next' | 'all'): string {
  if (mode === 'ticker') return 'CanalFlow_Ticker.png';
  if (mode === 'now') return 'CanalFlow_EstasViendo.png';
  if (mode === 'next') return 'CanalFlow_AContinuacion.png';
  return 'CanalFlow_TodoEn1.png';
}

export interface TickerLayoutMetrics {
  fontSize: number;
  barHeight: number;
  motionMode: 'scroll' | 'step' | 'rotate';
  showClock: boolean;
  badgeText: string;
  badgeFontSize: number;
  viewWidth: number;
  stepFontSize: number;
  stepWinChars: number;
}

/**
 * Shared conservative layout calculation used by both the WPF XAML generator
 * and the live SetText step-scroll runner so text never clips at the right edge.
 */
export function computeTickerLayoutMetrics(config: TickerGraphicsConfig): TickerLayoutMetrics {
  const fontSize = Math.max(18, Math.min(34, Number(config.tickerFontSizePx) || 24));
  const barHeight = Math.max(54, Math.round(fontSize * 2.45));
  const motionMode = config.tickerMotionMode || 'step';
  const showClock = config.showClockInTicker !== false;
  const badgeText = (config.tickerLabel || 'NOTICIAS CATÓLICAS').trim();
  const badgeFontSize = Math.max(14, Math.round(fontSize * 0.68));
  // Conservative estimates for Segoe UI Bold badge and Consolas Bold clock at 1920x1080
  const clockWidthEst = showClock ? 136 : 0;
  const badgeWidthEst = Math.max(180, Math.round(badgeText.length * badgeFontSize * 0.78) + 64);
  const viewWidth = Math.max(760, 1920 - badgeWidthEst - clockWidthEst);
  const stepFontSize = Math.max(18, Math.round(fontSize * 0.92));
  // Consolas Bold average advance width is ~0.58-0.61 em; use 0.64 to avoid right-edge ClipToBounds truncation
  const stepWinChars = Math.max(48, Math.min(110, Math.floor((viewWidth - 56) / (stepFontSize * 0.64))));
  return {
    fontSize,
    barHeight,
    motionMode,
    showClock,
    badgeText,
    badgeFontSize,
    viewWidth,
    stepFontSize,
    stepWinChars,
  };
}

/**
 * Generates valid, zero-dependency WPF XAML titles natively supported by vMix
 * (including vMix HD 30) with guaranteed transparent Background="Transparent".
 * Field names are exposed to vMix SetText as:
 * - ticker: Badge.Text, Headline.Text, Clock.Text
 * - now:    Label.Text, Program.Text, Subtitle.Text
 * - next:   Label.Text, Program.Text, Time.Text
 */
export function buildNativeXamlTitle(
  mode: 'ticker' | 'now' | 'next',
  config: TickerGraphicsConfig,
  snapshot: GraphicsLiveSnapshot
): string {
  const bgSolid = toWpfHex(config.tickerBgColor, 'EB', '#EB0B1220');
  const bgBar = toWpfHex(config.tickerBgColor, 'FA', '#FA0B1220');
  const accent = toWpfHex(config.tickerAccentColor, 'FF', '#FFD97706');
  const textCol = toWpfHex(config.tickerTextColor, 'FF', '#FFF8FAFC');
  const nowClock = (() => {
    const d = new Date();
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  })();

  if (mode === 'now') {
    return `<?xml version="1.0" encoding="utf-8"?>
<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
             Width="1920" Height="1080" Background="Transparent">
  <Grid Background="Transparent">
    <Border HorizontalAlignment="Left" VerticalAlignment="Bottom"
            Margin="48,0,0,96" CornerRadius="10"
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

  if (mode === 'next') {
    const timeText = snapshot.nextStartTime ? snapshot.nextStartTime.slice(0, 5) : '';
    return `<?xml version="1.0" encoding="utf-8"?>
<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
             Width="1920" Height="1080" Background="Transparent">
  <Grid Background="Transparent">
    <Border HorizontalAlignment="Right" VerticalAlignment="Bottom"
            Margin="0,0,48,96" CornerRadius="10"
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

  // mode === 'ticker'
  const layout = computeTickerLayoutMetrics(config);
  const { fontSize, barHeight, motionMode, showClock, badgeText, badgeFontSize, viewWidth, stepFontSize, stepWinChars } = layout;
  const sep = config.tickerSeparator || '   ✦   ';
  const allParts = [
    ...(config.tickerManualMessages || []).map((m) => m.trim()).filter(Boolean),
    ...(snapshot.headlines || []).map((h) => h.title.trim()).filter(Boolean),
  ];
  const baseMarquee =
    allParts.length > 0 ? allParts.join(sep) + sep : `Señal en vivo · Noticias católicas${sep}`;

  // WPF Duration requires HH:MM:SS where seconds < 60
  const speedSec = Math.max(15, Math.min(240, Math.round(Number(config.tickerSpeedSec) || 65)));
  const durH = Math.floor(speedSec / 3600);
  const durM = Math.floor((speedSec % 3600) / 60);
  const durS = speedSec % 60;
  const wpfDuration = `${pad2(durH)}:${pad2(durM)}:${pad2(durS)}`;

  const textTop = Math.max(4, Math.round((barHeight - fontSize * 1.42) / 2));

  if (motionMode === 'rotate') {
    const initialHeadline = allParts[0] || 'Señal en vivo · Noticias católicas';
    return `<?xml version="1.0" encoding="utf-8"?>
<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
             Width="1920" Height="1080" Background="Transparent">
  <Grid Background="Transparent">
    <Border Height="${barHeight}" VerticalAlignment="Bottom"
            Background="${bgBar}" BorderBrush="${accent}" BorderThickness="0,3,0,0">
      <Grid>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="Auto" />
          <ColumnDefinition Width="*" />
          <ColumnDefinition Width="${showClock ? 'Auto' : '0'}" />
        </Grid.ColumnDefinitions>
        <Border Grid.Column="0" Background="${accent}" Padding="24,0">
          <TextBlock x:Name="Badge" Text="${escapeXml(badgeText)}"
                     FontFamily="Segoe UI" FontSize="${badgeFontSize}"
                     FontWeight="Bold" Foreground="#FFFFFFFF" VerticalAlignment="Center" />
        </Border>
        <Border Grid.Column="1" Padding="24,0" ClipToBounds="True">
          <TextBlock x:Name="Headline" Text="${escapeXml(initialHeadline)}"
                     FontFamily="Segoe UI" FontSize="${fontSize}" FontWeight="SemiBold"
                     Foreground="${textCol}" VerticalAlignment="Center"
                     TextTrimming="CharacterEllipsis" />
        </Border>
        <Border Grid.Column="2" Background="#4D000000" BorderBrush="#26FFFFFF" BorderThickness="1,0,0,0" Padding="22,0">
          <TextBlock x:Name="Clock" Text="${escapeXml(nowClock)}"
                     FontFamily="Consolas" FontSize="${Math.max(18, Math.round(fontSize * 0.9))}"
                     FontWeight="Bold" Foreground="${textCol}" VerticalAlignment="Center" />
        </Border>
      </Grid>
    </Border>
  </Grid>
</UserControl>
`;
  }

  if (motionMode === 'step') {
    const initialWindow = (baseMarquee + baseMarquee).slice(0, stepWinChars);
    return `<?xml version="1.0" encoding="utf-8"?>
<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
             Width="1920" Height="1080" Background="Transparent">
  <Grid Background="Transparent">
    <Border Height="${barHeight}" VerticalAlignment="Bottom"
            Background="${bgBar}" BorderBrush="${accent}" BorderThickness="0,3,0,0">
      <Grid>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="Auto" />
          <ColumnDefinition Width="*" />
          <ColumnDefinition Width="${showClock ? 'Auto' : '0'}" />
        </Grid.ColumnDefinitions>
        <Border Grid.Column="0" Background="${accent}" Padding="24,0">
          <TextBlock x:Name="Badge" Text="${escapeXml(badgeText)}"
                     FontFamily="Segoe UI" FontSize="${badgeFontSize}"
                     FontWeight="Bold" Foreground="#FFFFFFFF" VerticalAlignment="Center" />
        </Border>
        <Border Grid.Column="1" Padding="20,0" ClipToBounds="True">
          <TextBlock x:Name="Headline" Text="${escapeXml(initialWindow)}"
                     FontFamily="Consolas" FontSize="${stepFontSize}" FontWeight="Bold"
                     Foreground="${textCol}" VerticalAlignment="Center"
                     TextWrapping="NoWrap" />
        </Border>
        <Border Grid.Column="2" Background="#4D000000" BorderBrush="#26FFFFFF" BorderThickness="1,0,0,0" Padding="22,0">
          <TextBlock x:Name="Clock" Text="${escapeXml(nowClock)}"
                     FontFamily="Consolas" FontSize="${Math.max(18, Math.round(fontSize * 0.9))}"
                     FontWeight="Bold" Foreground="${textCol}" VerticalAlignment="Center" />
        </Border>
      </Grid>
    </Border>
  </Grid>
</UserControl>
`;
  }

  // motionMode === 'scroll' — native 60fps WPF marquee animation inside clipped Canvas
  // Repeat text enough times to avoid empty gaps on short manual messages while respecting speed.
  const scrollText = baseMarquee.length < 180 ? `${baseMarquee}${baseMarquee}` : baseMarquee;
  const estimatedWidth = Math.max(viewWidth + 500, Math.round(scrollText.length * fontSize * 0.68) + 220);

  return `<?xml version="1.0" encoding="utf-8"?>
<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
             Width="1920" Height="1080" Background="Transparent">
  <UserControl.Triggers>
    <EventTrigger RoutedEvent="Loaded">
      <BeginStoryboard>
        <Storyboard RepeatBehavior="Forever">
          <DoubleAnimation Storyboard.TargetName="Headline"
                           Storyboard.TargetProperty="(Canvas.Left)"
                           From="${viewWidth}"
                           To="-${estimatedWidth}"
                           Duration="${wpfDuration}" />
        </Storyboard>
      </BeginStoryboard>
    </EventTrigger>
  </UserControl.Triggers>
  <Grid Background="Transparent">
    <Border Height="${barHeight}" VerticalAlignment="Bottom"
            Background="${bgBar}" BorderBrush="${accent}" BorderThickness="0,3,0,0">
      <Grid>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="Auto" />
          <ColumnDefinition Width="*" />
          <ColumnDefinition Width="${showClock ? 'Auto' : '0'}" />
        </Grid.ColumnDefinitions>
        <Border Grid.Column="0" Background="${accent}" Padding="24,0" Panel.ZIndex="2">
          <TextBlock x:Name="Badge" Text="${escapeXml(badgeText)}"
                     FontFamily="Segoe UI" FontSize="${badgeFontSize}"
                     FontWeight="Bold" Foreground="#FFFFFFFF" VerticalAlignment="Center" />
        </Border>
        <Border Grid.Column="1" ClipToBounds="True" Panel.ZIndex="1">
          <Canvas ClipToBounds="True" Height="${barHeight}">
            <TextBlock x:Name="Headline" Text="${escapeXml(scrollText)}"
                       Canvas.Left="${viewWidth}" Canvas.Top="${textTop}"
                       FontFamily="Segoe UI" FontSize="${fontSize}" FontWeight="SemiBold"
                       Foreground="${textCol}" TextWrapping="NoWrap" />
          </Canvas>
        </Border>
        <Border Grid.Column="2" Background="#4D000000" BorderBrush="#26FFFFFF" BorderThickness="1,0,0,0" Padding="22,0" Panel.ZIndex="2">
          <TextBlock x:Name="Clock" Text="${escapeXml(nowClock)}"
                     FontFamily="Consolas" FontSize="${Math.max(18, Math.round(fontSize * 0.9))}"
                     FontWeight="Bold" Foreground="${textCol}" VerticalAlignment="Center" />
        </Border>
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
 * canvas. Zero browser/Chromium dependency inside vMix when used with Image Input
 * / SetImage!
 */
export function renderOverlayPngDataUrl(
  mode: 'ticker' | 'now' | 'next' | 'all',
  config: TickerGraphicsConfig,
  snapshot: GraphicsLiveSnapshot,
  activeHeadlineOverride?: string
): string {
  const W = 1920;
  const H = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, W, H);
  const accent = config.tickerAccentColor || '#D97706';
  const textCol = config.tickerTextColor || '#F8FAFC';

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
    ctx.fillStyle = hexToRgba(config.tickerBgColor, 0.92);
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(255,255,255,0.18)';
    ctx.stroke();

    // Left accent bar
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
    ctx.fillStyle = hexToRgba(config.tickerBgColor, 0.92);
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

  const drawTickerBar = () => {
    const fs = Math.max(18, Math.min(34, Number(config.tickerFontSizePx) || 24));
    const barH = Math.max(54, Math.round(fs * 2.45));
    const y = H - barH;

    ctx.fillStyle = hexToRgba(config.tickerBgColor, 0.98);
    ctx.fillRect(0, y, W, barH);
    ctx.fillStyle = accent;
    ctx.fillRect(0, y, W, 3);

    const badge = (config.tickerLabel || 'NOTICIAS CATÓLICAS').toUpperCase();
    ctx.font = `800 ${Math.max(14, Math.round(fs * 0.68))}px "Segoe UI", Arial, sans-serif`;
    const badgeW = Math.ceil(ctx.measureText(badge).width) + 48;
    ctx.fillStyle = accent;
    ctx.fillRect(0, y, badgeW, barH);
    ctx.fillStyle = '#FFFFFF';
    ctx.textBaseline = 'middle';
    ctx.fillText(badge, 24, y + barH / 2 + 1);

    const showClock = config.showClockInTicker !== false;
    let clockW = 0;
    if (showClock) {
      const d = new Date();
      const clockText = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
      ctx.font = `700 ${Math.max(18, Math.round(fs * 0.9))}px Consolas, monospace`;
      clockW = Math.ceil(ctx.measureText(clockText).width) + 44;
      ctx.fillStyle = 'rgba(0,0,0,0.34)';
      ctx.fillRect(W - clockW, y + 3, clockW, barH - 3);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(W - clockW, y + 3, 1, barH - 3);
      ctx.fillStyle = textCol;
      ctx.fillText(clockText, W - clockW + 22, y + barH / 2 + 1);
    }

    const headline =
      activeHeadlineOverride ||
      snapshot.headlines[0]?.title ||
      config.tickerManualMessages[0] ||
      'Señal en vivo · CanalFlow vMix';
    ctx.fillStyle = textCol;
    ctx.font = `600 ${fs}px "Segoe UI", Arial, sans-serif`;
    ctx.fillText(headline, badgeW + 26, y + barH / 2 + 1, W - badgeW - clockW - 52);
  };

  if (mode === 'now') {
    drawNowCard(96);
  } else if (mode === 'next') {
    drawNextCard(96, false);
  } else if (mode === 'ticker') {
    drawTickerBar();
  } else {
    if (snapshot.nowVisible && snapshot.nowTitle) drawNowCard(96);
    if (snapshot.nextVisible && snapshot.nextTitle) drawNextCard(96, true);
    if (snapshot.tickerVisible) drawTickerBar();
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
