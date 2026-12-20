import React, { useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCode2,
  FolderDown,
  Globe,
  Image as ImageIcon,
  Plus,
  RotateCcw,
  Send,
  Subtitles,
  Trash2,
} from 'lucide-react';
import {
  CustomOverlayTitle,
  CustomTitlePosition,
  GraphicsLiveSnapshot,
  OverlayGraphicsConfig,
  VmixConfig,
} from '../types/broadcast';
import { buildOverlayUrl, getOverlayApiBaseUrl } from '../utils/graphicsConfig';
import { generateId } from '../utils/timecode';
import {
  buildCustomXamlTitle,
  buildNativeXamlTitle,
  downloadDataUrl,
  downloadTextFile,
  getPngFilename,
  getXamlFilename,
  renderOverlayPngDataUrl,
} from '../utils/vmixNativeAssets';

interface GraphicsTickerViewProps {
  config: OverlayGraphicsConfig;
  snapshot: GraphicsLiveSnapshot;
  vmixConfig: VmixConfig;
  autoNowTitle?: string;
  autoNowSubtitle?: string;
  autoNextTitle?: string;
  autoNextSubtitle?: string;
  autoNextStartTime?: string;
  onChangeConfig: (next: OverlayGraphicsConfig) => void;
  onToggleNowLive: (visible?: boolean) => void;
  onToggleNextLive: (visible?: boolean) => void;
  onPushVmixNowNextText: () => Promise<void>;
  onToggleCustomTitle?: (id: string, visible?: boolean) => void;
  onPushCustomTitle?: (item: CustomOverlayTitle) => Promise<void>;
}

const OVERLAY_CHANNELS = [1, 2, 3, 4, 5, 6, 7, 8];

