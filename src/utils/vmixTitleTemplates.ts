/**
 * Generadores de plantillas XAML nativas para vMix (1920x1080, fondo transparente).
 * Compatibles con vMix AddInput -> Title / XAML sin dependencias externas.
 * Campos expuestos en la API de vMix:
 *  - Etiqueta.Text  (texto fijo editable: "ESTÁS VIENDO" / "A CONTINUACIÓN")
 *  - Titulo.Text    (nombre del programa actual o siguiente)
 *  - Subtitulo.Text (subtítulo del programa o hora de inicio)
 */

import { MediaItem, ScheduleBlock } from '../types/broadcast';

export type VmixTitleTemplateKind = 'nowPlaying' | 'upNext';

const MEDIA_EXT_RE = /\.(mp4|mov|mkv|avi|ts|m4v|webm|wmv|flv|mpg|mpeg|mp3|wav|aac|ogg|flac)$/i;
const MUSIC_HINT_RE =
  /(?:^|\s)(musica|musical|music|cancion|canciones|canto|cantos|alabanza|alabanzas|adoracion|coro|coros|himno|himnos|instrumental|pista|audio)(?:\s|$)/i;
const NON_MUSIC_BUMPER_RE =
  /(?:^|\s)(cortinilla|ident|identificador|promo|promocional|comercial|spot|publicidad|anuncio|cierre|intro|outro)(?:\s|$)/i;

