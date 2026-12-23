/**
 * Generadores de plantillas XAML nativas para vMix (1920x1080, fondo transparente).
 * Compatibles con vMix AddInput -> Title / XAML sin dependencias externas.
 * Campos expuestos en la API de vMix:
 *  - Etiqueta.Text  (texto fijo editable: "ESTÁS VIENDO" / "A CONTINUACIÓN")
 *  - Titulo.Text    (nombre del programa actual o siguiente)
 *  - Subtitulo.Text (subtítulo del programa o hora de inicio)
 */

export type VmixTitleTemplateKind = 'nowPlaying' | 'upNext';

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
