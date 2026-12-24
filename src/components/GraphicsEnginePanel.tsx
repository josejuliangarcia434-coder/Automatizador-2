import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  CloudSun,
  Copy,
  Eye,
  EyeOff,
  MonitorPlay,
  Newspaper,
  Plus,
  PlusCircle,
  RefreshCw,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { MediaItem, ScheduleBlock, VmixConfig } from '../types/broadcast';
import { addVmixBrowserInput } from '../utils/vmixApi';
import {
  CATHOLIC_RSS_PRESETS,
  CityGeoResult,
  fetchLiveWeather,
  getGraphicsEngineUrl,
  GraphicsEngineSettings,
  GraphicsFeedItem,
  GraphicsLowerThirdMode,
  GraphicsPosition,
  GraphicsVmixEndpointConfig,
  LiveWeatherReading,
  loadGraphicsSettings,
  pushGraphicsEngineState,
  saveGraphicsSettings,
  searchCityCoords,
  toPublicGraphicsState,
  weatherLabelEs,
} from '../utils/graphicsEngine';
import { cleanBroadcastSubtitle, cleanDisplayTitle } from '../utils/vmixTitleTemplates';

interface GraphicsEnginePanelProps {
  vmixConfig?: VmixConfig;
  currentBlock?: ScheduleBlock | null;
  nextBlock?: ScheduleBlock | null;
  mediaItems: MediaItem[];
  onNotice: (msg: string) => void;
}

const ACCENT_PRESETS = [
  { label: 'Ámbar', hex: '#f59e0b' },
  { label: 'Dorado', hex: '#eab308' },
  { label: 'Azul Vaticano', hex: '#0ea5e9' },
  { label: 'Esmeralda', hex: '#10b981' },
  { label: 'Carmesí', hex: '#e11d48' },
  { label: 'Índigo', hex: '#6366f1' },
];

const POSITION_OPTIONS: Array<{ value: GraphicsPosition; label: string }> = [
  { value: 'bottom-left', label: 'Inferior izquierda' },
  { value: 'bottom-right', label: 'Inferior derecha' },
  { value: 'top-left', label: 'Superior izquierda' },
  { value: 'top-right', label: 'Superior derecha' },
];

const WEATHER_PREVIEW_OPTIONS: Array<{ label: string; code: number | null }> = [
  { label: 'Real', code: null },
  { label: 'Sol', code: 0 },
  { label: 'Parc. nublado', code: 2 },
  { label: 'Nublado', code: 3 },
  { label: 'Neblina', code: 45 },
  { label: 'Lluvia', code: 61 },
  { label: 'Nieve', code: 73 },
  { label: 'Tormenta', code: 95 },
];

