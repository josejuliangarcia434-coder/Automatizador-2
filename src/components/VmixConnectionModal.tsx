import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Download, PlugZap, Power, ShieldAlert, Upload, X } from 'lucide-react';
import { VmixConfig, VmixConnectionMode, VmixTransitionType } from '../types/broadcast';
import {
  generateVmixBridgeScript,
  generateWindowsStartupBat,
  VmixStatusResponse,
} from '../utils/vmixApi';
import {
  loadLocalBroadcastPrefs,
  LocalBroadcastPrefs,
  saveLocalBroadcastPrefs,
} from '../utils/operatorPrefs';

import type { SaveVmixConfigResult } from '../hooks/useBroadcastStore';

interface DesktopAutoLaunchState {
  ok?: boolean;
  enabled: boolean;
  isPackaged?: boolean;
  isPortable?: boolean;
  exePath?: string;
  method?: 'registry' | 'startup_shortcut' | 'none';
  error?: string;
}

interface VmixConnectionModalProps {
  open: boolean;
  onClose: () => void;
  stationName: string;
  onUpdateStationName: (name: string) => Promise<void>;
  config: VmixConfig;
  status: VmixStatusResponse;
  onSaveConfig: (cfg: VmixConfig) => Promise<SaveVmixConfigResult>;
  onTestConnection: () => Promise<VmixStatusResponse>;
  onExportBackup: () => string;
  onImportBackup: (rawJson: string) => Promise<{ ok: boolean; message: string }>;
}

function parseNumericDraft(raw: string, fallback: number): number {
  if (raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) ? n : fallback;
}