function hexToRgba(hex: string, alpha: number): string {
  const m = (hex || '').trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return `rgba(11, 18, 32, ${alpha})`;
  const r = parseInt(m[1].slice(0, 2), 16);
  const g = parseInt(m[1].slice(2, 4), 16);
  const b = parseInt(m[1].slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const GraphicsTickerView: React.FC<GraphicsTickerViewProps> = ({
  config,
  snapshot,
  vmixConfig,
  autoNowTitle,
  autoNowSubtitle,
  autoNextTitle,
  autoNextSubtitle,
  autoNextStartTime,
  onChangeConfig,
  onToggleNowLive,
  onToggleNextLive,
  onPushVmixNowNextText,
  onToggleCustomTitle,
  onPushCustomTitle,
}) => {
  const [routeTab, setRouteTab] = useState<'xaml' | 'png' | 'browser'>('xaml');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [syncingText, setSyncingText] = useState(false);

  const patch = (partial: Partial<OverlayGraphicsConfig>) => {
    onChangeConfig({ ...config, ...partial });
  };

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((k) => (k === key ? null : k)), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  const saveAssetToLocalBridge = async (
    endpoint: string,
    body: Record<string, unknown>,
    fallbackDownload: () => void,
    label: string
  ) => {
    setSavedNotice(null);
    const base = getOverlayApiBaseUrl(vmixConfig);
    try {
      const res = await fetch(`${base}${endpoint}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const data = (await res.json()) as { filePath?: string };
        setSavedNotice(`${label} guardado en: ${data.filePath || base}`);
        return;
      }
    } catch {
      // Fall back to direct browser download
    }
    fallbackDownload();
    setSavedNotice(`${label} descargado. Cárgalo en vMix como Title / Image Input.`);
  };

  const handleExportXaml = (mode: 'now' | 'next') => {
    const filename = getXamlFilename(mode);
    const content = buildNativeXamlTitle(mode, config, snapshot);
    void saveAssetToLocalBridge(
      `/api/graphics/save-xaml/${mode}`,
      { filename, content },
      () => downloadTextFile(filename, content, 'application/xml;charset=utf-8'),
      filename
    );
  };

  const handleExportPng = (mode: 'now' | 'next' | 'all') => {
    const filename = getPngFilename(mode);
    const dataUrl = renderOverlayPngDataUrl(mode, config, snapshot);
    if (!dataUrl) return;
    void saveAssetToLocalBridge(
      `/api/graphics/save-png/${mode}`,
      { filename, dataUrl },
      () => downloadDataUrl(filename, dataUrl),
      filename
    );
  };

  const handleSyncTextNow = async () => {
    setSyncingText(true);
    try {
      await onPushVmixNowNextText();
      setSavedNotice('Textos de "Estás viendo" y "A continuación" enviados a vMix.');
    } finally {
      setSyncingText(false);
    }
  };

  const customTitles = config.customTitles || [];

  const handleAddCustomTitle = () => {
    const usedChannels = new Set([
      config.nowPlayingOverlayChannel,
      config.upNextOverlayChannel,
      ...customTitles.map((t) => t.overlayChannel),
    ]);
    const freeChannel = [6, 7, 8, 3, 4, 5].find((c) => !usedChannels.has(c)) || 6;
    const newItem: CustomOverlayTitle = {
      id: generateId('ttl'),
      badge: 'TRANSMISIÓN ESPECIAL',
      title: 'Título personalizado',
      subtitle: 'Edita este texto a voluntad',
      overlayChannel: freeChannel,
      inputNumber: 0,
      vmixTitleField: 'Label.Text',
      vmixProgramField: 'Program.Text',
      vmixSubtitleField: 'Subtitle.Text',
      accentColor: '#38BDF8',
      position: 'bottom-left',
      visible: false,
    };
    patch({ customTitles: [...customTitles, newItem] });
    setSavedNotice('Nuevo título personalizado agregado. Edítalo abajo y enciéndelo cuando lo necesites.');
  };

  const handleUpdateCustomTitle = (id: string, partial: Partial<CustomOverlayTitle>) => {
    patch({
      customTitles: customTitles.map((t) => (t.id === id ? { ...t, ...partial } : t)),
    });
  };

  const handleDeleteCustomTitle = (id: string) => {
    patch({
      customTitles: customTitles.filter((t) => t.id !== id),
    });
  };

  const handleExportCustomXaml = (item: CustomOverlayTitle, idx: number) => {
    const safeSlug = (item.badge || `titulo_${idx + 1}`)
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 24);
    const filename = `CanalFlow_${safeSlug || `Titulo${idx + 1}`}.xaml`;
    const content = buildCustomXamlTitle(item, config);
    void saveAssetToLocalBridge(
      `/api/graphics/save-xaml/custom_${idx + 1}`,
      { filename, content },
      () => downloadTextFile(filename, content, 'application/xml;charset=utf-8'),
      filename
    );
  };

  const urlNow = buildOverlayUrl('now', vmixConfig, config.overlayKeyMode);
  const urlNext = buildOverlayUrl('next', vmixConfig, config.overlayKeyMode);
  const urlAll = buildOverlayUrl('all', vmixConfig, config.overlayKeyMode);

  const stationPrefix =
    config.showStationBadge && snapshot.stationName
      ? `${snapshot.stationName.split('·')[0].trim()} · `
      : '';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="pb-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-white flex items-center gap-2">
            <Subtitles className="w-5 h-5 text-amber-400" />
            Rótulos en Pantalla (Estás viendo y A continuación)
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Configura los rótulos automáticos de programa actual y próximo para vMix HD (canales 1–8 disponibles; 1 y 2 quedan reservados para tu Logo y Títulos en vivo).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onToggleNowLive()}
            className={`px-3 py-2 rounded-lg text-xs font-semibold border flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              snapshot.nowVisible
                ? 'bg-amber-600/20 border-amber-500 text-amber-200'
                : 'bg-[#111827] border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            {snapshot.nowVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            Estás viendo C{config.nowPlayingOverlayChannel}: {snapshot.nowVisible ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            onClick={() => onToggleNextLive()}
            className={`px-3 py-2 rounded-lg text-xs font-semibold border flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              snapshot.nextVisible
                ? 'bg-emerald-600/20 border-emerald-500 text-emerald-200'
                : 'bg-[#111827] border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            {snapshot.nextVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            A continuación C{config.upNextOverlayChannel}: {snapshot.nextVisible ? 'ON' : 'OFF'}
          </button>

          <button
            type="button"
            disabled={syncingText}
            onClick={() => void handleSyncTextNow()}
            className="px-3.5 py-2 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg whitespace-nowrap"
          >
            {syncingText ? 'Enviando...' : 'Actualizar Textos en vMix'}
          </button>
        </div>
      </div>

      {savedNotice && (
        <div className="bg-emerald-950/30 border border-emerald-700/60 rounded-lg px-4 py-2.5 text-xs text-emerald-200 flex items-center justify-between gap-2">
          <span>{savedNotice}</span>
          <button
            type="button"
            onClick={() => setSavedNotice(null)}
            className="text-emerald-300 hover:text-white underline"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* 16:9 Live Preview */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between text-xs">
          <span className="font-semibold text-white">Vista Previa 16:9 (1920×1080)</span>
          <span className="text-slate-400 font-mono">
            {snapshot.isAdBreak
              ? 'Corte publicitario activo · Los rótulos se ocultan automáticamente'
              : snapshot.isOnAir
              ? 'Emisión al aire'
              : 'En espera (mostrando vista previa de ejemplo)'}
          </span>
        </div>

        <div className="relative aspect-video w-full rounded-lg overflow-hidden border border-slate-700/80 bg-gradient-to-br from-slate-900 via-slate-950 to-slate-900">
          {/* Checkerboard subtle backdrop indicating transparency */}
          <div
            className="absolute inset-0 opacity-20"
            style={{
              backgroundImage:
                'linear-gradient(45deg, #1e293b 25%, transparent 25%), linear-gradient(-45deg, #1e293b 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #1e293b 75%), linear-gradient(-45deg, transparent 75%, #1e293b 75%)',
              backgroundSize: '28px 28px',
              backgroundPosition: '0 0, 0 14px, 14px -14px, -14px 0px',
            }}
          />

          {/* Now Playing Preview Card */}
          <div
            className={`absolute left-[4%] bottom-[8%] max-w-[46%] flex items-stretch rounded-lg overflow-hidden border border-white/15 shadow-2xl transition-opacity duration-300 ${
              snapshot.isAdBreak ? 'opacity-25' : snapshot.nowVisible ? 'opacity-100' : 'opacity-55'
            }`}
            style={{ backgroundColor: hexToRgba(config.bgColor, 0.92) }}
          >
            <div className="w-1.5 shrink-0" style={{ backgroundColor: config.accentColor }} />
            <div className="px-4 py-2.5 min-w-0">
              <div
                className="text-[10px] font-extrabold tracking-[0.18em] uppercase truncate"
                style={{ color: config.accentColor }}
              >
                {stationPrefix}
                {config.nowPlayingLabel || 'ESTÁS VIENDO'}
              </div>
              <div
                className="text-sm sm:text-base font-extrabold leading-tight truncate mt-0.5"
                style={{ color: config.textColor }}
              >
                {snapshot.nowTitle || snapshot.stationName || 'Santa Misa Diaria'}
              </div>
              {snapshot.nowSubtitle && (
                <div className="text-[11px] text-slate-300 truncate">{snapshot.nowSubtitle}</div>
              )}
            </div>
          </div>

          {/* Up Next Preview Card */}
          <div
            className={`absolute right-[4%] bottom-[8%] max-w-[44%] flex items-stretch rounded-lg overflow-hidden border border-white/15 shadow-2xl transition-opacity duration-300 ${
              snapshot.isAdBreak ? 'opacity-25' : snapshot.nextVisible ? 'opacity-100' : 'opacity-55'
            }`}
            style={{ backgroundColor: hexToRgba(config.bgColor, 0.92) }}
          >
            <div className="w-1.5 shrink-0 bg-emerald-500" />
            <div className="px-4 py-2.5 min-w-0">
              <div className="text-[10px] font-extrabold tracking-[0.18em] uppercase text-emerald-400 flex items-center justify-between gap-3">
                <span className="truncate">{config.upNextLabel || 'A CONTINUACIÓN'}</span>
                <span className="font-mono text-[10px] text-white bg-white/15 px-1.5 py-0.5 rounded shrink-0">
                  {(snapshot.nextStartTime || '12:00').slice(0, 5)}
                </span>
              </div>
              <div
                className="text-sm sm:text-base font-extrabold leading-tight truncate mt-0.5"
                style={{ color: config.textColor }}
              >
                {snapshot.nextTitle || 'Santo Rosario'}
              </div>
              {snapshot.nextSubtitle && (
                <div className="text-[11px] text-slate-300 truncate">{snapshot.nextSubtitle}</div>
              )}
            </div>
          </div>

          {/* Custom Extra Titles Preview */}
          {!snapshot.isAdBreak &&
            customTitles
              .filter((ct) => ct.visible && (ct.title.trim() || ct.badge.trim()))
              .map((ct) => {
                const posClass =
                  ct.position === 'bottom-right'
                    ? 'right-[4%] bottom-[26%]'
                    : ct.position === 'top-left'
                      ? 'left-[4%] top-[8%]'
                      : ct.position === 'top-right'
                        ? 'right-[4%] top-[8%]'
                        : 'left-[4%] bottom-[26%]';
                return (
                  <div
                    key={ct.id}
                    className={`absolute ${posClass} max-w-[42%] flex items-stretch rounded-lg overflow-hidden border border-white/15 shadow-2xl`}
                    style={{ backgroundColor: hexToRgba(config.bgColor, 0.92) }}
                  >
                    <div
                      className="w-1.5 shrink-0"
                      style={{ backgroundColor: ct.accentColor || config.accentColor }}
                    />
                    <div className="px-3.5 py-2 min-w-0">
                      {ct.badge && (
                        <div
                          className="text-[10px] font-extrabold tracking-[0.18em] uppercase truncate"
                          style={{ color: ct.accentColor || config.accentColor }}
                        >
                          {ct.badge}
                        </div>
                      )}
                      {ct.title && (
                        <div
                          className="text-sm font-extrabold leading-tight truncate mt-0.5"
                          style={{ color: config.textColor }}
                        >
                          {ct.title}
                        </div>
                      )}
                      {ct.subtitle && (
                        <div className="text-[11px] text-slate-300 truncate">{ct.subtitle}</div>
                      )}
                    </div>
                  </div>
                );
              })}
        </div>
      </div>

      {/* Two Column Settings: Estás viendo & A continuación */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Estás viendo */}
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h2 className="font-display text-sm font-semibold text-amber-300">
              1. Rótulo “Estás viendo”
            </h2>
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.nowPlayingAutoShow}
                onChange={(e) => patch({ nowPlayingAutoShow: e.target.checked })}
                className="accent-amber-500"
              />
              Mostrar automático
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Canal Overlay vMix (1–8)</label>
              <select
                value={config.nowPlayingOverlayChannel}
                onChange={(e) => patch({ nowPlayingOverlayChannel: Number(e.target.value) })}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
              >
                {OVERLAY_CHANNELS.map((ch) => (
                  <option key={ch} value={ch}>
                    Overlay {ch} {ch <= 2 ? '(Logo/Vivo)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">N.º Input vMix (opcional)</label>
              <input
                type="number"
                min={0}
                max={200}
                value={config.nowPlayingOverlayInputNumber}
                onChange={(e) =>
                  patch({ nowPlayingOverlayInputNumber: Math.max(0, Number(e.target.value) || 0) })
                }
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-slate-400 block">Etiqueta superior</label>
            <input
              type="text"
              value={config.nowPlayingLabel}
              onChange={(e) => patch({ nowPlayingLabel: e.target.value })}
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#0B0F17]/70 border border-slate-800/80 rounded-lg p-3">
            <div className="space-y-1 sm:col-span-2 flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-amber-300">
                Texto personalizado (opcional — deja vacío para automático)
              </span>
              {(config.nowPlayingCustomTitle || config.nowPlayingCustomSubtitle) && (
                <button
                  type="button"
                  onClick={() =>
                    patch({ nowPlayingCustomTitle: '', nowPlayingCustomSubtitle: '' })
                  }
                  className="inline-flex items-center gap-1 text-[10px] text-slate-300 hover:text-white underline whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  Volver a automático
                </button>
              )}
            </div>
            <div className="space-y-1">
              <label className="text-[10px] text-slate-400 block">Título principal</label>
              <input
                type="text"
                value={config.nowPlayingCustomTitle || ''}
                onChange={(e) => patch({ nowPlayingCustomTitle: e.target.value })}
                placeholder={`Auto: ${autoNowTitle || snapshot.stationName || 'En emisión'}`}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] text-slate-400 block">Subtítulo</label>
              <input
                type="text"
                value={config.nowPlayingCustomSubtitle || ''}
                onChange={(e) => patch({ nowPlayingCustomSubtitle: e.target.value })}
                placeholder={`Auto: ${autoNowSubtitle || 'Programación regular'}`}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">
                Duración en pantalla (seg, 0 = fijo)
              </label>
              <input
                type="number"
                min={0}
                max={300}
                value={config.nowPlayingDurationSec}
                onChange={(e) =>
                  patch({ nowPlayingDurationSec: Math.max(0, Number(e.target.value) || 0) })
                }
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">
                Repetir cada (min, 0 = solo inicio)
              </label>
              <input
                type="number"
                min={0}
                max={180}
                value={config.nowPlayingRepeatMin}
                onChange={(e) =>
                  patch({ nowPlayingRepeatMin: Math.max(0, Number(e.target.value) || 0) })
                }
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-800/80">
            <div className="space-y-1">
              <label className="text-[10px] text-slate-500 block">Campo GT/XAML Título</label>
              <input
                type="text"
                value={config.nowPlayingVmixTitleField}
                onChange={(e) => patch({ nowPlayingVmixTitleField: e.target.value })}
                className="w-full bg-[#0B0F17] border border-slate-800 rounded px-2.5 py-1.5 text-[11px] font-mono text-slate-300"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] text-slate-500 block">Campo GT/XAML Programa</label>
              <input
                type="text"
                value={config.nowPlayingVmixProgramField}
                onChange={(e) => patch({ nowPlayingVmixProgramField: e.target.value })}
                className="w-full bg-[#0B0F17] border border-slate-800 rounded px-2.5 py-1.5 text-[11px] font-mono text-slate-300"
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-500">
            Durante cortes publicitarios este rótulo se oculta de inmediato y se reinicia al regresar al programa.
          </p>
        </div>

        {/* A continuación */}
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h2 className="font-display text-sm font-semibold text-emerald-300">
              2. Rótulo “A continuación”
            </h2>
            <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.upNextAutoShow}
                onChange={(e) => patch({ upNextAutoShow: e.target.checked })}
                className="accent-emerald-500"
              />
              Mostrar automático
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Canal Overlay vMix (1–8)</label>
              <select
                value={config.upNextOverlayChannel}
                onChange={(e) => patch({ upNextOverlayChannel: Number(e.target.value) })}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white font-mono"
              >
                {OVERLAY_CHANNELS.map((ch) => (
                  <option key={ch} value={ch}>
                    Overlay {ch} {ch <= 2 ? '(Logo/Vivo)' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">N.º Input vMix (opcional)</label>
              <input
                type="number"
                min={0}
                max={200}
                value={config.upNextOverlayInputNumber}
                onChange={(e) =>
                  patch({ upNextOverlayInputNumber: Math.max(0, Number(e.target.value) || 0) })
                }
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label className="text-[11px] text-slate-400 block">Etiqueta superior</label>
            <input
              type="text"
              value={config.upNextLabel}
              onChange={(e) => patch({ upNextLabel: e.target.value })}
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 bg-[#0B0F17]/70 border border-slate-800/80 rounded-lg p-3">
            <div className="sm:col-span-3 flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-emerald-300">
                Texto personalizado (opcional — deja vacío para automático)
              </span>
              {(config.upNextCustomTitle ||
                config.upNextCustomSubtitle ||
                config.upNextCustomTime) && (
                <button
                  type="button"
                  onClick={() =>
                    patch({
                      upNextCustomTitle: '',
                      upNextCustomSubtitle: '',
                      upNextCustomTime: '',
                    })
                  }
                  className="inline-flex items-center gap-1 text-[10px] text-slate-300 hover:text-white underline whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  Volver a automático
                </button>
              )}
            </div>
            <div className="space-y-1 sm:col-span-2">
              <label className="text-[10px] text-slate-400 block">Próximo título</label>
              <input
                type="text"
                value={config.upNextCustomTitle || ''}
                onChange={(e) => patch({ upNextCustomTitle: e.target.value })}
                placeholder={`Auto: ${autoNextTitle || 'Próximo programa'}`}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] text-slate-400 block">Hora (HH:MM)</label>
              <input
                type="text"
                value={config.upNextCustomTime || ''}
                onChange={(e) => patch({ upNextCustomTime: e.target.value })}
                placeholder={autoNextStartTime ? autoNextStartTime.slice(0, 5) : '12:00'}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
              />
            </div>
            <div className="space-y-1 sm:col-span-3">
              <label className="text-[10px] text-slate-400 block">Subtítulo</label>
              <input
                type="text"
                value={config.upNextCustomSubtitle || ''}
                onChange={(e) => patch({ upNextCustomSubtitle: e.target.value })}
                placeholder={`Auto: ${autoNextSubtitle || 'Próximo programa'}`}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">
                Anticipación antes del final (seg)
              </label>
              <input
                type="number"
                min={10}
                max={600}
                value={config.upNextLeadSec}
                onChange={(e) =>
                  patch({ upNextLeadSec: Math.max(10, Number(e.target.value) || 90) })
                }
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">
                Duración en pantalla (seg)
              </label>
              <input
                type="number"
                min={5}
                max={180}
                value={config.upNextDurationSec}
                onChange={(e) =>
                  patch({ upNextDurationSec: Math.max(5, Number(e.target.value) || 15) })
                }
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2 pt-1 border-t border-slate-800/80">
            <div className="space-y-1">
              <label className="text-[10px] text-slate-500 block">Campo Título</label>
              <input
                type="text"
                value={config.upNextVmixTitleField}
                onChange={(e) => patch({ upNextVmixTitleField: e.target.value })}
                className="w-full bg-[#0B0F17] border border-slate-800 rounded px-2 py-1.5 text-[11px] font-mono text-slate-300"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] text-slate-500 block">Campo Programa</label>
              <input
                type="text"
                value={config.upNextVmixProgramField}
                onChange={(e) => patch({ upNextVmixProgramField: e.target.value })}
                className="w-full bg-[#0B0F17] border border-slate-800 rounded px-2 py-1.5 text-[11px] font-mono text-slate-300"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[10px] text-slate-500 block">Campo Hora</label>
              <input
                type="text"
                value={config.upNextVmixTimeField}
                onChange={(e) => patch({ upNextVmixTimeField: e.target.value })}
                className="w-full bg-[#0B0F17] border border-slate-800 rounded px-2 py-1.5 text-[11px] font-mono text-slate-300"
              />
            </div>
          </div>
        </div>
      </div>

      {/* 3. Custom Extra Titles */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-sky-300">
              3. Títulos Adicionales Personalizados ({customTitles.length})
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Agrega tantos rótulos extra como necesites (avisos parroquiales, eventos en vivo, horarios de misa, cintillos especiales).
            </p>
          </div>
          <button
            type="button"
            onClick={handleAddCustomTitle}
            className="px-3.5 py-2 bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Agregar título
          </button>
        </div>

        {customTitles.length === 0 ? (
          <div className="text-center py-6 border border-dashed border-slate-700 rounded-lg text-xs text-slate-500">
            Aún no has agregado títulos adicionales. Haz clic en <strong className="text-sky-300">“+ Agregar título”</strong> para crear uno nuevo.
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {customTitles.map((item, idx) => (
              <div
                key={item.id}
                className={`bg-[#0B0F17] border rounded-xl p-4 space-y-3 text-xs ${
                  item.visible ? 'border-sky-500/70' : 'border-slate-800'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: item.accentColor || config.accentColor }}
                    />
                    <span className="font-semibold text-white truncate">
                      {item.badge || `Título #${idx + 1}`}
                    </span>
                    <span className="font-mono text-[10px] text-slate-400">
                      C{item.overlayChannel}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        if (onToggleCustomTitle) {
                          onToggleCustomTitle(item.id);
                        } else {
                          handleUpdateCustomTitle(item.id, { visible: !item.visible });
                        }
                      }}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold border flex items-center gap-1 ${
                        item.visible
                          ? 'bg-sky-600/25 border-sky-500 text-sky-200'
                          : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                      }`}
                    >
                      {item.visible ? (
                        <Eye className="w-3 h-3" />
                      ) : (
                        <EyeOff className="w-3 h-3" />
                      )}
                      {item.visible ? 'ON' : 'OFF'}
                    </button>
                    {onPushCustomTitle && item.inputNumber > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          void onPushCustomTitle(item);
                          setSavedNotice(`Texto enviado a vMix Input #${item.inputNumber}.`);
                        }}
                        title="Actualizar texto en vMix"
                        className="p-1.5 bg-slate-800 hover:bg-amber-600 text-slate-200 hover:text-white rounded-md"
                      >
                        <Send className="w-3.5 h-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleExportCustomXaml(item, idx)}
                      title="Exportar plantilla .XAML para vMix"
                      className="p-1.5 bg-slate-800 hover:bg-emerald-600 text-slate-200 hover:text-white rounded-md"
                    >
                      <FolderDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteCustomTitle(item.id)}
                      title="Eliminar título"
                      className="p-1.5 text-slate-500 hover:text-red-400 rounded-md"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-400 block">Etiqueta superior</label>
                    <input
                      type="text"
                      value={item.badge}
                      onChange={(e) => handleUpdateCustomTitle(item.id, { badge: e.target.value })}
                      className="w-full bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-400 block">Posición en pantalla</label>
                    <select
                      value={item.position}
                      onChange={(e) =>
                        handleUpdateCustomTitle(item.id, {
                          position: e.target.value as CustomTitlePosition,
                        })
                      }
                      className="w-full bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-white"
                    >
                      <option value="bottom-left">Abajo izquierda</option>
                      <option value="bottom-right">Abajo derecha</option>
                      <option value="top-left">Arriba izquierda</option>
                      <option value="top-right">Arriba derecha</option>
                    </select>
                  </div>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-slate-400 block">Título principal</label>
                  <input
                    type="text"
                    value={item.title}
                    onChange={(e) => handleUpdateCustomTitle(item.id, { title: e.target.value })}
                    className="w-full bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-white font-medium"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] text-slate-400 block">Subtítulo (opcional)</label>
                  <input
                    type="text"
                    value={item.subtitle}
                    onChange={(e) => handleUpdateCustomTitle(item.id, { subtitle: e.target.value })}
                    className="w-full bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-white"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-400 block">Overlay (1–8)</label>
                    <select
                      value={item.overlayChannel}
                      onChange={(e) =>
                        handleUpdateCustomTitle(item.id, {
                          overlayChannel: Number(e.target.value),
                        })
                      }
                      className="w-full bg-[#111827] border border-slate-700 rounded px-2 py-1.5 font-mono text-white"
                    >
                      {OVERLAY_CHANNELS.map((ch) => (
                        <option key={ch} value={ch}>
                          C{ch}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-400 block">Input vMix</label>
                    <input
                      type="number"
                      min={0}
                      max={200}
                      value={item.inputNumber}
                      onChange={(e) =>
                        handleUpdateCustomTitle(item.id, {
                          inputNumber: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full bg-[#111827] border border-slate-700 rounded px-2 py-1.5 font-mono text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-400 block">Color</label>
                    <input
                      type="color"
                      value={item.accentColor || '#38BDF8'}
                      onChange={(e) =>
                        handleUpdateCustomTitle(item.id, { accentColor: e.target.value })
                      }
                      className="w-full h-[30px] bg-transparent border border-slate-700 rounded cursor-pointer"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-1 border-t border-slate-800/80">
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-500 block">Campo Etiqueta</label>
                    <input
                      type="text"
                      value={item.vmixTitleField}
                      onChange={(e) =>
                        handleUpdateCustomTitle(item.id, { vmixTitleField: e.target.value })
                      }
                      className="w-full bg-[#111827] border border-slate-800 rounded px-2 py-1 text-[10px] font-mono text-slate-300"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-500 block">Campo Título</label>
                    <input
                      type="text"
                      value={item.vmixProgramField}
                      onChange={(e) =>
                        handleUpdateCustomTitle(item.id, { vmixProgramField: e.target.value })
                      }
                      className="w-full bg-[#111827] border border-slate-800 rounded px-2 py-1 text-[10px] font-mono text-slate-300"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-500 block">Campo Subtítulo</label>
                    <input
                      type="text"
                      value={item.vmixSubtitleField || ''}
                      onChange={(e) =>
                        handleUpdateCustomTitle(item.id, { vmixSubtitleField: e.target.value })
                      }
                      className="w-full bg-[#111827] border border-slate-800 rounded px-2 py-1 text-[10px] font-mono text-slate-300"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Shared Visual Colors */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-wrap items-end gap-5">
        <div className="space-y-1">
          <label className="text-[11px] text-slate-400 block">Fondo de tarjeta</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={config.bgColor}
              onChange={(e) => patch({ bgColor: e.target.value })}
              className="w-9 h-8 bg-transparent border border-slate-700 rounded cursor-pointer"
            />
            <span className="text-xs font-mono text-slate-300">{config.bgColor}</span>
          </div>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] text-slate-400 block">Color de acento</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={config.accentColor}
              onChange={(e) => patch({ accentColor: e.target.value })}
              className="w-9 h-8 bg-transparent border border-slate-700 rounded cursor-pointer"
            />
            <span className="text-xs font-mono text-slate-300">{config.accentColor}</span>
          </div>
        </div>
        <div className="space-y-1">
          <label className="text-[11px] text-slate-400 block">Color de texto</label>
          <div className="flex items-center gap-2">
            <input
              type="color"
              value={config.textColor}
              onChange={(e) => patch({ textColor: e.target.value })}
              className="w-9 h-8 bg-transparent border border-slate-700 rounded cursor-pointer"
            />
            <span className="text-xs font-mono text-slate-300">{config.textColor}</span>
          </div>
        </div>
        <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer pb-1.5">
          <input
            type="checkbox"
            checked={config.showStationBadge}
            onChange={(e) => patch({ showStationBadge: e.target.checked })}
            className="accent-amber-500"
          />
          Incluir nombre del canal en “Estás viendo”
        </label>
      </div>

      {/* vMix Delivery Routes: XAML / PNG / Browser */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="px-5 py-3 border-b border-slate-800 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setRouteTab('xaml')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
              routeTab === 'xaml'
                ? 'bg-amber-600 text-white'
                : 'text-slate-400 hover:text-white hover:bg-slate-800'
            }`}
          >
            <FileCode2 className="w-3.5 h-3.5" />
            Título Nativo XAML (Recomendado)
          </button>
          <button
            type="button"
            onClick={() => setRouteTab('png')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
              routeTab === 'png'
                ? 'bg-amber-600 text-white'
                : 'text-slate-400 hover:text-white hover:bg-slate-800'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            Imagen PNG Transparente
          </button>
          <button
            type="button"
            onClick={() => setRouteTab('browser')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ${
              routeTab === 'browser'
                ? 'bg-amber-600 text-white'
                : 'text-slate-400 hover:text-white hover:bg-slate-800'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            Web Browser Input
          </button>
        </div>

        <div className="p-5 text-xs space-y-4">
          {routeTab === 'xaml' && (
            <div className="space-y-3">
              <p className="text-slate-300">
                Exporta las dos plantillas <strong className="text-white">.xaml</strong> con fondo transparente nativo para vMix HD 30.0.0.44. Agrégalas en vMix con <em>Add Input → Title/XAML → Browse</em>.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => handleExportXaml('now')}
                  className="px-4 py-3 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded-lg flex items-center justify-between text-left"
                >
                  <div>
                    <div className="font-semibold text-amber-300">CanalFlow_EstasViendo.xaml</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      Campos: Label.Text · Program.Text · Subtitle.Text
                    </div>
                  </div>
                  <FolderDown className="w-4 h-4 text-amber-400 shrink-0" />
                </button>
                <button
                  type="button"
                  onClick={() => handleExportXaml('next')}
                  className="px-4 py-3 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded-lg flex items-center justify-between text-left"
                >
                  <div>
                    <div className="font-semibold text-emerald-300">CanalFlow_AContinuacion.xaml</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      Campos: Label.Text · Program.Text · Time.Text
                    </div>
                  </div>
                  <FolderDown className="w-4 h-4 text-emerald-400 shrink-0" />
                </button>
              </div>
            </div>
          )}

          {routeTab === 'png' && (
            <div className="space-y-3">
              <p className="text-slate-300">
                Genera imágenes 1920×1080 RGBA con transparencia real listas para cargar como <em>Image Input</em> en vMix.
              </p>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() => handleExportPng('now')}
                  className="px-4 py-3 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded-lg flex items-center justify-between"
                >
                  <span className="font-semibold text-amber-300">PNG Estás viendo</span>
                  <Download className="w-4 h-4 text-amber-400" />
                </button>
                <button
                  type="button"
                  onClick={() => handleExportPng('next')}
                  className="px-4 py-3 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded-lg flex items-center justify-between"
                >
                  <span className="font-semibold text-emerald-300">PNG A continuación</span>
                  <Download className="w-4 h-4 text-emerald-400" />
                </button>
                <button
                  type="button"
                  onClick={() => handleExportPng('all')}
                  className="px-4 py-3 bg-[#0B0F17] hover:bg-slate-800 border border-slate-700 rounded-lg flex items-center justify-between"
                >
                  <span className="font-semibold text-white">PNG Combinado</span>
                  <Download className="w-4 h-4 text-slate-300" />
                </button>
              </div>
            </div>
          )}

          {routeTab === 'browser' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-slate-400">Fondo para Chroma Key:</span>
                {(['transparent', 'green', 'blue'] as const).map((km) => (
                  <button
                    key={km}
                    type="button"
                    onClick={() => patch({ overlayKeyMode: km })}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium border ${
                      (config.overlayKeyMode || 'transparent') === km
                        ? 'bg-amber-600/30 border-amber-500 text-amber-200'
                        : 'bg-[#0B0F17] border-slate-700 text-slate-400'
                    }`}
                  >
                    {km === 'transparent' ? 'Transparente' : km === 'green' ? 'Verde (#00FF00)' : 'Azul (#0000FF)'}
                  </button>
                ))}
              </div>

              {[
                { key: 'now', label: 'Estás viendo', url: urlNow },
                { key: 'next', label: 'A continuación', url: urlNext },
                { key: 'all', label: 'Ambos (Todo en 1)', url: urlAll },
              ].map((row) => (
                <div
                  key={row.key}
                  className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] text-slate-400">{row.label}</div>
                    <div className="font-mono text-xs text-amber-300 truncate">{row.url}</div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopy(row.key, row.url)}
                      className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded flex items-center gap-1"
                    >
                      {copiedKey === row.key ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {copiedKey === row.key ? 'Copiado' : 'Copiar'}
                    </button>
                    <a
                      href={row.url}
                      target="_blank"
                      rel="noreferrer"
                      className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded flex items-center gap-1"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Probar
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