export const GraphicsEnginePanel: React.FC<GraphicsEnginePanelProps> = ({
  vmixConfig,
  currentBlock,
  nextBlock,
  mediaItems,
  onNotice,
}) => {
  const [settings, setSettings] = useState<GraphicsEngineSettings>(() => loadGraphicsSettings());
  const [copied, setCopied] = useState(false);
  const [creatingInput, setCreatingInput] = useState(false);
  const [pushing, setPushing] = useState(false);
  const [customFeedName, setCustomFeedName] = useState('');
  const [customFeedUrl, setCustomFeedUrl] = useState('');
  const [customMsg, setCustomMsg] = useState('');
  const [cityQuery, setCityQuery] = useState('');
  const [cityResults, setCityResults] = useState<CityGeoResult[]>([]);
  const [searchingCity, setSearchingCity] = useState(false);
  const [liveWeather, setLiveWeather] = useState<LiveWeatherReading | null>(null);
  const [refreshingWeather, setRefreshingWeather] = useState(false);
  const [previewSampleMode, setPreviewSampleMode] = useState<GraphicsLowerThirdMode | null>('now');
  const [previewWeatherCode, setPreviewWeatherCode] = useState<number | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isElectron =
    typeof window !== 'undefined' &&
    Boolean((window as unknown as { canalflowDesktop?: unknown }).canalflowDesktop);

  const effectiveConfig: GraphicsVmixEndpointConfig = useMemo(
    () =>
      vmixConfig
        ? { connectionMode: vmixConfig.connectionMode, bridgeUrl: vmixConfig.bridgeUrl }
        : { connectionMode: 'simulator', bridgeUrl: 'http://127.0.0.1:8090' },
    [vmixConfig]
  );

  const graphicsUrl = useMemo(() => getGraphicsEngineUrl(effectiveConfig), [effectiveConfig]);

  // Build iframe preview src using same-origin graphics.html so it works offline & on GH Pages
  const previewSrc = useMemo(() => {
    const base =
      typeof window !== 'undefined' && window.location.pathname.startsWith('/Automatizador')
        ? '/Automatizador/'
        : '/';
    return `${base}graphics.html?preview=1`;
  }, []);

  const buildPreviewPayload = (
    base: GraphicsEngineSettings,
    modeOverride: GraphicsLowerThirdMode | null
  ) => {
    const pub = toPublicGraphicsState(base);
    if (modeOverride) {
      const activeTitle = currentBlock
        ? cleanDisplayTitle(currentBlock.title) || currentBlock.title
        : 'Santa Misa Dominical';
      const activeSub = currentBlock
        ? cleanBroadcastSubtitle(currentBlock, mediaItems)
        : 'Catedral Metropolitana';
      const nextTitle = nextBlock
        ? cleanDisplayTitle(nextBlock.title) || nextBlock.title
        : 'Santo Rosario';
      const nextSub = nextBlock ? nextBlock.startTime.slice(0, 5) : '18:00';
      if (modeOverride === 'music') {
        pub.lowerThird = {
          ...pub.lowerThird,
          visible: true,
          mode: 'music',
          label: 'ESTÁS VIENDO',
          title: 'Espacio Musical',
          sub: activeTitle,
        };
      } else if (modeOverride === 'next') {
        pub.lowerThird = {
          ...pub.lowerThird,
          visible: true,
          mode: 'next',
          label: 'A CONTINUACIÓN',
          title: nextTitle,
          sub: nextSub,
        };
      } else {
        pub.lowerThird = {
          ...pub.lowerThird,
          visible: true,
          mode: 'now',
          label: 'ESTÁS VIENDO',
          title: activeTitle,
          sub: activeSub,
        };
      }
    }
    if (previewWeatherCode !== null) {
      (pub.weather as unknown as Record<string, unknown>).previewCode = previewWeatherCode;
    }
    return pub;
  };

  const postToPreview = (
    next: GraphicsEngineSettings,
    modeOverride: GraphicsLowerThirdMode | null = previewSampleMode
  ) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    win.postMessage(
      { type: 'canalflow-graphics-state', state: buildPreviewPayload(next, modeOverride) },
      '*'
    );
  };

  useEffect(() => {
    postToPreview(settings, previewSampleMode);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, previewSampleMode, previewWeatherCode, currentBlock?.id, nextBlock?.id]);

  // Debounced auto-save + live SSE push whenever settings change
  const commitSettings = (next: GraphicsEngineSettings) => {
    setSettings(next);
    saveGraphicsSettings(next);
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      void pushGraphicsEngineState(effectiveConfig, toPublicGraphicsState(next));
    }, 180);
  };

  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      const data = ev?.data as
        | { type?: string; layer?: 'lowerThird' | 'clock' | 'weather' | 'ticker'; offsetX?: number; offsetY?: number }
        | undefined;
      if (!data || data.type !== 'canalflow-graphics-move' || !data.layer) return;
      setSettings((prev) => {
        let next: GraphicsEngineSettings = prev;
        if (data.layer === 'ticker') {
          next = {
            ...prev,
            ticker: {
              ...prev.ticker,
              offsetY: Math.max(0, Math.min(320, Math.round(Number(data.offsetY) || 0))),
            },
          };
        } else if (data.layer === 'lowerThird' || data.layer === 'clock' || data.layer === 'weather') {
          const layerKey = data.layer;
          next = {
            ...prev,
            [layerKey]: {
              ...prev[layerKey],
              offsetX: Math.max(0, Math.min(1500, Math.round(Number(data.offsetX) || 0))),
              offsetY: Math.max(0, Math.min(920, Math.round(Number(data.offsetY) || 0))),
            },
          };
        }
        saveGraphicsSettings(next);
        if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
        syncTimerRef.current = setTimeout(() => {
          void pushGraphicsEngineState(effectiveConfig, toPublicGraphicsState(next));
        }, 120);
        return next;
      });
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, [effectiveConfig]);

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(graphicsUrl);
      setCopied(true);
      onNotice('URL del Motor Gráfico copiada.');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotice('No se pudo copiar automáticamente; selecciona la URL manualmente.');
    }
  };

  const handleCreateBrowserInput = async () => {
    if (!vmixConfig) {
      onNotice('Configura primero la conexión con vMix.');
      return;
    }
    setCreatingInput(true);
    try {
      await pushGraphicsEngineState(effectiveConfig, toPublicGraphicsState(settings));
      const res = await addVmixBrowserInput(vmixConfig, graphicsUrl);
      onNotice(res.detail);
    } finally {
      setCreatingInput(false);
    }
  };

  const handleManualSync = async () => {
    setPushing(true);
    try {
      const ok = await pushGraphicsEngineState(effectiveConfig, toPublicGraphicsState(settings));
      onNotice(
        ok
          ? 'Estado enviado en tiempo real al Motor Gráfico.'
          : 'No se encontró el endpoint /api/graphics. Abre la app de escritorio o actualiza el puente local.'
      );
    } finally {
      setPushing(false);
    }
  };

  const handleTestLowerThird = async (mode: GraphicsLowerThirdMode | 'hide') => {
    if (mode === 'hide') {
      setPreviewSampleMode(null);
      const next: GraphicsEngineSettings = {
        ...settings,
        lowerThird: { ...settings.lowerThird, visible: false },
      };
      setSettings(next);
      saveGraphicsSettings(next);
      const ok = await pushGraphicsEngineState(effectiveConfig, toPublicGraphicsState(next));
      onNotice(ok ? 'Lower Third ocultado en vMix.' : 'Lower Third ocultado en vista previa.');
      return;
    }

    setPreviewSampleMode(mode);
    const activeTitle = currentBlock
      ? cleanDisplayTitle(currentBlock.title) || currentBlock.title
      : 'Santa Misa Dominical';
    const activeSub = currentBlock
      ? cleanBroadcastSubtitle(currentBlock, mediaItems)
      : 'Catedral Metropolitana';
    const nextTitle = nextBlock
      ? cleanDisplayTitle(nextBlock.title) || nextBlock.title
      : 'Santo Rosario';
    const nextSub = nextBlock ? nextBlock.startTime.slice(0, 5) : '18:00';

    const payload =
      mode === 'music'
        ? { visible: true, mode: 'music' as const, label: 'ESTÁS VIENDO', title: 'Espacio Musical', sub: activeTitle }
        : mode === 'next'
        ? { visible: true, mode: 'next' as const, label: 'A CONTINUACIÓN', title: nextTitle, sub: nextSub }
        : { visible: true, mode: 'now' as const, label: 'ESTÁS VIENDO', title: activeTitle, sub: activeSub };

    const next: GraphicsEngineSettings = {
      ...settings,
      lowerThird: { ...settings.lowerThird, ...payload },
    };
    setSettings(next);
    saveGraphicsSettings(next);
    const ok = await pushGraphicsEngineState(effectiveConfig, toPublicGraphicsState(next));
    onNotice(
      ok
        ? `Lower Third "${payload.label}" enviado en vivo.`
        : 'Actualizado en vista previa. Actualiza el puente o el ejecutable para enviarlo a vMix.'
    );
  };

  const handleToggleFeed = (url: string) => {
    const exists = settings.ticker.feeds.includes(url);
    if (!exists && settings.ticker.feeds.length >= 12) {
      onNotice('Máximo 12 fuentes RSS activas al mismo tiempo. Desactiva una primero.');
      return;
    }
    const feeds = exists
      ? settings.ticker.feeds.filter((u) => u !== url)
      : [...settings.ticker.feeds, url];
    commitSettings({ ...settings, ticker: { ...settings.ticker, feeds } });
  };

  const handleAddCustomFeed = () => {
    const clean = customFeedUrl.trim();
    if (!/^https?:\/\//i.test(clean)) {
      onNotice('Escribe una URL RSS válida que comience con http:// o https://');
      return;
    }
    const existingItem = settings.feedLibrary.find((f) => f.url === clean);
    if (existingItem) {
      const nextFeeds = settings.ticker.feeds.includes(clean)
        ? settings.ticker.feeds
        : [...settings.ticker.feeds, clean].slice(0, 12);
      commitSettings({ ...settings, ticker: { ...settings.ticker, feeds: nextFeeds } });
      setCustomFeedName('');
      setCustomFeedUrl('');
      onNotice(`La fuente "${existingItem.name}" ya estaba en la lista y quedó activada.`);
      return;
    }
    let fallbackName = clean;
    try {
      fallbackName = new URL(clean).hostname.replace(/^www\./i, '');
    } catch {
      fallbackName = clean.slice(0, 32);
    }
    const newItem: GraphicsFeedItem = {
      id: `rss-${Date.now()}`,
      name: customFeedName.trim() || fallbackName,
      url: clean,
    };
    const nextLibrary = [...settings.feedLibrary, newItem];
    const nextFeeds = [...settings.ticker.feeds, clean].slice(0, 12);
    commitSettings({
      ...settings,
      feedLibrary: nextLibrary,
      ticker: { ...settings.ticker, feeds: nextFeeds },
    });
    setCustomFeedName('');
    setCustomFeedUrl('');
    onNotice(`Fuente "${newItem.name}" agregada y activada en el cintillo.`);
  };

  const handleDeleteFeed = (url: string) => {
    commitSettings({
      ...settings,
      feedLibrary: settings.feedLibrary.filter((f) => f.url !== url),
      ticker: { ...settings.ticker, feeds: settings.ticker.feeds.filter((u) => u !== url) },
    });
    onNotice('Fuente RSS eliminada.');
  };

  const handleRestorePresetFeeds = () => {
    const existing = new Set(settings.feedLibrary.map((f) => f.url));
    const missing = CATHOLIC_RSS_PRESETS.filter((p) => !existing.has(p.url)).map((p) => ({ ...p }));
    if (missing.length === 0) return;
    commitSettings({
      ...settings,
      feedLibrary: [...settings.feedLibrary, ...missing],
    });
    onNotice('Fuentes sugeridas restauradas (inactivas hasta que las actives).');
  };

  const handleAddCustomMsg = () => {
    const clean = customMsg.trim();
    if (!clean) return;
    commitSettings({
      ...settings,
      ticker: {
        ...settings.ticker,
        customMessages: [...settings.ticker.customMessages, clean].slice(0, 12),
      },
    });
    setCustomMsg('');
  };

  const handleRemoveCustomMsg = (idx: number) => {
    commitSettings({
      ...settings,
      ticker: {
        ...settings.ticker,
        customMessages: settings.ticker.customMessages.filter((_, i) => i !== idx),
      },
    });
  };

  const handleSearchCity = async () => {
    if (cityQuery.trim().length < 2) return;
    setSearchingCity(true);
    try {
      const results = await searchCityCoords(cityQuery);
      setCityResults(results);
      if (results.length === 0) onNotice('No se encontró esa ciudad. Prueba otro nombre.');
    } catch {
      onNotice('No se pudo consultar el servicio de clima ahora mismo.');
    } finally {
      setSearchingCity(false);
    }
  };

  const handleToggleWeatherVisible = (show: boolean) => {
    if (!show) setPreviewWeatherCode(null);
    commitSettings({
      ...settings,
      weather: {
        ...settings.weather,
        visible: show,
        ...(show ? { refreshToken: Date.now() } : {}),
      },
    });
    onNotice(show ? 'Clima activado en el Motor Gráfico.' : 'Clima ocultado en el Motor Gráfico.');
  };

  const handleRefreshWeather = async (silent = false) => {
    if (typeof settings.weather.lat !== 'number' || typeof settings.weather.lon !== 'number') {
      if (!silent) onNotice('Primero busca y selecciona una ciudad para actualizar el clima.');
      return;
    }
    setRefreshingWeather(true);
    try {
      const reading = await fetchLiveWeather(
        settings.weather.lat,
        settings.weather.lon,
        settings.weather.unit
      );
      if (reading) {
        setLiveWeather(reading);
        setPreviewWeatherCode(null);
        const next: GraphicsEngineSettings = {
          ...settings,
          weather: { ...settings.weather, refreshToken: Date.now() },
        };
        setSettings(next);
        saveGraphicsSettings(next);
        void pushGraphicsEngineState(effectiveConfig, toPublicGraphicsState(next));
        if (!silent) {
          onNotice(
            `Clima actualizado: ${Math.round(reading.temp)}°${settings.weather.unit} (${weatherLabelEs(reading.code)}).`
          );
        }
      } else if (!silent) {
        onNotice('No se pudo obtener el clima en línea en este momento.');
      }
    } finally {
      setRefreshingWeather(false);
    }
  };

  useEffect(() => {
    if (typeof settings.weather.lat !== 'number' || typeof settings.weather.lon !== 'number') {
      setLiveWeather(null);
      return;
    }
    let cancelled = false;
    const loadNow = async () => {
      const r = await fetchLiveWeather(
        settings.weather.lat as number,
        settings.weather.lon as number,
        settings.weather.unit
      );
      if (!cancelled && r) setLiveWeather(r);
    };
    void loadNow();
    const timer = setInterval(() => {
      void loadNow();
    }, 10 * 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [settings.weather.lat, settings.weather.lon, settings.weather.unit]);

  const handlePickCity = (city: CityGeoResult) => {
    setPreviewWeatherCode(null);
    commitSettings({
      ...settings,
      weather: {
        ...settings.weather,
        visible: true,
        city: city.name,
        lat: city.latitude,
        lon: city.longitude,
        refreshToken: Date.now(),
      },
    });
    setCityResults([]);
    setCityQuery('');
    onNotice(`Clima configurado para ${city.label}.`);
  };

  return (
    <div className="space-y-5">
      {/* Header + Live 16:9 Preview */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-amber-400 shrink-0" />
              <h2 className="text-base font-bold text-white">Motor Gráfico Ligero (en vivo)</h2>
            </div>
            <p className="text-xs text-slate-400 mt-1 max-w-2xl">
              Capa gráfica independiente (~20 KB, sin blur ni librerías pesadas) con tiempo real SSE.
              Diseñada para convivir con overlays externos como overlays.uno sin bloquear vMix.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleManualSync}
              disabled={pushing}
              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${pushing ? 'animate-spin' : ''}`} />
              Sincronizar ahora
            </button>
            <button
              type="button"
              onClick={handleCreateBrowserInput}
              disabled={creatingInput}
              className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              {creatingInput ? 'Creando...' : 'Crear Input en vMix'}
            </button>
          </div>
        </div>

        {/* URL bar */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="flex-1 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2 text-xs font-mono text-amber-200 truncate">
            {graphicsUrl}
          </div>
          <button
            type="button"
            onClick={handleCopyUrl}
            className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-white inline-flex items-center justify-center gap-1.5 shrink-0"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copiado' : 'Copiar URL'}
          </button>
        </div>

        {!isElectron && effectiveConfig.connectionMode === 'bridge' && (
          <p className="text-[11px] text-slate-400">
            Si usas el puente local independiente, recuerda descargar la versión actualizada desde{' '}
            <strong className="text-slate-200">Conexión vMix</strong> para habilitar tiempo real SSE.
          </p>
        )}

        {/* Live 16:9 Scaled Preview */}
        <div className="relative w-full aspect-video rounded-lg overflow-hidden border border-slate-800 bg-[#0B0F17]">
          <iframe
            ref={iframeRef}
            src={previewSrc}
            title="Vista previa del Motor Gráfico"
            onLoad={() => postToPreview(settings, previewSampleMode)}
            className="w-full h-full border-0"
          />
          <div className="absolute top-2.5 left-2.5 bg-slate-950/85 border border-slate-700/80 rounded px-2 py-0.5 text-[10px] font-semibold text-amber-200 pointer-events-none">
            VISTA PREVIA 16:9 · ARRASTRA CADA ELEMENTO CON EL MOUSE
          </div>
        </div>

        {/* Accent Color Bar */}
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <span className="text-xs font-medium text-slate-400 mr-1">Color del canal:</span>
          {ACCENT_PRESETS.map((p) => (
            <button
              key={p.hex}
              type="button"
              onClick={() => commitSettings({ ...settings, accentColor: p.hex })}
              title={p.label}
              className={`w-6 h-6 rounded-full border-2 transition-transform ${
                settings.accentColor.toLowerCase() === p.hex.toLowerCase()
                  ? 'border-white scale-110'
                  : 'border-slate-700 hover:scale-105'
              }`}
              style={{ backgroundColor: p.hex }}
            />
          ))}
          <input
            type="color"
            value={settings.accentColor}
            onChange={(e) => commitSettings({ ...settings, accentColor: e.target.value })}
            className="w-7 h-6 rounded bg-transparent border border-slate-700 cursor-pointer"
            title="Color personalizado"
          />
        </div>
      </div>

      {/* 2-Column Controls Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* 1. Lower Third */}
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <MonitorPlay className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-bold text-white">Lower Third Automático</h3>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.autoSyncLowerThird}
                onChange={(e) =>
                  commitSettings({ ...settings, autoSyncLowerThird: e.target.checked })
                }
                className="accent-amber-500 w-4 h-4"
              />
              Auto con parrilla
            </label>
          </div>

          <p className="text-xs text-slate-400">
            Envía automáticamente <strong className="text-slate-200">Estás viendo</strong>,{' '}
            <strong className="text-slate-200">Espacio Musical</strong> (detecta música, alabanzas y
            cantos) y <strong className="text-slate-200">A continuación</strong> solo cuando sigue
            otro tipo de programa o video. Nunca aparece en comerciales ni transmisiones en vivo.
          </p>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            <div className="col-span-2">
              <label className="block text-[11px] text-slate-400 mb-1">Esquina de anclaje</label>
              <select
                value={settings.lowerThird.position}
                onChange={(e) =>
                  commitSettings({
                    ...settings,
                    lowerThird: {
                      ...settings.lowerThird,
                      position: e.target.value as GraphicsPosition,
                    },
                  })
                }
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                {POSITION_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Duración (seg)</label>
              <input
                type="number"
                min={4}
                max={60}
                value={settings.autoDurationSec}
                onChange={(e) =>
                  commitSettings({
                    ...settings,
                    autoDurationSec: Math.max(4, Math.min(60, Number(e.target.value) || 12)),
                  })
                }
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Tamaño (%)</label>
              <input
                type="number"
                min={55}
                max={150}
                step={5}
                value={Math.round((settings.lowerThird.scale || 1) * 100)}
                onChange={(e) =>
                  commitSettings({
                    ...settings,
                    lowerThird: {
                      ...settings.lowerThird,
                      scale: Math.max(0.55, Math.min(1.5, (Number(e.target.value) || 100) / 100)),
                    },
                  })
                }
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Aparecer tras (seg)</label>
              <input
                type="number"
                min={0}
                max={300}
                value={settings.autoDelaySec ?? 10}
                onChange={(e) =>
                  commitSettings({
                    ...settings,
                    autoDelaySec: Math.max(0, Math.min(300, Math.round(Number(e.target.value) || 0))),
                  })
                }
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Repetir cada (min)</label>
              <input
                type="number"
                min={0}
                max={120}
                value={settings.autoRepeatMin ?? 10}
                onChange={(e) =>
                  commitSettings({
                    ...settings,
                    autoRepeatMin: Math.max(0, Math.min(120, Math.round(Number(e.target.value) || 0))),
                  })
                }
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
              />
              <span className="block text-[10px] text-slate-500 mt-0.5">0 = solo al inicio</span>
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Margen X / Y (px)</label>
              <div className="flex gap-1.5">
                <input
                  type="number"
                  min={0}
                  max={1500}
                  title="Margen X (px)"
                  value={settings.lowerThird.offsetX ?? 56}
                  onChange={(e) =>
                    commitSettings({
                      ...settings,
                      lowerThird: {
                        ...settings.lowerThird,
                        offsetX: Math.max(0, Math.min(1500, Math.round(Number(e.target.value) || 0))),
                      },
                    })
                  }
                  className="w-1/2 bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                />
                <input
                  type="number"
                  min={0}
                  max={920}
                  title="Margen Y (px)"
                  value={settings.lowerThird.offsetY ?? 82}
                  onChange={(e) =>
                    commitSettings({
                      ...settings,
                      lowerThird: {
                        ...settings.lowerThird,
                        offsetY: Math.max(0, Math.min(920, Math.round(Number(e.target.value) || 0))),
                      },
                    })
                  }
                  className="w-1/2 bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1.5 text-xs text-white"
                />
              </div>
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={() =>
                commitSettings({
                  ...settings,
                  lowerThird: {
                    ...settings.lowerThird,
                    position: 'bottom-left',
                    offsetX: 56,
                    offsetY: settings.ticker.visible && settings.ticker.position !== 'top' ? 82 : 48,
                    scale: 1,
                  },
                })
              }
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-300"
            >
              Restablecer posición
            </button>
          </div>

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="button"
              onClick={() => handleTestLowerThird('now')}
              className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-xs font-medium text-amber-200 inline-flex items-center gap-1.5"
            >
              <Eye className="w-3.5 h-3.5" />
              Probar Estás viendo
            </button>
            <button
              type="button"
              onClick={() => handleTestLowerThird('music')}
              className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/50 text-xs font-medium text-emerald-200 inline-flex items-center gap-1.5"
            >
              <Eye className="w-3.5 h-3.5" />
              Espacio Musical
            </button>
            <button
              type="button"
              onClick={() => handleTestLowerThird('next')}
              className="px-3 py-1.5 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 border border-sky-500/50 text-xs font-medium text-sky-200 inline-flex items-center gap-1.5"
            >
              <Eye className="w-3.5 h-3.5" />
              A continuación
            </button>
            <button
              type="button"
              onClick={() => handleTestLowerThird('hide')}
              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-slate-300 inline-flex items-center gap-1.5"
            >
              <EyeOff className="w-3.5 h-3.5" />
              Ocultar
            </button>
          </div>
        </div>

        {/* 2. Clock + Weather */}
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-5">
          {/* Clock */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Clock className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-bold text-white">Reloj y Fecha</h3>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={settings.clock.visible}
                  onChange={(e) =>
                    commitSettings({
                      ...settings,
                      clock: { ...settings.clock, visible: e.target.checked },
                    })
                  }
                  className="accent-amber-500 w-4 h-4"
                />
                Mostrar
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Esquina (independiente)</label>
                <select
                  value={settings.clock.position}
                  onChange={(e) =>
                    commitSettings({
                      ...settings,
                      clock: { ...settings.clock, position: e.target.value as GraphicsPosition },
                    })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                >
                  {POSITION_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col justify-end gap-1.5 text-xs text-slate-300">
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={settings.clock.hour12}
                    onChange={(e) =>
                      commitSettings({
                        ...settings,
                        clock: { ...settings.clock, hour12: e.target.checked },
                      })
                    }
                    className="accent-amber-500"
                  />
                  Formato 12h (AM/PM)
                </label>
                <div className="flex items-center gap-4">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.clock.showDate}
                      onChange={(e) =>
                        commitSettings({
                          ...settings,
                          clock: { ...settings.clock, showDate: e.target.checked },
                        })
                      }
                      className="accent-amber-500"
                    />
                    Fecha
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.clock.showSeconds}
                      onChange={(e) =>
                        commitSettings({
                          ...settings,
                          clock: { ...settings.clock, showSeconds: e.target.checked },
                        })
                      }
                      className="accent-amber-500"
                    />
                    Segundos
                  </label>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2 items-end">
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">X (px)</label>
                <input
                  type="number"
                  min={0}
                  max={1500}
                  value={settings.clock.offsetX ?? 48}
                  onChange={(e) =>
                    commitSettings({
                      ...settings,
                      clock: {
                        ...settings.clock,
                        offsetX: Math.max(0, Math.min(1500, Math.round(Number(e.target.value) || 0))),
                      },
                    })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Y (px)</label>
                <input
                  type="number"
                  min={0}
                  max={920}
                  value={settings.clock.offsetY ?? 40}
                  onChange={(e) =>
                    commitSettings({
                      ...settings,
                      clock: {
                        ...settings.clock,
                        offsetY: Math.max(0, Math.min(920, Math.round(Number(e.target.value) || 0))),
                      },
                    })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Tamaño %</label>
                <input
                  type="number"
                  min={55}
                  max={160}
                  step={5}
                  value={Math.round((settings.clock.scale || 1) * 100)}
                  onChange={(e) =>
                    commitSettings({
                      ...settings,
                      clock: {
                        ...settings.clock,
                        scale: Math.max(0.55, Math.min(1.6, (Number(e.target.value) || 100) / 100)),
                      },
                    })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1 text-xs text-white"
                />
              </div>
              <button
                type="button"
                onClick={() =>
                  commitSettings({
                    ...settings,
                    clock: { ...settings.clock, position: 'top-right', offsetX: 48, offsetY: 40, scale: 1 },
                  })
                }
                className="px-2 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] text-slate-300"
              >
                Reset
              </button>
            </div>
          </div>

          <div className="border-t border-slate-800 pt-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CloudSun className="w-4 h-4 text-sky-400" />
                <h3 className="text-sm font-bold text-white">Clima Local en Vivo</h3>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleRefreshWeather(false)}
                  disabled={refreshingWeather || typeof settings.weather.lat !== 'number'}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[11px] font-medium text-sky-200 inline-flex items-center gap-1 disabled:opacity-50"
                  title="Actualizar clima ahora desde Open-Meteo"
                >
                  <RefreshCw className={`w-3 h-3 ${refreshingWeather ? 'animate-spin' : ''}`} />
                  Actualizar clima
                </button>
                <button
                  type="button"
                  onClick={() => handleToggleWeatherVisible(!settings.weather.visible)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition-colors ${
                    settings.weather.visible
                      ? 'bg-sky-500/20 border-sky-400 text-sky-100 hover:bg-sky-500/30'
                      : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
                  }`}
                >
                  {settings.weather.visible ? (
                    <>
                      <EyeOff className="w-3 h-3" />
                      Ocultar
                    </>
                  ) : (
                    <>
                      <Eye className="w-3 h-3" />
                      Mostrar
                    </>
                  )}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <input
                type="text"
                value={cityQuery}
                onChange={(e) => setCityQuery(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && void handleSearchCity()}
                placeholder="Buscar ciudad (ej. Bogotá, Ciudad de México, Madrid)..."
                className="flex-1 bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500"
              />
              <button
                type="button"
                onClick={() => void handleSearchCity()}
                disabled={searchingCity}
                className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-white inline-flex items-center gap-1.5"
              >
                <Search className="w-3.5 h-3.5" />
                {searchingCity ? '...' : 'Buscar'}
              </button>
              <select
                value={settings.weather.unit}
                onChange={(e) =>
                  commitSettings({
                    ...settings,
                    weather: { ...settings.weather, unit: e.target.value === 'F' ? 'F' : 'C' },
                  })
                }
                className="bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-2 text-xs text-white"
              >
                <option value="C">°C</option>
                <option value="F">°F</option>
              </select>
            </div>

            {cityResults.length > 0 && (
              <div className="bg-[#0B0F17] border border-slate-700 rounded-lg divide-y divide-slate-800 max-h-40 overflow-y-auto">
                {cityResults.map((c, idx) => (
                  <button
                    key={`${c.latitude}-${c.longitude}-${idx}`}
                    type="button"
                    onClick={() => handlePickCity(c)}
                    className="w-full text-left px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            )}

            {settings.weather.city && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2 text-[11px]">
                <span className="text-emerald-300">
                  Ciudad activa: <strong>{settings.weather.city}</strong>
                  {liveWeather
                    ? ` · ${Math.round(liveWeather.temp)}°${settings.weather.unit} (${weatherLabelEs(liveWeather.code)})`
                    : ' · consultando en línea...'}
                </span>
                <span className="text-slate-400">
                  {liveWeather
                    ? `Actualizado ${new Date(liveWeather.fetchedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · auto cada 10 min`
                    : 'Auto-actualización cada 10 min'}
                </span>
              </div>
            )}

            <div className="grid grid-cols-5 gap-2 items-end pt-1">
              <div className="col-span-2">
                <label className="block text-[10px] text-slate-400 mb-1">Esquina (independiente)</label>
                <select
                  value={settings.weather.position}
                  onChange={(e) =>
                    commitSettings({
                      ...settings,
                      weather: { ...settings.weather, position: e.target.value as GraphicsPosition },
                    })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1 text-xs text-white"
                >
                  {POSITION_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">X (px)</label>
                <input
                  type="number"
                  min={0}
                  max={1500}
                  value={settings.weather.offsetX ?? 250}
                  onChange={(e) =>
                    commitSettings({
                      ...settings,
                      weather: {
                        ...settings.weather,
                        offsetX: Math.max(0, Math.min(1500, Math.round(Number(e.target.value) || 0))),
                      },
                    })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Y (px)</label>
                <input
                  type="number"
                  min={0}
                  max={920}
                  value={settings.weather.offsetY ?? 40}
                  onChange={(e) =>
                    commitSettings({
                      ...settings,
                      weather: {
                        ...settings.weather,
                        offsetY: Math.max(0, Math.min(920, Math.round(Number(e.target.value) || 0))),
                      },
                    })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1 text-xs text-white"
                />
              </div>
              <div>
                <label className="block text-[10px] text-slate-400 mb-1">Tam. %</label>
                <input
                  type="number"
                  min={55}
                  max={160}
                  step={5}
                  value={Math.round((settings.weather.scale || 1) * 100)}
                  onChange={(e) =>
                    commitSettings({
                      ...settings,
                      weather: {
                        ...settings.weather,
                        scale: Math.max(0.55, Math.min(1.6, (Number(e.target.value) || 100) / 100)),
                      },
                    })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-1 text-xs text-white"
                />
              </div>
            </div>

            <div className="space-y-1.5 pt-1">
              <span className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Probar animación en vista previa (no cambia el clima real)
              </span>
              <div className="flex flex-wrap gap-1.5">
                {WEATHER_PREVIEW_OPTIONS.map((opt) => {
                  const active = previewWeatherCode === opt.code;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setPreviewWeatherCode(opt.code)}
                      className={`px-2 py-1 rounded text-[11px] border transition-colors ${
                        active
                          ? 'bg-sky-500/25 border-sky-400 text-sky-100'
                          : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 3. Catholic RSS News Ticker */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Newspaper className="w-4 h-4 text-amber-400" />
            <h3 className="text-sm font-bold text-white">Cintillo / Ticker de Noticias Católicas</h3>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.ticker.visible}
              onChange={(e) =>
                commitSettings({
                  ...settings,
                  ticker: { ...settings.ticker, visible: e.target.checked },
                })
              }
              className="accent-amber-500 w-4 h-4"
            />
            Mostrar cintillo
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="md:col-span-2">
            <label className="block text-[11px] text-slate-400 mb-1">Texto de etiqueta</label>
            <input
              type="text"
              maxLength={24}
              value={settings.ticker.badge}
              onChange={(e) =>
                commitSettings({
                  ...settings,
                  ticker: { ...settings.ticker, badge: e.target.value },
                })
              }
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Ubicación</label>
            <select
              value={settings.ticker.position || 'bottom'}
              onChange={(e) =>
                commitSettings({
                  ...settings,
                  ticker: {
                    ...settings.ticker,
                    position: e.target.value === 'top' ? 'top' : 'bottom',
                  },
                })
              }
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"
            >
              <option value="bottom">Abajo</option>
              <option value="top">Arriba</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">Margen vertical (px)</label>
            <input
              type="number"
              min={0}
              max={320}
              value={settings.ticker.offsetY ?? 0}
              onChange={(e) =>
                commitSettings({
                  ...settings,
                  ticker: {
                    ...settings.ticker,
                    offsetY: Math.max(0, Math.min(320, Math.round(Number(e.target.value) || 0))),
                  },
                })
              }
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"
            />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4">
          <div className="hidden" />
          <div>
            <label className="block text-[11px] text-slate-400 mb-1">
              Velocidad de desplazamiento ({settings.ticker.speedSec}s por vuelta)
            </label>
            <input
              type="range"
              min={25}
              max={150}
              step={5}
              value={settings.ticker.speedSec}
              onChange={(e) =>
                commitSettings({
                  ...settings,
                  ticker: { ...settings.ticker, speedSec: Number(e.target.value) },
                })
              }
              className="w-full accent-amber-500 mt-1.5"
            />
          </div>
        </div>

        {/* Unified RSS Feed List (default + custom, all selectable & deletable) */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Fuentes RSS ({settings.ticker.feeds.length} activas de {settings.feedLibrary.length}) — clic para activar/desactivar
            </p>
            {CATHOLIC_RSS_PRESETS.some(
              (preset) => !settings.feedLibrary.some((f) => f.url === preset.url)
            ) && (
              <button
                type="button"
                onClick={handleRestorePresetFeeds}
                className="text-[11px] text-amber-300 hover:text-amber-200 underline"
              >
                Restaurar sugeridas
              </button>
            )}
          </div>
          {settings.feedLibrary.length === 0 ? (
            <div className="bg-[#0B0F17] border border-dashed border-slate-800 rounded-lg p-3 text-xs text-slate-500">
              No hay fuentes RSS en la lista. Agrega una abajo o restaura las sugeridas.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {settings.feedLibrary.map((item) => {
                const active = settings.ticker.feeds.includes(item.url);
                return (
                  <div
                    key={item.id}
                    className={`flex items-start justify-between gap-2 p-2.5 rounded-lg border transition-colors ${
                      active
                        ? 'bg-amber-500/15 border-amber-500/60 text-amber-100'
                        : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleToggleFeed(item.url)}
                      className="flex-1 min-w-0 text-left"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold truncate">{item.name}</span>
                        <span
                          className={`text-[10px] font-semibold shrink-0 ${
                            active ? 'text-amber-300' : 'text-slate-500'
                          }`}
                        >
                          {active ? 'ACTIVO' : 'INACTIVO'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {item.description || item.url}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteFeed(item.url)}
                      className="p-1 text-slate-500 hover:text-rose-400 shrink-0"
                      title={`Eliminar ${item.name}`}
                      aria-label={`Eliminar ${item.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Add Custom RSS Feed */}
        <div className="space-y-2">
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Agregar nueva fuente RSS (se agrega y activa automáticamente)
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              maxLength={40}
              value={customFeedName}
              onChange={(e) => setCustomFeedName(e.target.value)}
              placeholder="Nombre (opcional, ej. Diócesis)"
              className="sm:w-52 bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500"
            />
            <input
              type="url"
              value={customFeedUrl}
              onChange={(e) => setCustomFeedUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddCustomFeed()}
              placeholder="https://tusitio.com/feed.xml"
              className="flex-1 bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500"
            />
            <button
              type="button"
              onClick={handleAddCustomFeed}
              className="px-3 py-2 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-xs font-semibold text-amber-200 inline-flex items-center justify-center gap-1 shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              Agregar y activar
            </button>
          </div>
        </div>

        {/* Custom Fixed Announcements */}
        <div className="space-y-2 border-t border-slate-800 pt-4">
          <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Avisos fijos del canal (se muestran junto con las noticias)
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              maxLength={200}
              value={customMsg}
              onChange={(e) => setCustomMsg(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleAddCustomMsg()}
              placeholder="Ej. Santa Misa todos los domingos a las 10:00 AM"
              className="flex-1 bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white placeholder-slate-500"
            />
            <button
              type="button"
              onClick={handleAddCustomMsg}
              className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-medium text-white inline-flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              Añadir
            </button>
          </div>
          {settings.ticker.customMessages.length > 0 && (
            <div className="space-y-1">
              {settings.ticker.customMessages.map((msg, idx) => (
                <div
                  key={`${msg}-${idx}`}
                  className="flex items-center justify-between gap-2 bg-[#0B0F17] border border-slate-800 rounded px-2.5 py-1.5 text-xs text-slate-200"
                >
                  <span className="truncate">{msg}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveCustomMsg(idx)}
                    className="text-rose-400 hover:text-rose-300 shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
