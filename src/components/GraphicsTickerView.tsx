import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  Globe,
  Image as ImageIcon,
  Plus,
  RefreshCw,
  Rss,
  Trash2,
  Tv,
} from 'lucide-react';
import {
  GraphicsLiveSnapshot,
  RssFeedSource,
  TickerGraphicsConfig,
  VmixConfig,
} from '../types/broadcast';
import {
  buildDataSourceUrl,
  buildOverlayUrl,
  CATHOLIC_RSS_PRESETS,
  RssFetchResult,
} from '../utils/graphicsConfig';
import { VmixStatusResponse } from '../utils/vmixApi';
import {
  buildNativeXamlTitle,
  downloadDataUrl,
  downloadTextFile,
  getPngFilename,
  getXamlFilename,
  renderOverlayPngDataUrl,
} from '../utils/vmixNativeAssets';
import { generateId, pad2 } from '../utils/timecode';

interface GraphicsTickerViewProps {
  config: TickerGraphicsConfig;
  liveSnapshot: GraphicsLiveSnapshot;
  vmixConfig: VmixConfig;
  vmixStatus: VmixStatusResponse;
  overlayFeedback: { ok: boolean; message: string; at: string } | null;
  rssStatuses: RssFetchResult[];
  rssLoading: boolean;
  nowNextAppearanceSec?: number | null;
  onSaveConfig: (next: TickerGraphicsConfig) => void;
  onRefreshRss: () => Promise<void>;
  onRefreshVmixInputs: () => Promise<VmixStatusResponse>;
  onCreateBrowserInput: (mode: 'ticker' | 'now' | 'next' | 'all') => Promise<void>;
  onCreateNativeXamlInput: (mode: 'ticker' | 'now' | 'next') => Promise<void>;
  onCreatePngOverlayInput: (mode: 'ticker' | 'now' | 'next' | 'all') => Promise<void>;
  onReloadBrowserInput: (mode: 'ticker' | 'now' | 'next' | 'all') => Promise<void>;
  onToggleTickerLive: (visible?: boolean) => Promise<void>;
  onToggleNowPlayingLive: (visible?: boolean) => Promise<void>;
  onToggleUpNextLive: (visible?: boolean) => Promise<void>;
}

const OVERLAY_CHANNELS = [1, 2, 3, 4, 5, 6, 7, 8];

