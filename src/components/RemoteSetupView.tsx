import React, { useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  Check,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Copy,
  RefreshCw,
  Smartphone,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { RemoteHostLogEntry } from '../hooks/useRemoteControl';

interface PushCloudResult {
  ok: boolean;
  uploadedDocs: number;
  deletedStaleDocs: number;
  error?: string;
}

interface RemoteSetupViewProps {
  isCloudActive: boolean;
  userUid?: string | null;
  userEmail?: string | null;
  userDisplayName?: string | null;
  enabled: boolean;
  onToggleEnabled: (next: boolean) => void;
  lastPublishedAt: number | null;
  hostError: string | null;
  recentLogs: RemoteHostLogEntry[];
  onPublishNow: () => void;
  onSignIn: () => void;
  localOnlyMode?: boolean;
  cloudPendingPush?: boolean;
  onPushLocalToCloud?: () => Promise<PushCloudResult>;
  onReloadFromCloud?: () => Promise<boolean>;
  onDisableCloudMode?: () => void;
}

const REMOTE_URL_PREF_KEY = 'canalflow_remote_public_url_v1';
const DEFAULT_PUBLIC_REMOTE_BASE = 'https://ais-pre-yproiiacrbuhgrzv4zjusp-268813769593.us-east1.run.app/';

function getDefaultRemoteUrl(): string {
  try {
    const saved = localStorage.getItem(REMOTE_URL_PREF_KEY);
    if (saved && /^https?:\/\//i.test(saved.trim())) {
      return saved.trim();
    }
  } catch {
    // Ignore
  }
  if (typeof window === 'undefined') {
    return `${DEFAULT_PUBLIC_REMOTE_BASE}?remote=1`;
  }
  const host = window.location.hostname;
  const isLocal =
    window.location.protocol === 'file:' ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0';
  if (isLocal) {
    return `${DEFAULT_PUBLIC_REMOTE_BASE}?remote=1`;
  }
  const base = window.location.origin + window.location.pathname;
  return `${base}?remote=1`;
}

export const RemoteSetupView: React.FC<RemoteSetupViewProps> = ({
  isCloudActive,
  userUid,
  userEmail,
  userDisplayName,
  enabled,
  onToggleEnabled,
  lastPublishedAt,
  hostError,
  recentLogs,
  onPublishNow,
  onSignIn,
  localOnlyMode = false,
  cloudPendingPush = false,
  onPushLocalToCloud,
  onReloadFromCloud,
  onDisableCloudMode,
}) => {
  const [copied, setCopied] = useState(false);
  const [remoteUrl, setRemoteUrl] = useState<string>(() => getDefaultRemoteUrl());
  const [editingUrl, setEditingUrl] = useState(false);
  const [urlDraft, setUrlDraft] = useState(remoteUrl);
  const [syncActionBusy, setSyncActionBusy] = useState<'push' | 'pull' | null>(null);
  const [syncActionFeedback, setSyncActionFeedback] = useState<{
    tone: 'ok' | 'error';
    message: string;
  } | null>(null);

  const handlePushLocal = async () => {
    if (!onPushLocalToCloud || syncActionBusy) return;
    setSyncActionBusy('push');
    setSyncActionFeedback(null);
    try {
      const res = await onPushLocalToCloud();
      if (res.ok) {
        onPublishNow();
        setSyncActionFeedback({
          tone: 'ok',
          message: `PC subida al móvil: ${res.uploadedDocs} registros enviados y ${res.deletedStaleDocs} antiguos eliminados en la nube. Recarga la página en tu celular.`,
        });
      } else {
        setSyncActionFeedback({
          tone: 'error',
          message: res.error || 'No se pudo subir la versión local a la nube.',
        });
      }
    } catch (err) {
      setSyncActionFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Error inesperado al subir a la nube.',
      });
    } finally {
      setSyncActionBusy(null);
    }
  };

  const handlePullCloud = async () => {
    if (!onReloadFromCloud || syncActionBusy) return;
    setSyncActionBusy('pull');
    setSyncActionFeedback(null);
    try {
      const ok = await onReloadFromCloud();
      if (ok) {
        setSyncActionFeedback({
          tone: 'ok',
          message: 'Datos actualizados desde la nube hacia esta PC.',
        });
      } else {
        setSyncActionFeedback({
          tone: 'error',
          message: 'No se pudo descargar la copia de la nube.',
        });
      }
    } catch (err) {
      setSyncActionFeedback({
        tone: 'error',
        message: err instanceof Error ? err.message : 'Error inesperado al descargar de la nube.',
      });
    } finally {
      setSyncActionBusy(null);
    }
  };

  const effectiveRemoteUrl = useMemo(() => {
    const cleanBase = remoteUrl.trim();
    if (!cleanBase || !userUid || !isCloudActive) return cleanBase;
    try {
      const parsed = new URL(cleanBase);
      parsed.searchParams.set('remote', '1');
      parsed.searchParams.set('pair', userUid.slice(0, 12));
      return parsed.toString();
    } catch {
      return cleanBase;
    }
  }, [isCloudActive, remoteUrl, userUid]);

  const isLocalDetected = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const host = window.location.hostname;
    return (
      window.location.protocol === 'file:' ||
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0'
    );
  }, []);

  const handleSaveUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = urlDraft.trim();
    if (!/^https?:\/\//i.test(cleaned)) return;
    const normalized = cleaned.includes('remote=1')
      ? cleaned
      : `${cleaned}${cleaned.includes('?') ? '&' : '?'}remote=1`;
    setRemoteUrl(normalized);
    setUrlDraft(normalized);
    try {
      localStorage.setItem(REMOTE_URL_PREF_KEY, normalized);
    } catch {
      // Ignore
    }
    setEditingUrl(false);
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(effectiveRemoteUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const lastPubStr = lastPublishedAt
    ? new Date(lastPublishedAt).toLocaleTimeString('es-ES')
    : 'Aún sin publicar';

  return (
    <div className="space-y-6 max-w-4xl">
      <div className="pb-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-white flex items-center gap-2.5">
            <Smartphone className="w-5 h-5 text-amber-400" />
            Control Remoto Móvil
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Supervisa la emisión y envía órdenes a vMix desde cualquier teléfono por internet usando tu misma cuenta Google.
          </p>
        </div>

        <label className="inline-flex items-center gap-2.5 px-3.5 py-2 rounded-lg bg-[#111827] border border-slate-700 text-xs font-medium text-slate-200 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onToggleEnabled(e.target.checked)}
            className="accent-emerald-500 rounded"
          />
          Escuchar órdenes en esta PC
        </label>
      </div>

      {isCloudActive && (
        <div
          className={`rounded-xl px-4 py-3.5 space-y-3 text-xs border ${
            cloudPendingPush
              ? 'bg-amber-950/25 border-amber-500/40'
              : 'bg-[#101218] border-white/[0.07]'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1 min-w-0 flex-1">
              <div className="text-slate-100 font-medium">
                {cloudPendingPush
                  ? 'Tu versión local de la PC está protegida y lista para enviarse al móvil'
                  : `Nube activa para Control Móvil (${userEmail || userDisplayName || 'Cuenta Google'})`}
              </div>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                {cloudPendingPush
                  ? 'No se sobrescribió tu PC con datos antiguos de la nube. Pulsa "Subir mi PC al móvil" para reemplazar la nube con lo que ves ahora mismo en esta computadora.'
                  : 'Si hiciste cambios en modo local o el celular todavía muestra horarios viejos, reemplaza la nube con la copia real de esta PC.'}
              </p>
            </div>
            {onDisableCloudMode && (
              <button
                type="button"
                onClick={onDisableCloudMode}
                className="px-3 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.1] border border-white/[0.1] text-slate-200 font-medium whitespace-nowrap shrink-0"
              >
                Volver a modo 100% local
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onPushLocalToCloud && (
              <button
                type="button"
                disabled={syncActionBusy !== null}
                onClick={() => void handlePushLocal()}
                className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <CloudUpload className="w-3.5 h-3.5" />
                {syncActionBusy === 'push'
                  ? 'Subiendo PC al móvil...'
                  : 'Subir mi PC al móvil (reemplazar nube)'}
              </button>
            )}
            {onReloadFromCloud && (
              <button
                type="button"
                disabled={syncActionBusy !== null}
                onClick={() => void handlePullCloud()}
                className="px-3 py-2 rounded-lg bg-white/[0.05] hover:bg-white/[0.09] disabled:opacity-60 border border-white/[0.1] text-slate-300 font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <CloudDownload className="w-3.5 h-3.5" />
                {syncActionBusy === 'pull' ? 'Descargando...' : 'Descargar nube → PC'}
              </button>
            )}
          </div>

          {syncActionFeedback && (
            <div
              className={`rounded-lg px-3 py-2 text-[11px] border ${
                syncActionFeedback.tone === 'ok'
                  ? 'bg-emerald-950/35 border-emerald-500/35 text-emerald-200'
                  : 'bg-red-950/35 border-red-500/35 text-red-200'
              }`}
            >
              {syncActionFeedback.message}
            </div>
          )}
        </div>
      )}

      {!isCloudActive && (
        <div className="bg-[#101218] border border-white/[0.08] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3 min-w-0 flex-1">
            <Cloud className="w-5 h-5 text-slate-400 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h2 className="text-sm font-semibold text-white">
                {localOnlyMode
                  ? 'Modo 100% local activo (sin nube)'
                  : 'Conecta tu cuenta Google para enlazar esta cabina con el móvil'}
              </h2>
              <p className="text-xs text-slate-400 leading-relaxed">
                {localOnlyMode
                  ? 'Actualmente ningún dato se guarda ni se envía a la nube. El control remoto por internet desde el celular solo funciona si activas manualmente la sincronización con tu cuenta Google.'
                  : 'El código QR ya está listo abajo, pero debes iniciar sesión con Google en esta PC y en tu celular (con la misma cuenta) para que viajen las órdenes sin abrir puertos.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSignIn}
            className="px-4 py-2.5 rounded-lg bg-white/[0.07] hover:bg-white/[0.12] border border-white/[0.12] text-slate-200 text-xs font-semibold transition-colors shrink-0 whitespace-nowrap"
          >
            {localOnlyMode ? 'Activar nube solo para móvil' : 'Conectar Cuenta Google'}
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
        {/* QR & Pairing Card */}
        <div className="md:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col items-center text-center space-y-4">
          <div className="bg-white p-3 rounded-xl">
            <QRCodeSVG value={effectiveRemoteUrl || `${DEFAULT_PUBLIC_REMOTE_BASE}?remote=1`} size={168} />
          </div>
          <div className="space-y-1">
            <div className="text-sm font-semibold text-white">
              Escanea con tu celular
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">
              Abre el enlace en tu móvil e inicia sesión con la cuenta{' '}
              <strong className="text-slate-200">{userEmail || userDisplayName || 'de cabina'}</strong>.
              Cualquier otra cuenta verá una pantalla bloqueada sin acceso a tus controles.
            </p>
            {isLocalDetected && (
              <p className="text-[10px] text-amber-300/90 pt-0.5">
                App de escritorio detectada: usando la URL pública para que funcione desde cualquier celular.
              </p>
            )}
          </div>
          <div className="w-full space-y-2">
            {editingUrl ? (
              <form onSubmit={handleSaveUrl} className="space-y-2 text-left">
                <input
                  type="url"
                  value={urlDraft}
                  onChange={(e) => setUrlDraft(e.target.value)}
                  placeholder="https://.../?remote=1"
                  className="w-full bg-[#0B0F17] border border-amber-500/70 rounded-lg px-3 py-2 font-mono text-[11px] text-white focus:outline-none"
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="flex-1 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
                  >
                    Guardar URL
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setUrlDraft(remoteUrl);
                      setEditingUrl(false);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-xs"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            ) : (
              <div className="bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2 font-mono text-[11px] text-slate-300 truncate">
                {effectiveRemoteUrl}
              </div>
            )}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="flex-1 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Enlace copiado' : 'Copiar enlace móvil'}
              </button>
              {!editingUrl && (
                <button
                  type="button"
                  onClick={() => {
                    setUrlDraft(remoteUrl);
                    setEditingUrl(true);
                  }}
                  className="px-3 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium"
                >
                  Editar
                </button>
              )}
            </div>
          </div>
        </div>

          {/* Host Status & Command Log */}
          <div className="md:col-span-7 space-y-5">
            <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-white">
                  {enabled ? (
                    <Wifi className="w-4 h-4 text-emerald-400" />
                  ) : (
                    <WifiOff className="w-4 h-4 text-amber-400" />
                  )}
                  Estado del Puente Remoto
                </div>
                <button
                  type="button"
                  onClick={onPublishNow}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-medium text-slate-200 flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Publicar estado
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 space-y-1">
                  <div className="text-slate-400 text-[11px]">Escucha activa</div>
                  <div className={enabled ? 'text-emerald-400 font-semibold' : 'text-amber-300 font-semibold'}>
                    {enabled ? 'Activa (esperando órdenes)' : 'Pausada en esta PC'}
                  </div>
                </div>
                <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3 space-y-1">
                  <div className="text-slate-400 text-[11px]">Última actualización</div>
                  <div className="font-mono text-slate-200 tabular-nums">{lastPubStr}</div>
                </div>
              </div>

              {hostError && (
                <div className="text-xs text-red-300 bg-red-950/40 border border-red-800/70 rounded-lg px-3 py-2">
                  Error de enlace remoto: {hostError}
                </div>
              )}

              <div className="text-[11px] text-slate-400 leading-relaxed">
                Seguridad integrada: las órdenes con más de 60 segundos de antigüedad se descartan automáticamente para evitar cambios accidentales al volver a abrir la cabina, y el botón de Emergencia en el móvil pide doble toque.
              </div>
            </div>

            <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-800 text-xs font-semibold text-white">
                Órdenes recientes recibidas del móvil
              </div>
              <div className="divide-y divide-slate-800/70 max-h-56 overflow-y-auto text-xs">
                {recentLogs.length === 0 ? (
                  <div className="px-4 py-6 text-slate-500 text-center">
                    Aún no se han recibido órdenes remotas en esta sesión.
                  </div>
                ) : (
                  recentLogs.map((entry) => (
                    <div key={entry.id} className="px-4 py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          {entry.status === 'executed' ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          )}
                          <span className="font-medium text-slate-100 truncate">{entry.label}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 truncate mt-0.5 pl-5">
                          {entry.message}
                        </div>
                      </div>
                      <span className="font-mono text-[11px] text-slate-500 shrink-0 tabular-nums">
                        {entry.time}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
    </div>
  );
};