export const VmixConnectionModal: React.FC<VmixConnectionModalProps> = ({
  open,
  onClose,
  stationName,
  onUpdateStationName,
  config,
  status,
  onSaveConfig,
  onTestConnection,
  onExportBackup,
  onImportBackup,
}) => {
  const [draft, setDraft] = useState<VmixConfig>(config);
  const [channelNameDraft, setChannelNameDraft] = useState(stationName);
  const [audioPrefs, setAudioPrefs] = useState<LocalBroadcastPrefs>(() => loadLocalBroadcastPrefs());
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testResult, setTestResult] = useState<VmixStatusResponse | null>(null);
  const [saveNotice, setSaveNotice] = useState<{ kind: 'error' | 'warning' | 'ok'; text: string } | null>(null);
  const [autoLaunchInfo, setAutoLaunchInfo] = useState<DesktopAutoLaunchState | null>(null);
  const [backupNotice, setBackupNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const wasOpenRef = useRef(false);
  const autoLaunchTouchedRef = useRef(false);

  const desktopBridge = (
    window as unknown as {
      canalflowDesktop?: {
        isDesktop?: boolean;
        getAutoLaunch?: () => Promise<DesktopAutoLaunchState>;
        setAutoLaunch?: (enabled: boolean) => Promise<DesktopAutoLaunchState>;
      };
    }
  ).canalflowDesktop;
  const isDesktopApp = Boolean(desktopBridge?.isDesktop);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      autoLaunchTouchedRef.current = false;
      setDraft(config);
      setChannelNameDraft(stationName);
      setAudioPrefs(loadLocalBroadcastPrefs());
      setTestResult(null);
      setSaveNotice(null);
      setBackupNotice(null);
      if (desktopBridge?.getAutoLaunch) {
        void desktopBridge.getAutoLaunch().then((res) => {
          setAutoLaunchInfo(res);
          if (!autoLaunchTouchedRef.current) {
            setDraft((prev) => ({ ...prev, autoStartWithWindows: Boolean(res.enabled) }));
          }
        });
      }
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
    }
  }, [config, desktopBridge, open, stationName]);

  if (!open) return null;

  const handleDownloadBridge = () => {
    const script = generateVmixBridgeScript();
    const blob = new Blob([script], { type: 'text/javascript;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'vmix-bridge.mjs';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadStartupBat = () => {
    const bat = generateWindowsStartupBat(window.location.origin);
    const blob = new Blob([bat], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'iniciar-canalflow.bat';
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    const json = onExportBackup();
    const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `canalflow-respaldo-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    setBackupNotice({ ok: true, text: 'Respaldo completo descargado en JSON.' });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const res = await onImportBackup(text);
    setBackupNotice({ ok: res.ok, text: res.message });
  };

  const buildSanitizedDraft = (): VmixConfig => {
    const cleanHost = draft.host.trim() || '127.0.0.1';
    const cleanPort = Math.max(1, Math.min(65535, Math.round(Number(draft.port) || 8088)));
    const cleanTransitionMs = Math.max(0, Math.min(5000, Math.round(Number(draft.transitionMs) || 0)));
    const cleanAdInput = Math.max(1, Math.min(200, Math.round(Number(draft.adInputNumber) || 4)));
    const cleanOverlayCh = Math.max(1, Math.min(8, Math.round(Number(draft.overlayChannel) || 1)));
    const cleanOverlayInp = Math.max(1, Math.min(200, Math.round(Number(draft.overlayInputNumber) || 5)));
    const cleanPollMs = Math.max(500, Math.min(10000, Math.round(Number(draft.pollIntervalMs) || 1000)));
    const cleanPreroll = Math.max(0, Math.min(15, Math.round(Number(draft.autoResumePrerollSec) || 0)));
    const cleanPreload = Math.max(5, Math.min(60, Math.round(Number(draft.preloadLeadSec ?? 12) || 12)));
    const cleanEmergencyInp = Math.max(1, Math.min(200, Math.round(Number(draft.emergencyInputNumber ?? 6) || 6)));
    const rawTime = (draft.dailyRefreshTime || '21:05').trim();
    const cleanRefreshTime = /^\d{1,2}:\d{2}(:\d{2})?$/.test(rawTime) ? rawTime : '21:05';

    return {
      ...draft,
      host: cleanHost,
      port: cleanPort,
      bridgeUrl: (draft.bridgeUrl || '').trim(),
      transitionMs: cleanTransitionMs,
      adInputNumber: cleanAdInput,
      overlayChannel: cleanOverlayCh,
      overlayInputNumber: cleanOverlayInp,
      pollIntervalMs: cleanPollMs,
      autoResumePrerollSec: cleanPreroll,
      preloadLeadSec: cleanPreload,
      emergencyInputNumber: cleanEmergencyInp,
      emergencyFilePath: (draft.emergencyFilePath || '').trim().slice(0, 300),
      dailyRefreshTime: cleanRefreshTime,
    };
  };

  const handleSave = async () => {
    setSaving(true);
    setSaveNotice(null);
    const warnings: string[] = [];
    const sanitized = buildSanitizedDraft();
    setDraft(sanitized);

    try {
      saveLocalBroadcastPrefs(audioPrefs);

      let effectiveDraft = sanitized;
      if (desktopBridge?.setAutoLaunch) {
        const autoRes = await desktopBridge.setAutoLaunch(Boolean(sanitized.autoStartWithWindows));
        setAutoLaunchInfo(autoRes);
        if (!autoRes.ok) {
          warnings.push(
            autoRes.error || 'No se pudo actualizar el inicio automático en Windows.'
          );
          effectiveDraft = { ...sanitized, autoStartWithWindows: Boolean(autoRes.enabled) };
          setDraft(effectiveDraft);
        }
      }

      const saveRes = await onSaveConfig(effectiveDraft);
      if (!saveRes.ok) {
        warnings.push(
          saveRes.error
            ? `Guardado solo en esta PC (sin sincronizar en la nube): ${saveRes.error}`
            : 'Guardado solo en esta PC (sin sincronizar en la nube).'
        );
      }

      if (channelNameDraft.trim() && channelNameDraft.trim() !== stationName) {
        try {
          await onUpdateStationName(channelNameDraft.trim());
        } catch (err) {
          warnings.push(
            err instanceof Error
              ? `No se pudo guardar el nombre del canal en la nube: ${err.message}`
              : 'No se pudo guardar el nombre del canal en la nube.'
          );
        }
      }

      if (warnings.length > 0) {
        setSaveNotice({ kind: 'warning', text: warnings.join(' · ') });
        return;
      }

      onClose();
    } catch (err) {
      setSaveNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudieron guardar los cambios.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setSaveNotice(null);
    try {
      const sanitized = buildSanitizedDraft();
      setDraft(sanitized);
      const saveRes = await onSaveConfig(sanitized);
      if (!saveRes.ok && saveRes.error) {
        setSaveNotice({
          kind: 'warning',
          text: `Probando con configuración local (falló nube: ${saveRes.error})`,
        });
      }
      const res = await onTestConnection();
      setTestResult(res);
    } catch (err) {
      setSaveNotice({
        kind: 'error',
        text: err instanceof Error ? err.message : 'No se pudo probar la conexión con vMix.',
      });
    } finally {
      setTesting(false);
    }
  };

  const activeStatus = testResult || status;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="bg-[#111827] border border-slate-700/80 rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-5">
        <div className="flex items-center justify-between pb-3 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <PlugZap className="w-5 h-5 text-amber-400" />
            <h2 className="font-display text-lg font-semibold text-white">
              Conexión y Control vMix PC
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar configuración vMix"
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Channel Identity */}
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-300 block">
            Nombre Propio del Canal / Emisora
          </label>
          <input
            type="text"
            maxLength={80}
            value={channelNameDraft}
            onChange={(e) => setChannelNameDraft(e.target.value)}
            placeholder="Ej. Visión TV Canal 12 HD"
            className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-amber-500"
          />
        </div>

        {/* Mode Selector */}
        <div className="space-y-2">
          <label className="text-xs font-medium text-slate-300 block">
            Modo de Operación
          </label>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {(
              [
                {
                  id: 'simulator',
                  title: 'Simulador Virtual',
                  desc: 'Prueba horarios y cortes sin PC vMix conectada',
                },
                {
                  id: 'bridge',
                  title: 'Puente Local PC (Recomendado)',
                  desc: 'Conecta vía vmix-bridge.mjs evitando bloqueos HTTPS',
                },
                {
                  id: 'direct',
                  title: 'HTTP Directo LAN',
                  desc: 'Llamada directa a http://IP:8088/api/',
                },
              ] as { id: VmixConnectionMode; title: string; desc: string }[]
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, connectionMode: m.id }))}
                className={`p-3 rounded-lg border text-left transition-colors ${
                  draft.connectionMode === m.id
                    ? 'bg-amber-950/30 border-amber-500/70 text-white'
                    : 'bg-[#0B0F17] border-slate-800 text-slate-300 hover:border-slate-700'
                }`}
              >
                <div className="text-xs font-semibold">{m.title}</div>
                <div className="text-[11px] text-slate-400 mt-1">{m.desc}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Network Fields */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2 space-y-1.5">
            <label className="text-xs font-medium text-slate-300 block">
              IP / Host de vMix
            </label>
            <input
              type="text"
              value={draft.host}
              onChange={(e) => setDraft((prev) => ({ ...prev, host: e.target.value }))}
              placeholder="127.0.0.1 o 192.168.1.50"
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white font-mono focus:outline-none focus:border-amber-500"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300 block">
              Puerto Web Controller
            </label>
            <input
              type="number"
              min={1}
              max={65535}
              value={draft.port}
              onChange={(e) =>
                setDraft((prev) => ({ ...prev, port: parseNumericDraft(e.target.value, prev.port) }))
              }
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm text-white font-mono focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        {draft.connectionMode === 'bridge' && (
          <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-white">
                  Puente Local Node.js para Windows/Mac
                </div>
                <div className="text-xs text-slate-400 mt-0.5">
                  Descarga el archivo y ejecútalo en la PC donde corre vMix con:{' '}
                  <code className="font-mono text-amber-300">node vmix-bridge.mjs</code>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDownloadBridge}
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium rounded-lg flex items-center gap-2 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-amber-400" />
                Descargar vmix-bridge.mjs
              </button>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">URL del Puente</label>
              <input
                type="text"
                value={draft.bridgeUrl}
                onChange={(e) => setDraft((prev) => ({ ...prev, bridgeUrl: e.target.value }))}
                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200"
              />
            </div>
          </div>
        )}

        {/* Playout & Transition Settings */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="space-y-1">
            <label className="text-xs text-slate-300 block">Transición</label>
            <select
              value={draft.defaultTransition}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  defaultTransition: e.target.value as VmixTransitionType,
                }))
              }
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            >
              <option value="Fade">Fade</option>
              <option value="Cut">Cut</option>
              <option value="Merge">Merge</option>
              <option value="Wipe">Wipe</option>
            </select>
          </div>
          <div className="space-y-1">
            <label className="text-xs text-slate-300 block">Duración (ms)</label>
            <input
              type="number"
              min={0}
              max={5000}
              value={draft.transitionMs}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  transitionMs: parseNumericDraft(e.target.value, prev.transitionMs),
                }))
              }
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-slate-300 block">Input Tanda Ads</label>
            <input
              type="number"
              min={1}
              max={200}
              value={draft.adInputNumber}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  adInputNumber: parseNumericDraft(e.target.value, prev.adInputNumber),
                }))
              }
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs text-slate-300 block">Retorno Pre-roll (s)</label>
            <input
              type="number"
              min={0}
              max={15}
              value={draft.autoResumePrerollSec}
              onChange={(e) =>
                setDraft((prev) => ({
                  ...prev,
                  autoResumePrerollSec: parseNumericDraft(e.target.value, prev.autoResumePrerollSec),
                }))
              }
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
          </div>
        </div>

        {/* 24/7 Automation Controls: Auto-Load, Overlays & XML Polling */}
        <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="text-xs font-semibold text-white">
            Automatización Avanzada 24/7
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Canal Overlay Logo</label>
              <select
                value={draft.overlayChannel}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, overlayChannel: Number(e.target.value) || 1 }))
                }
                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
              >
                <option value={1}>Overlay 1 (Logo del canal)</option>
                <option value={2}>Overlay 2 (Títulos / En vivo)</option>
                <option value={3}>Overlay 3 (Disponible)</option>
                <option value={4}>Overlay 4 (Disponible)</option>
                <option value={5}>Overlay 5 (Disponible)</option>
                <option value={6}>Overlay 6 (Disponible)</option>
                <option value={7}>Overlay 7 (Disponible)</option>
                <option value={8}>Overlay 8 (Disponible)</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Input del Logo / Bug</label>
              <input
                type="number"
                min={1}
                max={200}
                value={draft.overlayInputNumber}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    overlayInputNumber: parseNumericDraft(e.target.value, prev.overlayInputNumber),
                  }))
                }
                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Sincronía XML (ms)</label>
              <input
                type="number"
                min={500}
                max={10000}
                step={250}
                value={draft.pollIntervalMs}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    pollIntervalMs: parseNumericDraft(e.target.value, prev.pollIntervalMs),
                  }))
                }
                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1 text-xs text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.autoLoadInputs}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, autoLoadInputs: e.target.checked }))
                }
                className="accent-amber-500"
              />
              Cargar archivos y tandas automáticamente en vMix (AddInput / ListAdd)
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.autoRemovePreviousInput}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, autoRemovePreviousInput: e.target.checked }))
                }
                className="accent-amber-500"
              />
              Eliminar video anterior de vMix al entrar el nuevo (RemoveInput)
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.enableOverlays}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, enableOverlays: e.target.checked }))
                }
                className="accent-amber-500"
              />
              Mostrar Overlay en programas y ocultarlo en publicidad
            </label>
            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.autoRefreshDailyVideos}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, autoRefreshDailyVideos: e.target.checked }))
                  }
                  className="accent-amber-500"
                />
                Jalar videos diarios después de:
              </label>
              <input
                type="time"
                value={draft.dailyRefreshTime || '21:05'}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, dailyRefreshTime: e.target.value }))
                }
                className="bg-[#111827] border border-slate-700 rounded px-2 py-1 text-xs font-mono text-white"
              />
            </div>
          </div>
        </div>

        {/* Resilience, Preload, Audio & Emergency Slate */}
        <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-white">
            <ShieldAlert className="w-4 h-4 text-amber-400" />
            Estabilidad Cero Fallas, Audio y Cortinilla de Emergencia
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.enablePreloadPreview ?? true}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, enablePreloadPreview: e.target.checked }))
                }
                className="accent-amber-500"
              />
              Pre-cargar siguiente video en Preview
            </label>
            <div className="flex items-center gap-2">
              <span className="text-slate-400">Anticipación:</span>
              <input
                type="number"
                min={5}
                max={60}
                value={draft.preloadLeadSec ?? 12}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    preloadLeadSec: parseNumericDraft(e.target.value, prev.preloadLeadSec ?? 12),
                  }))
                }
                className="w-16 bg-[#111827] border border-slate-700 rounded px-2 py-1 text-xs font-mono text-white"
              />
              <span className="text-slate-400">seg</span>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.useVmixEndOfFileTrigger ?? true}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, useVmixEndOfFileTrigger: e.target.checked }))
                }
                className="accent-amber-500"
              />
              Cambio exacto por fin real de frame en vMix
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={draft.forceAudioOn ?? true}
                onChange={(e) => setDraft((prev) => ({ ...prev, forceAudioOn: e.target.checked }))}
                className="accent-amber-500"
              />
              Activar audio automático (AudioOn) al entrar
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer sm:col-span-2">
              <input
                type="checkbox"
                checked={draft.autoFallbackToEmergency ?? true}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, autoFallbackToEmergency: e.target.checked }))
                }
                className="accent-amber-500"
              />
              Mandar cortinilla en bucle automáticamente si falla un video o termina la escaleta
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Input Emergencia</label>
              <input
                type="number"
                min={1}
                max={200}
                value={draft.emergencyInputNumber ?? 6}
                onChange={(e) =>
                  setDraft((prev) => ({
                    ...prev,
                    emergencyInputNumber: parseNumericDraft(
                      e.target.value,
                      prev.emergencyInputNumber ?? 6
                    ),
                  }))
                }
                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white"
              />
            </div>
            <div className="sm:col-span-2 space-y-1">
              <label className="text-[11px] text-slate-400 block">Archivo Cortinilla (opcional si el input no existe)</label>
              <input
                type="text"
                maxLength={300}
                value={draft.emergencyFilePath || ''}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, emergencyFilePath: e.target.value }))
                }
                placeholder="C:\vMixMedia\Cortinillas\Loop_Canal.mp4"
                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-slate-200"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-800/70">
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Vol. Programas (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={audioPrefs.defaultAudioVolume}
                onChange={(e) =>
                  setAudioPrefs((p) => ({ ...p, defaultAudioVolume: Math.max(0, Math.min(100, Number(e.target.value) || 0)) }))
                }
                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Vol. Publicidad (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={audioPrefs.adAudioVolume}
                onChange={(e) =>
                  setAudioPrefs((p) => ({ ...p, adAudioVolume: Math.max(0, Math.min(100, Number(e.target.value) || 0)) }))
                }
                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[11px] text-slate-400 block">Vol. Señal EN VIVO (%)</label>
              <input
                type="number"
                min={0}
                max={100}
                value={audioPrefs.liveAudioVolume}
                onChange={(e) =>
                  setAudioPrefs((p) => ({ ...p, liveAudioVolume: Math.max(0, Math.min(100, Number(e.target.value) || 0)) }))
                }
                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white"
              />
            </div>
          </div>
        </div>

        {/* Auto-Start with Windows & Auto-Play When vMix Opens */}
        <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-white">
              <Power className="w-4 h-4 text-emerald-400" />
              Inicio Automático al Encender la PC
            </div>
            {!isDesktopApp && (
              <button
                type="button"
                onClick={handleDownloadStartupBat}
                className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium rounded-md flex items-center gap-1.5 whitespace-nowrap"
              >
                <Download className="w-3 h-3 text-emerald-400" />
                Descargar script .bat de inicio
              </button>
            )}
          </div>
          <div className="space-y-2 text-xs text-slate-300">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(draft.autoStartWithWindows)}
                onChange={(e) => {
                  autoLaunchTouchedRef.current = true;
                  const checked = e.target.checked;
                  setDraft((prev) => ({ ...prev, autoStartWithWindows: checked }));
                }}
                className="accent-emerald-500"
              />
              {isDesktopApp
                ? 'Abrir CanalFlow automáticamente al encender Windows'
                : 'Recordar inicio automático (en navegador coloca el archivo .bat + vmix-bridge.mjs en shell:startup)'}
            </label>
            {isDesktopApp && autoLaunchInfo && (
              <div className="pl-6 text-[11px] text-slate-400 space-y-0.5">
                {autoLaunchInfo.isPackaged === false ? (
                  <div className="text-amber-300">
                    Estás en modo desarrollo: el inicio automático se activa desde el programa compilado (.exe).
                  </div>
                ) : autoLaunchInfo.enabled ? (
                  <div className="text-emerald-400">
                    Estado real en Windows: Activo ({autoLaunchInfo.method === 'startup_shortcut' ? 'carpeta Inicio / shell:startup' : 'registro de inicio de Windows'}).
                  </div>
                ) : (
                  <div>Estado real en Windows: Desactivado.</div>
                )}
                {autoLaunchInfo.isPortable && (
                  <div className="text-amber-300/90">
                    Versión portable detectada: no muevas ni borres el archivo .exe después de activar el inicio automático.
                  </div>
                )}
              </div>
            )}
            <label className="inline-flex items-center gap-2 cursor-pointer block">
              <input
                type="checkbox"
                checked={Boolean(draft.autoStartBroadcastOnBoot)}
                onChange={(e) =>
                  setDraft((prev) => ({ ...prev, autoStartBroadcastOnBoot: e.target.checked }))
                }
                className="accent-emerald-500"
              />
              Al detectar vMix abierto, entrar de lleno con la programación de hoy en la hora actual
            </label>
          </div>
        </div>

        {/* Full Channel Backup JSON */}
        <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <div className="font-semibold text-white">Respaldo Total del Canal (JSON)</div>
            <div className="text-[11px] text-slate-400">
              {backupNotice ? (
                <span className={backupNotice.ok ? 'text-emerald-400' : 'text-red-400'}>
                  {backupNotice.text}
                </span>
              ) : (
                'Guarda o restaura categorías, series, listas, tandas, escaletas y configuración vMix'
              )}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleExportJson}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5 text-amber-400" />
              Exportar
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-md font-medium flex items-center gap-1.5 whitespace-nowrap"
            >
              <Upload className="w-3.5 h-3.5 text-sky-400" />
              Importar
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => void handleImportFile(e)}
            />
          </div>
        </div>

        {/* Status Feedback */}
        <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-4 py-3 flex items-center justify-between gap-4 text-xs">
          <div className="flex items-center gap-2">
            <CheckCircle2
              className={`w-4 h-4 shrink-0 ${
                activeStatus.connected ? 'text-emerald-400' : 'text-amber-400'
              }`}
            />
            <span className="text-slate-200">
              {activeStatus.connected
                ? `Conectado: ${activeStatus.version || 'vMix'} (${activeStatus.inputs.length} inputs detectados)`
                : activeStatus.error || 'Listo para probar conexión'}
            </span>
          </div>
          <button
            type="button"
            onClick={handleTest}
            disabled={testing}
            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md font-medium whitespace-nowrap"
          >
            {testing ? 'Probando...' : 'Probar Conexión'}
          </button>
        </div>

        {saveNotice && (
          <div
            className={`rounded-lg px-4 py-3 text-xs border ${
              saveNotice.kind === 'error'
                ? 'bg-red-950/50 border-red-700/80 text-red-200'
                : saveNotice.kind === 'warning'
                ? 'bg-amber-950/50 border-amber-700/80 text-amber-200'
                : 'bg-emerald-950/50 border-emerald-700/80 text-emerald-200'
            }`}
          >
            {saveNotice.text}
          </div>
        )}

        <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-300 hover:text-white"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={() => void handleSave()}
            disabled={saving}
            className="px-4 py-2 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
          >
            {saving ? 'Guardando...' : 'Guardar Configuración'}
          </button>
        </div>
      </div>
    </div>
  );
};