export const GraphicsTickerView: React.FC<GraphicsTickerViewProps> = ({
  config,
  liveSnapshot,
  vmixConfig,
  vmixStatus,
  overlayFeedback,
  rssStatuses,
  rssLoading,
  nowNextAppearanceSec = null,
  onSaveConfig,
  onRefreshRss,
  onRefreshVmixInputs,
  onCreateBrowserInput,
  onCreateNativeXamlInput,
  onCreatePngOverlayInput,
  onReloadBrowserInput,
  onToggleTickerLive,
  onToggleNowPlayingLive,
  onToggleUpNextLive,
}) => {
  const [newFeedName, setNewFeedName] = useState('');
  const [newFeedUrl, setNewFeedUrl] = useState('');
  const [feedError, setFeedError] = useState<string | null>(null);
  const [newMessage, setNewMessage] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [creatingMode, setCreatingMode] = useState<string | null>(null);
  const [activeRouteTab, setActiveRouteTab] = useState<'xaml' | 'png' | 'browser' | 'datasource'>('xaml');
  const [previewClock] = useState(() => {
    const d = new Date();
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  });

  const update = (patch: Partial<TickerGraphicsConfig>) => {
    onSaveConfig({ ...config, ...patch });
  };

  const handleCopyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      // Fallback ignored
    }
  };

  const handleCopyUrl = async (key: string, mode: 'ticker' | 'now' | 'next' | 'all') => {
    await handleCopyText(key, buildOverlayUrl(mode, vmixConfig, config.overlayKeyMode));
  };

  const getFieldsForInput = (inputNumber: number) =>
    vmixStatus.inputs.find((inp) => inp.number === inputNumber)?.textFields || [];

  const handleDownloadXaml = (mode: 'ticker' | 'now' | 'next') => {
    const xml = buildNativeXamlTitle(mode, config, liveSnapshot);
    downloadTextFile(getXamlFilename(mode), xml, 'application/xml;charset=utf-8');
  };

  const handleDownloadPng = (mode: 'ticker' | 'now' | 'next' | 'all') => {
    const dataUrl = renderOverlayPngDataUrl(mode, config, liveSnapshot);
    if (dataUrl) downloadDataUrl(getPngFilename(mode), dataUrl);
  };

  const handleAddCustomFeed = (e: React.FormEvent) => {
    e.preventDefault();
    setFeedError(null);
    const cleanUrl = newFeedUrl.trim();
    if (!cleanUrl) {
      setFeedError('Pega la URL del feed RSS.');
      return;
    }
    try {
      const parsed = new URL(cleanUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        setFeedError('La URL debe empezar con https:// o http://');
        return;
      }
    } catch {
      setFeedError('La URL no parece válida.');
      return;
    }
    if (config.rssFeeds.some((f) => f.url.toLowerCase() === cleanUrl.toLowerCase())) {
      setFeedError('Ese enlace RSS ya está agregado.');
      return;
    }
    const feed: RssFeedSource = {
      id: generateId('rss'),
      name: newFeedName.trim() || new URL(cleanUrl).hostname.replace(/^www\./, ''),
      url: cleanUrl,
      enabled: true,
    };
    update({ rssFeeds: [...config.rssFeeds, feed] });
    setNewFeedName('');
    setNewFeedUrl('');
  };

  const handleTogglePreset = (preset: { name: string; url: string }) => {
    const existing = config.rssFeeds.find(
      (f) => f.url.toLowerCase() === preset.url.toLowerCase()
    );
    if (existing) {
      update({
        rssFeeds: config.rssFeeds.map((f) =>
          f.id === existing.id ? { ...f, enabled: !f.enabled } : f
        ),
      });
    } else {
      update({
        rssFeeds: [
          ...config.rssFeeds,
          { id: generateId('rss'), name: preset.name, url: preset.url, enabled: true },
        ],
      });
    }
  };

  const handleAddManualMessage = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newMessage.trim();
    if (!cleaned) return;
    update({
      tickerManualMessages: [...config.tickerManualMessages, cleaned].slice(0, 20),
    });
    setNewMessage('');
  };

  const statusByFeedId = useMemo(() => {
    const map = new Map<string, RssFetchResult>();
    rssStatuses.forEach((s) => map.set(s.feedId, s));
    return map;
  }, [rssStatuses]);

  const previewHeadlinesText = useMemo(() => {
    const manual = config.tickerManualMessages.filter((m) => m.trim());
    const rss = liveSnapshot.headlines.map((h) => h.title);
    const items = [...manual, ...rss];
    if (items.length === 0) {
      return 'Vatican News · Actualiza las noticias RSS para ver los titulares aquí en tiempo real';
    }
    return items.join(config.tickerSeparator || '   ✦   ');
  }, [config.tickerManualMessages, config.tickerSeparator, liveSnapshot.headlines]);

  const isReservedChannel = (ch: number) => ch === 1 || ch === 2;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="pb-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">
            Cortinillas, Ticker RSS y Rótulos
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Administra el ticker inferior de noticias católicas y los rótulos automáticos de{' '}
            <strong className="text-slate-200">Estás viendo</strong> y{' '}
            <strong className="text-slate-200">A continuación</strong>. Overlays 1 y 2 reservados para tu Logo y Títulos en vivo; usa del 3 al 8.
          </p>
        </div>

        <button
          type="button"
          disabled={rssLoading}
          onClick={() => void onRefreshRss()}
          className="px-3.5 py-2 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${rssLoading ? 'animate-spin' : ''}`} />
          {rssLoading ? 'Actualizando RSS...' : 'Actualizar Noticias Ahora'}
        </button>
      </div>

      {/* Live 16:9 Broadcast Preview Monitor + Quick On-Air Toggles */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Tv className="w-4 h-4 text-amber-400" />
            <h2 className="font-display text-sm font-semibold text-white">
              Vista Previa en Vivo (16:9) y Disparadores vMix
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void onToggleTickerLive()}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                liveSnapshot.tickerVisible
                  ? 'bg-amber-950/60 border-amber-500/70 text-amber-200'
                  : 'bg-[#0B0F17] border-slate-700 text-slate-300 hover:text-white'
              }`}
            >
              {liveSnapshot.tickerVisible ? (
                <Eye className="w-3.5 h-3.5" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" />
              )}
              Ticker (C{config.tickerOverlayChannel}):{' '}
              {liveSnapshot.tickerVisible ? 'Al Aire' : 'Oculto'}
              {vmixStatus.connected && vmixConfig.connectionMode !== 'simulator' && (
                <span
                  className={`ml-1 text-[10px] font-mono ${
                    vmixStatus.overlays?.[config.tickerOverlayChannel]
                      ? 'text-emerald-300'
                      : 'text-slate-400'
                  }`}
                >
                  [{vmixStatus.overlays?.[config.tickerOverlayChannel]
                    ? `vMix #${vmixStatus.overlays[config.tickerOverlayChannel]}`
                    : 'vMix OFF'}]
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => void onToggleNowPlayingLive()}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                liveSnapshot.nowVisible
                  ? 'bg-amber-950/60 border-amber-500/70 text-amber-200'
                  : 'bg-[#0B0F17] border-slate-700 text-slate-300 hover:text-white'
              }`}
            >
              {liveSnapshot.nowVisible ? (
                <Eye className="w-3.5 h-3.5" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" />
              )}
              Estás viendo (C{config.nowPlayingOverlayChannel}):{' '}
              {liveSnapshot.nowVisible ? 'Al Aire' : 'Oculto'}
              {vmixStatus.connected && vmixConfig.connectionMode !== 'simulator' && (
                <span
                  className={`ml-1 text-[10px] font-mono ${
                    vmixStatus.overlays?.[config.nowPlayingOverlayChannel]
                      ? 'text-emerald-300'
                      : 'text-slate-400'
                  }`}
                >
                  [{vmixStatus.overlays?.[config.nowPlayingOverlayChannel]
                    ? `vMix #${vmixStatus.overlays[config.nowPlayingOverlayChannel]}`
                    : 'vMix OFF'}]
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => void onToggleUpNextLive()}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                liveSnapshot.nextVisible
                  ? 'bg-emerald-950/60 border-emerald-500/70 text-emerald-200'
                  : 'bg-[#0B0F17] border-slate-700 text-slate-300 hover:text-white'
              }`}
            >
              {liveSnapshot.nextVisible ? (
                <Eye className="w-3.5 h-3.5" />
              ) : (
                <EyeOff className="w-3.5 h-3.5" />
              )}
              A continuación (C{config.upNextOverlayChannel}):{' '}
              {liveSnapshot.nextVisible ? 'Al Aire' : 'Oculto'}
              {vmixStatus.connected && vmixConfig.connectionMode !== 'simulator' && (
                <span
                  className={`ml-1 text-[10px] font-mono ${
                    vmixStatus.overlays?.[config.upNextOverlayChannel]
                      ? 'text-emerald-300'
                      : 'text-slate-400'
                  }`}
                >
                  [{vmixStatus.overlays?.[config.upNextOverlayChannel]
                    ? `vMix #${vmixStatus.overlays[config.upNextOverlayChannel]}`
                    : 'vMix OFF'}]
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Live vMix connection + command feedback bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg bg-[#0B0F17] border border-slate-800 text-[11px]">
          <div className="flex items-center gap-2 text-slate-300">
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                vmixConfig.connectionMode === 'simulator'
                  ? 'bg-amber-400'
                  : vmixStatus.connected
                    ? 'bg-emerald-400'
                    : 'bg-red-400'
              }`}
            />
            {vmixConfig.connectionMode === 'simulator' ? (
              <span className="text-amber-300">
                Modo Simulador activo: los botones solo cambian la vista previa. Para activar Overlays en vMix real, cambia a <strong>Puente local</strong> o <strong>Directo</strong> en <strong>Configurar vMix</strong>.
              </span>
            ) : vmixStatus.connected ? (
              <span className="text-emerald-300">
                Conectado a {vmixStatus.version || 'vMix'} · {vmixStatus.inputs.length} inputs detectados
              </span>
            ) : (
              <span className="text-red-300">
                Sin conexión con vMix ({vmixStatus.error || 'revisa host/puerto o puente local'}).
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => void onRefreshVmixInputs()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-700 bg-[#111827] hover:bg-slate-800 text-slate-200 whitespace-nowrap"
          >
            <RefreshCw className="w-3 h-3" />
            Leer inputs vMix
          </button>
        </div>

        {overlayFeedback && (
          <div
            className={`px-3 py-2 rounded-lg border text-xs flex items-center gap-2 ${
              overlayFeedback.ok
                ? 'bg-emerald-950/30 border-emerald-700/60 text-emerald-200'
                : 'bg-red-950/40 border-red-700/70 text-red-200'
            }`}
          >
            {overlayFeedback.ok ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-red-400" />
            )}
            <span className="flex-1">{overlayFeedback.message}</span>
            <span className="font-mono text-[10px] opacity-70">{overlayFeedback.at}</span>
          </div>
        )}

        {/* 16:9 Stage */}
        <div className="relative w-full aspect-video max-h-[340px] rounded-lg overflow-hidden border border-slate-700/80 bg-gradient-to-br from-slate-900 via-[#0E1628] to-slate-950">
          {/* Simulated Logo Bug on Overlay 1 */}
          <div className="absolute top-4 right-5 px-2.5 py-1 rounded bg-white/10 border border-white/15 text-[10px] font-semibold uppercase tracking-widest text-slate-200/80">
            Overlay 1 · Logo
          </div>

          <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            <div className="text-center px-6">
              <div className="text-[11px] uppercase tracking-[0.2em] text-slate-400">
                Señal de Programa ({vmixConfig.connectionMode === 'simulator' ? 'Simulador' : 'vMix'})
              </div>
              <div className="font-display text-lg sm:text-2xl font-semibold text-white/90 mt-1">
                {liveSnapshot.nowTitle || 'Laudes'}
              </div>
            </div>
          </div>

          {/* Estás viendo preview */}
          <div
            className={`absolute left-4 bottom-14 flex items-stretch rounded overflow-hidden border border-white/15 transition-opacity duration-300 ${
              liveSnapshot.nowVisible ? 'opacity-100' : 'opacity-25'
            }`}
            style={{ backgroundColor: `${config.tickerBgColor}EA` }}
          >
            <div className="w-1.5" style={{ backgroundColor: config.tickerAccentColor }} />
            <div className="px-3.5 py-2 max-w-[300px]">
              <div
                className="text-[9px] font-extrabold uppercase tracking-[0.18em]"
                style={{ color: config.tickerAccentColor }}
              >
                {config.nowPlayingLabel}
              </div>
              <div
                className="text-sm font-bold leading-tight truncate"
                style={{ color: config.tickerTextColor }}
              >
                {liveSnapshot.nowTitle || 'Sin programa'}
              </div>
            </div>
          </div>

          {/* A continuación preview */}
          <div
            className={`absolute right-4 bottom-14 flex items-stretch rounded overflow-hidden border border-white/15 transition-opacity duration-300 ${
              liveSnapshot.nextVisible ? 'opacity-100' : 'opacity-25'
            }`}
            style={{ backgroundColor: `${config.tickerBgColor}EA` }}
          >
            <div className="w-1.5 bg-emerald-500" />
            <div className="px-3.5 py-2 max-w-[260px]">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[9px] font-extrabold uppercase tracking-[0.18em] text-emerald-400">
                  {config.upNextLabel}
                </span>
                {liveSnapshot.nextStartTime && (
                  <span className="font-mono text-[9px] text-slate-200 bg-white/10 px-1.5 rounded">
                    {liveSnapshot.nextStartTime.slice(0, 5)}
                  </span>
                )}
              </div>
              <div
                className="text-sm font-bold leading-tight truncate"
                style={{ color: config.tickerTextColor }}
              >
                {liveSnapshot.nextTitle || 'Siguiente programa'}
              </div>
            </div>
          </div>

          {/* Bottom Ticker preview */}
          <div
            className={`absolute bottom-0 inset-x-0 h-10 flex items-stretch border-t-2 transition-opacity duration-300 ${
              liveSnapshot.tickerVisible ? 'opacity-100' : 'opacity-25'
            }`}
            style={{
              backgroundColor: config.tickerBgColor,
              borderColor: config.tickerAccentColor,
            }}
          >
            <div
              className="px-3 flex items-center text-[10px] font-extrabold uppercase tracking-[0.14em] text-white whitespace-nowrap shrink-0"
              style={{ backgroundColor: config.tickerAccentColor }}
            >
              {config.tickerLabel || 'NOTICIAS CATÓLICAS'}
            </div>
            <div className="flex-1 min-w-0 overflow-hidden flex items-center">
              <div
                className="cf-ticker-track whitespace-nowrap text-xs font-semibold"
                style={{
                  color: config.tickerTextColor,
                  animationDuration: `${Math.max(20, Math.min(240, config.tickerSpeedSec || 65))}s`,
                }}
              >
                <span className="pr-10">
                  {previewHeadlinesText}
                  {config.tickerSeparator || '   ✦   '}
                </span>
                <span className="pr-10" aria-hidden="true">
                  {previewHeadlinesText}
                  {config.tickerSeparator || '   ✦   '}
                </span>
              </div>
            </div>
            {config.showClockInTicker && (
              <div
                className="px-3 flex items-center font-mono text-xs font-bold border-l border-white/15 shrink-0"
                style={{ color: config.tickerTextColor, backgroundColor: 'rgba(0,0,0,0.3)' }}
              >
                {previewClock}
              </div>
            )}
          </div>
        </div>

        {/* Multi-Route vMix Integration Switcher */}
        <div className="space-y-3 pt-2 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {[
                {
                  id: 'xaml' as const,
                  label: '1. Título XAML nativo (Recomendada)',
                  icon: FileCode2,
                },
                {
                  id: 'png' as const,
                  label: '2. Imagen PNG Transparente',
                  icon: ImageIcon,
                },
                {
                  id: 'browser' as const,
                  label: '3. Browser Input (HTML5)',
                  icon: Globe,
                },
                {
                  id: 'datasource' as const,
                  label: '4. Data Sources (JSON/XML)',
                  icon: Database,
                },
              ].map((tab) => {
                const Icon = tab.icon;
                const active = activeRouteTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveRouteTab(tab.id)}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-medium border flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-amber-600 border-amber-500 text-white'
                        : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700 hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {activeRouteTab === 'xaml' && (
            <div className="space-y-3 bg-[#0B0F17] border border-emerald-800/50 rounded-xl p-4">
              <div className="text-[11px] text-emerald-200/95 leading-relaxed">
                <strong>Ruta nativa 100% transparente (sin Browser Input, sin fondo negro):</strong> usa el mismo formato{' '}
                <code className="font-mono text-emerald-300">.xaml</code> que tu logo en vMix. Los textos y noticias RSS
                se actualizan en vivo mediante <code className="font-mono">SetText</code>.
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {[
                  {
                    mode: 'ticker' as const,
                    title: 'Ticker RSS (.xaml)',
                    channel: config.tickerOverlayChannel,
                    fields: 'Badge.Text · Headline.Text · Clock.Text',
                  },
                  {
                    mode: 'now' as const,
                    title: 'Estás viendo (.xaml)',
                    channel: config.nowPlayingOverlayChannel,
                    fields: 'Label.Text · Program.Text · Subtitle.Text',
                  },
                  {
                    mode: 'next' as const,
                    title: 'A continuación (.xaml)',
                    channel: config.upNextOverlayChannel,
                    fields: 'Label.Text · Program.Text · Time.Text',
                  },
                ].map((item) => {
                  const busy = creatingMode === `xaml_${item.mode}`;
                  return (
                    <div
                      key={item.mode}
                      className="bg-[#111827] border border-slate-800 rounded-lg p-3 space-y-2.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-white">{item.title}</span>
                        <span className="font-mono text-amber-400">C{item.channel}</span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-400">{item.fields}</div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setCreatingMode(`xaml_${item.mode}`);
                            void onCreateNativeXamlInput(item.mode).finally(() => setCreatingMode(null));
                          }}
                          className="flex-1 px-2.5 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-[11px] font-semibold whitespace-nowrap"
                        >
                          {busy ? 'Creando...' : 'Crear en vMix'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadXaml(item.mode)}
                          title="Descargar archivo .xaml para cargarlo manualmente en vMix"
                          className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Download className="w-3 h-3" />
                          .xaml
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-400">
                Si pulsas <strong>Crear en vMix</strong>, necesitas tu <strong>vmix-bridge.mjs</strong> actualizado en{' '}
                <strong>Configurar vMix</strong>. O descarga el <strong>.xaml</strong> y en vMix pulsa{' '}
                <strong>Add Input → Title / XAML → Browse</strong>, luego elige su número de Input abajo.
              </p>
            </div>
          )}

          {activeRouteTab === 'png' && (
            <div className="space-y-3 bg-[#0B0F17] border border-sky-800/50 rounded-xl p-4">
              <div className="text-[11px] text-sky-200/95 leading-relaxed">
                <strong>Transparencia pixel-perfect garantizada (1920×1080 RGBA):</strong> genera una imagen PNG real sin
                fondo negro. Compatible con cualquier versión de vMix (incluso sin títulos XAML ni Browser Input). Con
                puente local activo, cada cambio actualiza la imagen en vivo con{' '}
                <code className="font-mono">SetImage</code>.
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                {[
                  { mode: 'ticker' as const, title: 'Ticker RSS (.png)', ch: config.tickerOverlayChannel },
                  { mode: 'now' as const, title: 'Estás viendo (.png)', ch: config.nowPlayingOverlayChannel },
                  { mode: 'next' as const, title: 'A continuación (.png)', ch: config.upNextOverlayChannel },
                  { mode: 'all' as const, title: 'Todo en 1 (.png)', ch: config.tickerOverlayChannel },
                ].map((item) => {
                  const busy = creatingMode === `png_${item.mode}`;
                  return (
                    <div
                      key={item.mode}
                      className="bg-[#111827] border border-slate-800 rounded-lg p-3 space-y-2.5"
                    >
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-white">{item.title}</span>
                        <span className="font-mono text-amber-400">C{item.ch}</span>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            setCreatingMode(`png_${item.mode}`);
                            void onCreatePngOverlayInput(item.mode).finally(() => setCreatingMode(null));
                          }}
                          className="flex-1 px-2.5 py-1.5 rounded bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-[11px] font-semibold whitespace-nowrap"
                        >
                          {busy ? 'Creando...' : 'Crear en vMix'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadPng(item.mode)}
                          title="Descargar imagen PNG transparente 1920x1080"
                          className="px-2.5 py-1.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] inline-flex items-center gap-1 whitespace-nowrap"
                        >
                          <Download className="w-3 h-3" />
                          PNG
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-400">
                También puedes descargar el PNG y agregarlo en vMix vía <strong>Add Input → Image</strong>. Al usar
                <strong> Crear en vMix</strong> (con <strong>vmix-bridge.mjs</strong> actualizado), los textos y
                noticias se actualizan automáticamente en disco y en vMix.
              </p>
            </div>
          )}

          {activeRouteTab === 'browser' && (
            <div className="space-y-3 bg-[#0B0F17] border border-slate-800 rounded-xl p-4">
              <div className="flex flex-wrap items-center justify-between gap-3 bg-[#111827] border border-slate-800 rounded-lg px-3 py-2">
                <div className="text-[11px] text-slate-300">
                  <strong className="text-white">Fondo para vMix:</strong>{' '}
                  <span className="text-slate-400">
                    Si el navegador interno muestra negro sólido, cambia a <strong>Verde Chroma</strong> y activa{' '}
                    <em>Colour Key</em> en vMix.
                  </span>
                </div>
                <select
                  value={config.overlayKeyMode || 'transparent'}
                  onChange={(e) =>
                    update({
                      overlayKeyMode: e.target.value as 'transparent' | 'green' | 'blue',
                    })
                  }
                  aria-label="Fondo para vMix"
                  className="bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white shrink-0"
                >
                  <option value="transparent">Transparente (Alpha)</option>
                  <option value="green">Verde Chroma (#00FF00)</option>
                  <option value="blue">Azul Chroma (#0000FF)</option>
                </select>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                {[
                  {
                    key: 'all',
                    title: 'Todo en 1',
                    mode: 'all' as const,
                    ch: config.tickerOverlayChannel,
                  },
                  {
                    key: 'ticker',
                    title: 'Solo Ticker RSS',
                    mode: 'ticker' as const,
                    ch: config.tickerOverlayChannel,
                  },
                  {
                    key: 'now',
                    title: 'Solo Estás viendo',
                    mode: 'now' as const,
                    ch: config.nowPlayingOverlayChannel,
                  },
                  {
                    key: 'next',
                    title: 'Solo A continuación',
                    mode: 'next' as const,
                    ch: config.upNextOverlayChannel,
                  },
                ].map((item) => {
                  const url = buildOverlayUrl(item.mode, vmixConfig, config.overlayKeyMode);
                  const reloading = creatingMode === `reload_${item.mode}`;
                  return (
                    <div
                      key={item.key}
                      className="bg-[#111827] border border-slate-800 rounded-lg p-3 space-y-2"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-semibold text-slate-200">{item.title}</span>
                        <span className="font-mono text-amber-400">C{item.ch}</span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <input
                          type="text"
                          readOnly
                          value={url}
                          className="flex-1 min-w-0 bg-[#0B0F17] border border-slate-700/80 rounded px-2 py-1 text-[11px] font-mono text-slate-300"
                        />
                        <button
                          type="button"
                          onClick={() => void handleCopyUrl(item.key, item.mode)}
                          title="Copiar URL para vMix Browser Input"
                          className="p-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-200 shrink-0"
                        >
                          {copiedKey === item.key ? (
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <a
                          href={url}
                          target="_blank"
                          rel="noreferrer"
                          title="Abrir overlay en pestaña nueva"
                          className="p-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-200 shrink-0"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </a>
                      </div>
                      <button
                        type="button"
                        disabled={reloading}
                        onClick={() => {
                          setCreatingMode(`reload_${item.mode}`);
                          void onReloadBrowserInput(item.mode).finally(() => setCreatingMode(null));
                        }}
                        className="w-full px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] text-amber-300 disabled:opacity-50"
                      >
                        {reloading ? 'Recargando...' : 'Forzar URL + Recargar en vMix'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeRouteTab === 'datasource' && (
            <div className="space-y-3 bg-[#0B0F17] border border-slate-800 rounded-xl p-4">
              <div className="text-[11px] text-slate-300 leading-relaxed">
                Conecta tus propios diseños <code className="font-mono text-amber-300">.gtzip / .xaml</code> desde{' '}
                <strong>vMix → Settings → Data Sources Manager</strong> (JSON o XML) usando estas direcciones locales:
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {[
                  { key: 'ds_json', label: 'JSON para vMix Data Source', url: buildDataSourceUrl('json', vmixConfig) },
                  { key: 'ds_xml', label: 'XML/RSS para vMix Data Source', url: buildDataSourceUrl('xml', vmixConfig) },
                ].map((ds) => (
                  <div
                    key={ds.key}
                    className="bg-[#111827] border border-slate-800 rounded-lg p-3 space-y-1.5"
                  >
                    <div className="text-[11px] font-semibold text-white">{ds.label}</div>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        readOnly
                        value={ds.url}
                        className="flex-1 min-w-0 bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-slate-300"
                      />
                      <button
                        type="button"
                        onClick={() => void handleCopyText(ds.key, ds.url)}
                        className="p-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded text-slate-200 shrink-0"
                        title="Copiar URL"
                      >
                        {copiedKey === ds.key ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-slate-400">
                Campos incluidos en cada fila: <code className="font-mono">badge</code>,{' '}
                <code className="font-mono">source</code>, <code className="font-mono">text</code>,{' '}
                <code className="font-mono">nowTitle</code>, <code className="font-mono">nextTitle</code> y{' '}
                <code className="font-mono">nextTime</code>.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* Main Grid: RSS Sources + Manual Messages | Overlay & Auto-Trigger Settings */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Catholic RSS Feeds & Custom Announcements */}
        <div className="xl:col-span-7 space-y-5">
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Rss className="w-4 h-4 text-amber-400" />
                <h2 className="font-display text-sm font-semibold text-white">
                  Enlaces RSS de Noticias Católicas
                </h2>
              </div>
              <span className="text-[11px] font-mono text-slate-400">
                {liveSnapshot.headlines.length} titulares cargados
              </span>
            </div>

            {/* 1-click Catholic Presets */}
            <div className="space-y-1.5">
              <div className="text-[11px] text-slate-400">Fuentes católicas sugeridas (clic para activar/agregar):</div>
              <div className="flex flex-wrap gap-1.5">
                {CATHOLIC_RSS_PRESETS.map((preset) => {
                  const found = config.rssFeeds.find(
                    (f) => f.url.toLowerCase() === preset.url.toLowerCase()
                  );
                  const active = Boolean(found?.enabled);
                  return (
                    <button
                      key={preset.url}
                      type="button"
                      onClick={() => handleTogglePreset(preset)}
                      className={`px-2.5 py-1 rounded text-[11px] font-medium border transition-colors ${
                        active
                          ? 'bg-amber-950/60 border-amber-500/60 text-amber-200'
                          : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}
                      {preset.name}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Add Custom RSS Form */}
            <form
              onSubmit={handleAddCustomFeed}
              className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end bg-[#0B0F17] border border-slate-800 rounded-lg p-3"
            >
              <div className="sm:col-span-4 space-y-1">
                <label className="text-[11px] text-slate-400 block">Nombre del portal</label>
                <input
                  type="text"
                  placeholder="Ej. Arquidiócesis local"
                  value={newFeedName}
                  onChange={(e) => setNewFeedName(e.target.value)}
                  className="w-full bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="sm:col-span-6 space-y-1">
                <label className="text-[11px] text-slate-400 block">URL del RSS</label>
                <input
                  type="url"
                  placeholder="https://.../feed/"
                  value={newFeedUrl}
                  onChange={(e) => setNewFeedUrl(e.target.value)}
                  className="w-full bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="w-full px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded whitespace-nowrap"
                >
                  + RSS
                </button>
              </div>
              {feedError && (
                <div className="sm:col-span-12 text-[11px] text-amber-300">{feedError}</div>
              )}
            </form>

            {/* Configured Feeds List */}
            <div className="divide-y divide-slate-800/70 border border-slate-800 rounded-lg bg-[#0B0F17]">
              {config.rssFeeds.length === 0 ? (
                <p className="text-xs text-slate-500 p-4 text-center">
                  No hay enlaces RSS agregados. Usa los botones sugeridos arriba o pega una URL propia.
                </p>
              ) : (
                config.rssFeeds.map((feed) => {
                  const st = statusByFeedId.get(feed.id);
                  return (
                    <div
                      key={feed.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <div className="flex items-start gap-2.5 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={feed.enabled}
                          onChange={() =>
                            update({
                              rssFeeds: config.rssFeeds.map((f) =>
                                f.id === feed.id ? { ...f, enabled: !f.enabled } : f
                              ),
                            })
                          }
                          className="accent-amber-500 mt-1"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-white flex items-center gap-2">
                            <span className="truncate">{feed.name}</span>
                            {st &&
                              (st.ok ? (
                                <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400 font-mono">
                                  <CheckCircle2 className="w-3 h-3" />
                                  {st.items.length} notas
                                </span>
                              ) : (
                                <span
                                  title={st.error}
                                  className="inline-flex items-center gap-1 text-[10px] text-amber-400"
                                >
                                  <AlertCircle className="w-3 h-3" />
                                  Error
                                </span>
                              ))}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 truncate">
                            {feed.url}
                          </div>
                          {st && !st.ok && (
                            <div className="text-[10px] text-amber-300/90 mt-0.5">{st.error}</div>
                          )}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          update({
                            rssFeeds: config.rssFeeds.filter((f) => f.id !== feed.id),
                          })
                        }
                        aria-label={`Eliminar ${feed.name}`}
                        className="p-1 text-slate-500 hover:text-red-400"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            {/* Latest Headlines Preview */}
            {liveSnapshot.headlines.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] text-slate-400">Últimos titulares en rotación:</div>
                <div className="max-h-40 overflow-y-auto divide-y divide-slate-800/60 border border-slate-800 rounded-lg bg-[#0B0F17] px-3">
                  {liveSnapshot.headlines.slice(0, 15).map((h, i) => (
                    <div key={`${h.title}_${i}`} className="py-1.5 text-[11px] flex gap-2">
                      <span className="text-amber-400/90 font-semibold shrink-0">{h.source}:</span>
                      <span className="text-slate-300">{h.title}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Manual Announcements Mixed in Ticker */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3.5">
            <div>
              <h3 className="font-display text-sm font-semibold text-white">
                Mensajes Fijos del Canal (opcional)
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Se muestran junto con las noticias RSS (ej. avisos parroquiales, horarios de misa, líneas de oración).
              </p>
            </div>
            <form onSubmit={handleAddManualMessage} className="flex gap-2">
              <input
                type="text"
                placeholder="Ej. Escríbenos tus intenciones para el Santo Rosario..."
                value={newMessage}
                onChange={(e) => setNewMessage(e.target.value)}
                className="flex-1 bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-1.5 text-xs text-white"
              />
              <button
                type="submit"
                className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-amber-300 rounded-lg text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Agregar
              </button>
            </form>
            <div className="space-y-1.5">
              {config.tickerManualMessages.map((msg, idx) => (
                <div
                  key={`${msg}_${idx}`}
                  className="flex items-center justify-between gap-2 bg-[#0B0F17] border border-slate-800 rounded px-3 py-1.5 text-xs"
                >
                  <span className="text-slate-200">{msg}</span>
                  <button
                    type="button"
                    onClick={() =>
                      update({
                        tickerManualMessages: config.tickerManualMessages.filter(
                          (_, i) => i !== idx
                        ),
                      })
                    }
                    className="text-slate-500 hover:text-red-400 shrink-0"
                    aria-label="Eliminar mensaje"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right: Overlay Assignment, Ticker Style & Auto-Triggers */}
        <div className="xl:col-span-5 space-y-5">
          {/* Ticker Settings */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="font-display text-sm font-semibold text-white">
              1. Ticker Inferior (Noticias Católicas)
            </h2>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Canal Overlay vMix</label>
                <select
                  value={config.tickerOverlayChannel}
                  onChange={(e) => update({ tickerOverlayChannel: Number(e.target.value) })}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
                >
                  {OVERLAY_CHANNELS.map((ch) => (
                    <option key={ch} value={ch}>
                      Overlay {ch}
                      {ch === 1 ? ' (Logo)' : ch === 2 ? ' (Títulos vivo)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Input # en vMix</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={config.tickerOverlayInputNumber}
                  onChange={(e) =>
                    update({ tickerOverlayInputNumber: Math.max(1, Number(e.target.value) || 7) })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
            </div>

            {vmixStatus.connected && vmixStatus.inputs.length > 0 && (
              <select
                value={
                  vmixStatus.inputs.some((i) => i.number === config.tickerOverlayInputNumber)
                    ? String(config.tickerOverlayInputNumber)
                    : ''
                }
                onChange={(e) => {
                  const num = Number(e.target.value);
                  if (num > 0) update({ tickerOverlayInputNumber: num });
                }}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-[11px] text-slate-200"
              >
                <option value="">Seleccionar Input real de vMix...</option>
                {vmixStatus.inputs.map((inp) => (
                  <option key={inp.key || inp.number} value={inp.number}>
                    #{inp.number} · {inp.type} · {inp.title}
                  </option>
                ))}
              </select>
            )}

            {vmixStatus.connected &&
              vmixConfig.connectionMode !== 'simulator' &&
              vmixStatus.inputs.length > 0 &&
              !vmixStatus.inputs.some((i) => i.number === config.tickerOverlayInputNumber) && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-red-200 bg-red-950/35 border border-red-700/60 rounded px-2.5 py-1.5">
                  <span>
                    El Input #{config.tickerOverlayInputNumber} no existe en vMix.
                  </span>
                  <button
                    type="button"
                    disabled={creatingMode === 'ticker'}
                    onClick={() => {
                      setCreatingMode('ticker');
                      void onCreateBrowserInput('ticker').finally(() => setCreatingMode(null));
                    }}
                    className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium disabled:opacity-60"
                  >
                    {creatingMode === 'ticker' ? 'Creando...' : 'Crear en vMix'}
                  </button>
                </div>
              )}

            {isReservedChannel(config.tickerOverlayChannel) && (
              <p className="text-[11px] text-amber-300 bg-amber-950/30 border border-amber-700/50 rounded px-2.5 py-1.5">
                Aviso: tienes reservado el Overlay {config.tickerOverlayChannel} para Logo o Títulos en vivo. Se recomienda usar del 3 al 8.
              </p>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Etiqueta</label>
                <input
                  type="text"
                  value={config.tickerLabel}
                  onChange={(e) => update({ tickerLabel: e.target.value })}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Refrescar cada (min)</label>
                <input
                  type="number"
                  min={2}
                  max={120}
                  value={config.tickerRefreshMin}
                  onChange={(e) =>
                    update({ tickerRefreshMin: Math.max(2, Number(e.target.value) || 15) })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Fondo</label>
                <input
                  type="color"
                  value={config.tickerBgColor}
                  onChange={(e) => update({ tickerBgColor: e.target.value })}
                  className="w-full h-8 bg-[#0B0F17] border border-slate-700 rounded cursor-pointer"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Acento</label>
                <input
                  type="color"
                  value={config.tickerAccentColor}
                  onChange={(e) => update({ tickerAccentColor: e.target.value })}
                  className="w-full h-8 bg-[#0B0F17] border border-slate-700 rounded cursor-pointer"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Texto</label>
                <input
                  type="color"
                  value={config.tickerTextColor}
                  onChange={(e) => update({ tickerTextColor: e.target.value })}
                  className="w-full h-8 bg-[#0B0F17] border border-slate-700 rounded cursor-pointer"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">
                  Velocidad ({config.tickerSpeedSec}s/vuelta)
                </label>
                <input
                  type="range"
                  min={25}
                  max={180}
                  step={5}
                  value={config.tickerSpeedSec}
                  onChange={(e) => update({ tickerSpeedSec: Number(e.target.value) })}
                  className="w-full accent-amber-500"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">
                  Tamaño ({config.tickerFontSizePx}px)
                </label>
                <input
                  type="range"
                  min={16}
                  max={34}
                  value={config.tickerFontSizePx}
                  onChange={(e) => update({ tickerFontSizePx: Number(e.target.value) })}
                  className="w-full accent-amber-500"
                />
              </div>
            </div>

            <div className="space-y-2 text-xs text-slate-300 pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.tickerEnabled}
                  onChange={(e) => update({ tickerEnabled: e.target.checked })}
                  className="accent-amber-500"
                />
                Mantener Ticker RSS siempre activo en emisión
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.tickerKeepOnDuringAds}
                  onChange={(e) => update({ tickerKeepOnDuringAds: e.target.checked })}
                  className="accent-amber-500"
                />
                Dejar Ticker visible también durante cortes publicitarios
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.showClockInTicker}
                  onChange={(e) => update({ showClockInTicker: e.target.checked })}
                  className="accent-amber-500"
                />
                Mostrar hora actual al extremo derecho del ticker
              </label>
            </div>

            <div className="space-y-2 pt-2 border-t border-slate-800/70">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">
                  Movimiento en vMix (.xaml)
                </label>
                <select
                  value={config.tickerMotionMode || 'step'}
                  onChange={(e) =>
                    update({
                      tickerMotionMode: e.target.value as 'scroll' | 'step' | 'rotate',
                    })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
                >
                  <option value="step">Paso a paso desde CanalFlow (recomendado · siempre mueve)</option>
                  <option value="scroll">Marquesina continua (requiere recargar .xaml animado)</option>
                  <option value="rotate">Rotar titular completo</option>
                </select>
                <p className="text-[10px] text-slate-400 leading-relaxed">
                  {(config.tickerMotionMode || 'step') === 'scroll'
                    ? 'Después de actualizar o cambiar velocidad, vuelve a pulsar «Crear en vMix» (o descarga y recarga el .xaml) para cargar la animación corregida.'
                    : (config.tickerMotionMode || 'step') === 'step'
                      ? 'Ahora avanza más rápido, sin acumular retrasos HTTP y con ancho exacto sincronizado con el .xaml para no cortar el texto. Para movimiento ultra fluido a 60 fps usa la pestaña «Browser Input (HTML5)».'
                      : 'Cambia un titular completo por vez cada varios segundos.'}
                </p>
              </div>
              <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1">
                <span>Campos Título XAML/GT + rotación (sin Browser Input)</span>
                <span className="font-mono text-amber-300">
                  Rotar cada {config.tickerRotateSec || 8}s
                </span>
              </div>
              <div className="grid grid-cols-4 gap-2">
                <input
                  type="text"
                  list="ticker-vmix-fields"
                  placeholder="Badge.Text"
                  title="Campo de etiqueta en tu XAML/GT Title"
                  value={config.tickerVmixBadgeField || ''}
                  onChange={(e) => update({ tickerVmixBadgeField: e.target.value })}
                  className="bg-[#0B0F17] border border-slate-700/80 rounded px-2 py-1 text-[11px] font-mono text-slate-300"
                />
                <input
                  type="text"
                  list="ticker-vmix-fields"
                  placeholder="Headline.Text"
                  title="Campo del titular RSS en tu XAML/GT Title"
                  value={config.tickerVmixTextField || ''}
                  onChange={(e) => update({ tickerVmixTextField: e.target.value })}
                  className="bg-[#0B0F17] border border-slate-700/80 rounded px-2 py-1 text-[11px] font-mono text-slate-300"
                />
                <input
                  type="text"
                  list="ticker-vmix-fields"
                  placeholder="Clock.Text"
                  title="Campo de hora en tu XAML/GT Title"
                  value={config.tickerVmixClockField || ''}
                  onChange={(e) => update({ tickerVmixClockField: e.target.value })}
                  className="bg-[#0B0F17] border border-slate-700/80 rounded px-2 py-1 text-[11px] font-mono text-slate-300"
                />
                <input
                  type="number"
                  min={4}
                  max={60}
                  title="Segundos por titular (XAML/PNG)"
                  value={config.tickerRotateSec ?? 8}
                  onChange={(e) =>
                    update({ tickerRotateSec: Math.max(4, Math.min(60, Number(e.target.value) || 8)) })
                  }
                  className="bg-[#0B0F17] border border-slate-700/80 rounded px-2 py-1 text-[11px] font-mono text-slate-300"
                />
              </div>
              <datalist id="ticker-vmix-fields">
                {getFieldsForInput(config.tickerOverlayInputNumber).map((f) => (
                  <option key={f.name} value={f.name} />
                ))}
              </datalist>
              {getFieldsForInput(config.tickerOverlayInputNumber).length > 0 && (
                <div className="text-[10px] text-emerald-300/90 font-mono truncate">
                  Campos en #{config.tickerOverlayInputNumber}:{' '}
                  {getFieldsForInput(config.tickerOverlayInputNumber)
                    .map((f) => f.name)
                    .join(', ')}
                </div>
              )}
            </div>
          </div>

          {/* "Estás viendo" Settings */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3.5">
            <h2 className="font-display text-sm font-semibold text-white">
              2. Rótulo &ldquo;Estás viendo&rdquo;
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Canal Overlay vMix</label>
                <select
                  value={config.nowPlayingOverlayChannel}
                  onChange={(e) => update({ nowPlayingOverlayChannel: Number(e.target.value) })}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
                >
                  {OVERLAY_CHANNELS.map((ch) => (
                    <option key={ch} value={ch}>
                      Overlay {ch}
                      {ch === 1 ? ' (Logo)' : ch === 2 ? ' (Títulos vivo)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Input # en vMix</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={config.nowPlayingOverlayInputNumber}
                  onChange={(e) =>
                    update({
                      nowPlayingOverlayInputNumber: Math.max(1, Number(e.target.value) || 8),
                    })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
            </div>
            {vmixStatus.connected && vmixStatus.inputs.length > 0 && (
              <select
                value={
                  vmixStatus.inputs.some((i) => i.number === config.nowPlayingOverlayInputNumber)
                    ? String(config.nowPlayingOverlayInputNumber)
                    : ''
                }
                onChange={(e) => {
                  const num = Number(e.target.value);
                  if (num > 0) update({ nowPlayingOverlayInputNumber: num });
                }}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-[11px] text-slate-200"
              >
                <option value="">Seleccionar Input real de vMix...</option>
                {vmixStatus.inputs.map((inp) => (
                  <option key={inp.key || inp.number} value={inp.number}>
                    #{inp.number} · {inp.type} · {inp.title}
                  </option>
                ))}
              </select>
            )}
            {vmixStatus.connected &&
              vmixConfig.connectionMode !== 'simulator' &&
              vmixStatus.inputs.length > 0 &&
              !vmixStatus.inputs.some((i) => i.number === config.nowPlayingOverlayInputNumber) && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-red-200 bg-red-950/35 border border-red-700/60 rounded px-2.5 py-1.5">
                  <span>
                    El Input #{config.nowPlayingOverlayInputNumber} no existe en vMix.
                  </span>
                  <button
                    type="button"
                    disabled={creatingMode === 'now'}
                    onClick={() => {
                      setCreatingMode('now');
                      void onCreateBrowserInput('now').finally(() => setCreatingMode(null));
                    }}
                    className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium disabled:opacity-60"
                  >
                    {creatingMode === 'now' ? 'Creando...' : 'Crear en vMix'}
                  </button>
                </div>
              )}
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Encabezado</label>
                <input
                  type="text"
                  value={config.nowPlayingLabel}
                  onChange={(e) => update({ nowPlayingLabel: e.target.value })}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2 py-1.5 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">
                  Duración (seg)
                </label>
                <input
                  type="number"
                  min={0}
                  max={120}
                  title="0 = siempre visible"
                  value={config.nowPlayingDurationSec}
                  onChange={(e) =>
                    update({ nowPlayingDurationSec: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">
                  Repetir (min)
                </label>
                <input
                  type="number"
                  min={0}
                  max={180}
                  title="Cada cuántos minutos vuelve a aparecer (0 = solo al inicio)"
                  value={config.nowPlayingRepeatMin}
                  onChange={(e) =>
                    update({ nowPlayingRepeatMin: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono text-white"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.nowPlayingAutoShow}
                onChange={(e) => update({ nowPlayingAutoShow: e.target.checked })}
                className="accent-amber-500"
              />
              {config.nowPlayingRepeatMin > 0
                ? `Mostrar al iniciar y repetir cada ${config.nowPlayingRepeatMin} min`
                : 'Mostrar automáticamente solo al iniciar cada programa'}
            </label>
            <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] -mt-1">
              <span className="text-slate-400">
                Duración 0 = fijo en pantalla · Repetir 0 = solo al comenzar el programa.
              </span>
              <span
                className={`font-mono px-2 py-0.5 rounded border whitespace-nowrap ${
                  liveSnapshot.nowVisible
                    ? 'bg-emerald-950/50 border-emerald-600/60 text-emerald-300'
                    : !config.nowPlayingAutoShow
                      ? 'bg-[#0B0F17] border-slate-800 text-slate-500'
                      : nowNextAppearanceSec !== null
                        ? 'bg-amber-950/40 border-amber-600/50 text-amber-300'
                        : 'bg-[#0B0F17] border-slate-800 text-slate-400'
                }`}
              >
                {liveSnapshot.nowVisible
                  ? 'En pantalla ahora'
                  : !config.nowPlayingAutoShow
                    ? 'Automático desactivado'
                    : config.nowPlayingRepeatMin <= 0
                      ? 'Solo al iniciar programa'
                      : nowNextAppearanceSec !== null
                        ? `Próxima aparición en ${pad2(Math.floor(nowNextAppearanceSec / 60))}:${pad2(nowNextAppearanceSec % 60)}`
                        : 'Calculando próxima...'}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2 pt-1 border-t border-slate-800/70">
              <input
                type="text"
                list="now-vmix-fields"
                placeholder="Campo GT Título"
                title="Nombre del campo si usas un GT/XAML Title en vMix"
                value={config.nowPlayingVmixTitleField}
                onChange={(e) => update({ nowPlayingVmixTitleField: e.target.value })}
                className="bg-[#0B0F17] border border-slate-700/80 rounded px-2 py-1 text-[11px] font-mono text-slate-300"
              />
              <input
                type="text"
                list="now-vmix-fields"
                placeholder="Campo GT Programa"
                title="Nombre del campo del nombre del programa si usas un GT/XAML Title en vMix"
                value={config.nowPlayingVmixProgramField}
                onChange={(e) => update({ nowPlayingVmixProgramField: e.target.value })}
                className="bg-[#0B0F17] border border-slate-700/80 rounded px-2 py-1 text-[11px] font-mono text-slate-300"
              />
            </div>
            <datalist id="now-vmix-fields">
              {getFieldsForInput(config.nowPlayingOverlayInputNumber).map((f) => (
                <option key={f.name} value={f.name} />
              ))}
            </datalist>
            {getFieldsForInput(config.nowPlayingOverlayInputNumber).length > 0 && (
              <div className="text-[10px] text-emerald-300/90 font-mono truncate">
                Campos en #{config.nowPlayingOverlayInputNumber}:{' '}
                {getFieldsForInput(config.nowPlayingOverlayInputNumber)
                  .map((f) => f.name)
                  .join(', ')}
              </div>
            )}
          </div>

          {/* "A continuación" Settings */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3.5">
            <h2 className="font-display text-sm font-semibold text-white">
              3. Rótulo &ldquo;A continuación&rdquo;
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Canal Overlay vMix</label>
                <select
                  value={config.upNextOverlayChannel}
                  onChange={(e) => update({ upNextOverlayChannel: Number(e.target.value) })}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
                >
                  {OVERLAY_CHANNELS.map((ch) => (
                    <option key={ch} value={ch}>
                      Overlay {ch}
                      {ch === 1 ? ' (Logo)' : ch === 2 ? ' (Títulos vivo)' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Input # en vMix</label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={config.upNextOverlayInputNumber}
                  onChange={(e) =>
                    update({ upNextOverlayInputNumber: Math.max(1, Number(e.target.value) || 9) })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
            </div>
            {vmixStatus.connected && vmixStatus.inputs.length > 0 && (
              <select
                value={
                  vmixStatus.inputs.some((i) => i.number === config.upNextOverlayInputNumber)
                    ? String(config.upNextOverlayInputNumber)
                    : ''
                }
                onChange={(e) => {
                  const num = Number(e.target.value);
                  if (num > 0) update({ upNextOverlayInputNumber: num });
                }}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2.5 py-1.5 text-[11px] text-slate-200"
              >
                <option value="">Seleccionar Input real de vMix...</option>
                {vmixStatus.inputs.map((inp) => (
                  <option key={inp.key || inp.number} value={inp.number}>
                    #{inp.number} · {inp.type} · {inp.title}
                  </option>
                ))}
              </select>
            )}
            {vmixStatus.connected &&
              vmixConfig.connectionMode !== 'simulator' &&
              vmixStatus.inputs.length > 0 &&
              !vmixStatus.inputs.some((i) => i.number === config.upNextOverlayInputNumber) && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-red-200 bg-red-950/35 border border-red-700/60 rounded px-2.5 py-1.5">
                  <span>
                    El Input #{config.upNextOverlayInputNumber} no existe en vMix.
                  </span>
                  <button
                    type="button"
                    disabled={creatingMode === 'next'}
                    onClick={() => {
                      setCreatingMode('next');
                      void onCreateBrowserInput('next').finally(() => setCreatingMode(null));
                    }}
                    className="px-2 py-0.5 rounded bg-amber-600 hover:bg-amber-500 text-white font-medium disabled:opacity-60"
                  >
                    {creatingMode === 'next' ? 'Creando...' : 'Crear en vMix'}
                  </button>
                </div>
              )}
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Encabezado</label>
                <input
                  type="text"
                  value={config.upNextLabel}
                  onChange={(e) => update({ upNextLabel: e.target.value })}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2 py-1.5 text-xs text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Antes (seg)</label>
                <input
                  type="number"
                  min={10}
                  max={900}
                  value={config.upNextLeadSec}
                  onChange={(e) => {
                    const parsed = Number(e.target.value);
                    update({
                      upNextLeadSec: Number.isFinite(parsed)
                        ? Math.max(10, Math.min(900, parsed))
                        : 180,
                    });
                  }}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Duración (seg)</label>
                <input
                  type="number"
                  min={0}
                  max={120}
                  title="0 = fijo en pantalla"
                  value={config.upNextDurationSec}
                  onChange={(e) => {
                    const raw = e.target.value;
                    if (raw === '') {
                      update({ upNextDurationSec: 0 });
                      return;
                    }
                    const parsed = Number(raw);
                    update({
                      upNextDurationSec: Number.isFinite(parsed)
                        ? Math.max(0, Math.min(120, parsed))
                        : 12,
                    });
                  }}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono text-white"
                />
              </div>
            </div>
            {config.nowPlayingOverlayChannel === config.upNextOverlayChannel && (
              <p className="text-[11px] text-amber-300 bg-amber-950/30 border border-amber-700/50 rounded px-2.5 py-1.5">
                Aviso: &ldquo;Estás viendo&rdquo; y &ldquo;A continuación&rdquo; comparten el Overlay {config.upNextOverlayChannel}. CanalFlow evita que se apaguen entre sí, pero puedes asignarlos a canales separados (1–8).
              </p>
            )}
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.upNextAutoShow}
                onChange={(e) => update({ upNextAutoShow: e.target.checked })}
                className="accent-emerald-500"
              />
              Mostrar automáticamente antes de terminar cada programa
            </label>
            <div className="grid grid-cols-3 gap-2 pt-1 border-t border-slate-800/70">
              <input
                type="text"
                list="next-vmix-fields"
                placeholder="GT Título"
                value={config.upNextVmixTitleField}
                onChange={(e) => update({ upNextVmixTitleField: e.target.value })}
                className="bg-[#0B0F17] border border-slate-700/80 rounded px-2 py-1 text-[11px] font-mono text-slate-300"
              />
              <input
                type="text"
                list="next-vmix-fields"
                placeholder="GT Programa"
                value={config.upNextVmixProgramField}
                onChange={(e) => update({ upNextVmixProgramField: e.target.value })}
                className="bg-[#0B0F17] border border-slate-700/80 rounded px-2 py-1 text-[11px] font-mono text-slate-300"
              />
              <input
                type="text"
                list="next-vmix-fields"
                placeholder="GT Hora"
                value={config.upNextVmixTimeField}
                onChange={(e) => update({ upNextVmixTimeField: e.target.value })}
                className="bg-[#0B0F17] border border-slate-700/80 rounded px-2 py-1 text-[11px] font-mono text-slate-300"
              />
            </div>
            <datalist id="next-vmix-fields">
              {getFieldsForInput(config.upNextOverlayInputNumber).map((f) => (
                <option key={f.name} value={f.name} />
              ))}
            </datalist>
            {getFieldsForInput(config.upNextOverlayInputNumber).length > 0 && (
              <div className="text-[10px] text-emerald-300/90 font-mono truncate">
                Campos en #{config.upNextOverlayInputNumber}:{' '}
                {getFieldsForInput(config.upNextOverlayInputNumber)
                  .map((f) => f.name)
                  .join(', ')}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