function normalizeForKeywordMatch(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[_\-/.\\:,;()[\]{}]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function cleanDisplayTitle(raw: string): string {
  return String(raw || '')
    .replace(MEDIA_EXT_RE, '')
    .replace(/[_]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

const INTERNAL_SUBTITLE_RE =
  /^(playlist\s*:|rotaci[oó]n\s*[·:-]|relleno\s*[·:-]|emisi[oó]n\s+directa|agregado\s+desde|programa\s+(programado|agregado)|emisi[oó]n\s+en\s+horario\s+fijo|tramo\s+\d|id\s+de\s+estaci[oó]n|publicidad\s*[·:-]|interrumpe\s*:|carpeta\s*:?)/i;

/**
 * Returns a clean, viewer-facing subtitle for on-air banners.
 * Strips internal scheduling metadata such as folder names, "Playlist: ...",
 * "Rotación · ...", "Emisión Directa · ...", or category labels.
 * Keeps real episode tags (e.g. "T1·E04 — Título") and custom descriptions.
 */
export function cleanBroadcastSubtitle(
  block: Pick<ScheduleBlock, 'subtitle' | 'sourceType' | 'mediaId' | 'title'> | null | undefined,
  mediaItems: MediaItem[] = []
): string {
  if (!block) return '';
  const raw = String(block.subtitle || '').trim();
  if (!raw) return '';

  // Keep real series episode labels (e.g. "T1·E04 — Capítulo")
  if (block.sourceType === 'series_episode' || /^T\d+\s*[·.\-]\s*E\d+/i.test(raw)) {
    return cleanDisplayTitle(raw);
  }

  // Hide internal scheduling / folder / playlist boilerplate
  if (INTERNAL_SUBTITLE_RE.test(raw)) return '';

  // Hide subtitle if it merely repeats the media folder / category label
  const linked = block.mediaId ? mediaItems.find((m) => m.id === block.mediaId) : undefined;
  const catLabel = (linked?.categoryLabel || '').trim().toLowerCase();
  if (catLabel && raw.toLowerCase() === catLabel) return '';

  // Also hide if subtitle equals any existing folder/category label in the library
  const lowerRaw = raw.toLowerCase();
  const isKnownFolder = mediaItems.some(
    (m) => m.categoryLabel && m.categoryLabel.trim().toLowerCase() === lowerRaw
  );
  if (isKnownFolder) return '';

  // Hide redundant duplicate of the title
  const cleanedTitle = cleanDisplayTitle(block.title || '').toLowerCase();
  if (cleanedTitle && cleanDisplayTitle(raw).toLowerCase() === cleanedTitle) return '';

  return cleanDisplayTitle(raw);
}

export function isMusicBlock(
  block: Pick<ScheduleBlock, 'sourceType' | 'category' | 'title' | 'subtitle' | 'filePath' | 'mediaId'> | null | undefined,
  mediaItems: MediaItem[] = []
): boolean {
  if (!block || block.sourceType === 'live' || block.category === 'ad') return false;
  const linked = block.mediaId ? mediaItems.find((m) => m.id === block.mediaId) : undefined;
  const catLabel = normalizeForKeywordMatch(linked?.categoryLabel || '');
  if (catLabel && MUSIC_HINT_RE.test(catLabel)) return true;

  const textBlob = normalizeForKeywordMatch(
    `${block.title || ''} ${block.subtitle || ''} ${block.filePath || ''} ${linked?.title || ''} ${linked?.filePath || ''}`
  );
  if (MUSIC_HINT_RE.test(textBlob)) return true;

  // Treat filler blocks as music unless explicitly named as a short station ID / promo
  if (
    block.sourceType === 'filler' &&
    !NON_MUSIC_BUMPER_RE.test(normalizeForKeywordMatch(`${block.title || ''} ${catLabel}`))
  ) {
    return true;
  }

  return false;
}

export function buildNowPlayingXaml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
             Width="1920"
             Height="1080">
  <Canvas Width="1920" Height="1080" Background="Transparent">
    <Border Canvas.Left="76"
            Canvas.Bottom="88"
            CornerRadius="12"
            Background="#E80D1117"
            BorderBrush="#38FFFFFF"
            BorderThickness="1"
            Padding="0">
      <Border.Effect>
        <DropShadowEffect Color="#000000" BlurRadius="22" ShadowDepth="6" Opacity="0.55" Direction="270" />
      </Border.Effect>
      <Grid>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="10" />
          <ColumnDefinition Width="Auto" />
        </Grid.ColumnDefinitions>

        <Border Grid.Column="0"
                CornerRadius="12,0,0,12">
          <Border.Background>
            <LinearGradientBrush StartPoint="0,0" EndPoint="0,1">
              <GradientStop Color="#FBBF24" Offset="0" />
              <GradientStop Color="#D97706" Offset="1" />
            </LinearGradientBrush>
          </Border.Background>
        </Border>

        <StackPanel Grid.Column="1"
                    Margin="26,18,34,20"
                    Orientation="Vertical"
                    VerticalAlignment="Center">
          <StackPanel Orientation="Horizontal" VerticalAlignment="Center" Margin="0,0,0,6">
            <Ellipse Width="10" Height="10" Fill="#EF4444" Margin="0,0,10,0" VerticalAlignment="Center" />
            <TextBlock x:Name="Etiqueta"
                       Text="ESTÁS VIENDO"
                       FontFamily="Segoe UI"
                       FontSize="19"
                       FontWeight="Bold"
                       Foreground="#FBBF24"
                       VerticalAlignment="Center" />
          </StackPanel>

          <TextBlock x:Name="Titulo"
                     Text="Programa Actual"
                     FontFamily="Segoe UI"
                     FontSize="38"
                     FontWeight="Bold"
                     Foreground="#FFFFFF"
                     MaxWidth="1020"
                     TextTrimming="CharacterEllipsis" />

          <TextBlock x:Name="Subtitulo"
                     Text="En emisión"
                     FontFamily="Segoe UI"
                     FontSize="22"
                     FontWeight="Normal"
                     Foreground="#CBD5E1"
                     Margin="0,3,0,0"
                     MaxWidth="1020"
                     TextTrimming="CharacterEllipsis" />
        </StackPanel>
      </Grid>
    </Border>
  </Canvas>
</UserControl>
`;
}

export function buildUpNextXaml(): string {
  return `<?xml version="1.0" encoding="utf-8"?>
<UserControl xmlns="http://schemas.microsoft.com/winfx/2006/xaml/presentation"
             xmlns:x="http://schemas.microsoft.com/winfx/2006/xaml"
             Width="1920"
             Height="1080">
  <Canvas Width="1920" Height="1080" Background="Transparent">
    <Border Canvas.Left="76"
            Canvas.Bottom="88"
            CornerRadius="12"
            Background="#E80D1117"
            BorderBrush="#38FFFFFF"
            BorderThickness="1"
            Padding="0">
      <Border.Effect>
        <DropShadowEffect Color="#000000" BlurRadius="22" ShadowDepth="6" Opacity="0.55" Direction="270" />
      </Border.Effect>
      <Grid>
        <Grid.ColumnDefinitions>
          <ColumnDefinition Width="10" />
          <ColumnDefinition Width="Auto" />
        </Grid.ColumnDefinitions>

        <Border Grid.Column="0"
                CornerRadius="12,0,0,12">
          <Border.Background>
            <LinearGradientBrush StartPoint="0,0" EndPoint="0,1">
              <GradientStop Color="#38BDF8" Offset="0" />
              <GradientStop Color="#0284C7" Offset="1" />
            </LinearGradientBrush>
          </Border.Background>
        </Border>

        <StackPanel Grid.Column="1"
                    Margin="26,18,34,20"
                    Orientation="Vertical"
                    VerticalAlignment="Center">
          <StackPanel Orientation="Horizontal" VerticalAlignment="Center" Margin="0,0,0,6">
            <Border Width="10" Height="10" CornerRadius="2" Background="#38BDF8" Margin="0,0,10,0" VerticalAlignment="Center" />
            <TextBlock x:Name="Etiqueta"
                       Text="A CONTINUACIÓN"
                       FontFamily="Segoe UI"
                       FontSize="19"
                       FontWeight="Bold"
                       Foreground="#38BDF8"
                       VerticalAlignment="Center" />
          </StackPanel>

          <TextBlock x:Name="Titulo"
                     Text="Siguiente Programa"
                     FontFamily="Segoe UI"
                     FontSize="38"
                     FontWeight="Bold"
                     Foreground="#FFFFFF"
                     MaxWidth="1020"
                     TextTrimming="CharacterEllipsis" />

          <TextBlock x:Name="Subtitulo"
                     Text="16:00"
                     FontFamily="Segoe UI"
                     FontSize="24"
                     FontWeight="SemiBold"
                     Foreground="#FCD34D"
                     Margin="0,3,0,0"
                     MaxWidth="1020"
                     TextTrimming="CharacterEllipsis" />
        </StackPanel>
      </Grid>
    </Border>
  </Canvas>
</UserControl>
`;
}

export function getVmixTitleXamlMeta(kind: VmixTitleTemplateKind): {
  fileName: string;
  content: string;
  titleField: string;
  subtitleField: string;
} {
  if (kind === 'nowPlaying') {
    return {
      fileName: 'Estas_Viendo_CanalFlow.xaml',
      content: buildNowPlayingXaml(),
      titleField: 'Titulo.Text',
      subtitleField: 'Subtitulo.Text',
    };
  }
  return {
    fileName: 'A_Continuacion_CanalFlow.xaml',
    content: buildUpNextXaml(),
    titleField: 'Titulo.Text',
    subtitleField: 'Subtitulo.Text',
  };
}

export function downloadVmixTitleXaml(kind: VmixTitleTemplateKind): {
  fileName: string;
  titleField: string;
  subtitleField: string;
} {
  const meta = getVmixTitleXamlMeta(kind);
  const blob = new Blob([meta.content], { type: 'application/xaml+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = meta.fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
  return {
    fileName: meta.fileName,
    titleField: meta.titleField,
    subtitleField: meta.subtitleField,
  };
}
