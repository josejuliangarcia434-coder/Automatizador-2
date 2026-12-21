import React, { useEffect, useMemo, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CalendarClock,
  CheckCircle2,
  FastForward,
  Layers,
  LogIn,
  LogOut,
  Megaphone,
  Pause,
  Play,
  Radio,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  SlidersHorizontal,
  Smartphone,
  Wifi,
  WifiOff,
  Zap,
} from 'lucide-react';
import { auth, googleProvider } from '../firebase';
import { useRemoteControlClient } from '../hooks/useRemoteControl';
import { MobileStudioModule, MobileStudioView } from './MobileStudioView';
import { secondsToTimecode, pad2, timecodeToSeconds } from '../utils/timecode';
import { loadV3Settings, saveV3Settings } from '../utils/v3WorkspacePrefs';

export const MobileRemoteView: React.FC = () => {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [tab, setTab] = useState<'control' | 'rundown' | 'studio'>('control');
  const [studioModule, setStudioModule] = useState<MobileStudioModule>('hub');
  const [studioActivated, setStudioActivated] = useState(false);
  const [selectedPodId, setSelectedPodId] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [confirmEmergency, setConfirmEmergency] = useState(false);
  const [seenAckId, setSeenAckId] = useState('');
  const [browserAlertsEnabled, setBrowserAlertsEnabled] = useState<boolean>(
    () => loadV3Settings().mobileBrowserNotifications
  );
  const [notifiedKeys, setNotifiedKeys] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Local 1-second clock for smooth timecode ticking (ZERO Firestore writes!)
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Auto-reset 2-tap confirmations after 5s
  useEffect(() => {
    if (!confirmEmergency) return;
    const t = window.setTimeout(() => setConfirmEmergency(false), 5000);
    return () => window.clearTimeout(t);
  }, [confirmEmergency]);

  useEffect(() => {
    if (tab === 'rundown' || tab === 'studio') {
      setStudioActivated(true);
    }
  }, [tab]);

  const isCloudActive = Boolean(user && user.emailVerified);
  const remote = useRemoteControlClient(isCloudActive ? user!.uid : null, isCloudActive);
  const status = remote.status;

  useEffect(() => {
    if (status?.lastAckCommandId && status.lastAckCommandId !== seenAckId) {
      setSeenAckId(status.lastAckCommandId);
    }
  }, [seenAckId, status?.lastAckCommandId]);

  const effectivePodId = selectedPodId || remote.adPods[0]?.id || '';

  const liveClockStr = useMemo(() => {
    const d = new Date(nowMs);
    return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
  }, [nowMs]);

  const liveElapsedSec = useMemo(() => {
    if (!status) return 0;
    if (!status.isRunning || !status.elapsedAnchorMs) return status.currentElapsedSec;
    const delta = Math.max(0, Math.floor((nowMs - status.elapsedAnchorMs) / 1000));
    return Math.min(Math.max(1, status.currentDurationSec || 1), status.currentElapsedSec + delta);
  }, [nowMs, status]);

  const liveRemainingSec = Math.max(0, (status?.currentDurationSec || 0) - liveElapsedSec);
  const progressPct =
    status && status.currentDurationSec > 0
      ? Math.min(100, Math.round((liveElapsedSec / status.currentDurationSec) * 100))
      : 0;

  const hostStale =
    !status || !status.updatedAtMs || nowMs - status.updatedAtMs > 150_000 || !status.hostActive;

  const liveAlerts = useMemo(() => {
    const out: { key: string; level: 'critical' | 'warn'; text: string }[] = [];
    if (!remote.loading && status) {
      if (status.emergencyActive) {
        out.push({
          key: 'emergency',
          level: 'critical',
          text: 'Cortinilla de Emergencia activa en vMix.',
        });
      }
      if (!hostStale && !status.vmixConnected) {
        out.push({
          key: 'vmix_down',
          level: 'critical',
          text: 'vMix perdió conexión en la PC de cabina.',
        });
      }
      if (status.lastError) {
        out.push({
          key: `err_${status.lastError.slice(0, 24)}`,
          level: 'warn',
          text: `Aviso vMix: ${status.lastError}`,
        });
      }
    }
    const nowDate = new Date(nowMs);
    const nowSec = nowDate.getHours() * 3600 + nowDate.getMinutes() * 60 + nowDate.getSeconds();
    const upcomingLive = (remote.todayDay?.blocks || []).find((b) => {
      if (b.sourceType !== 'live') return false;
      const diff = timecodeToSeconds(b.startTime) - nowSec;
      return diff > 0 && diff <= 600;
    });
    if (upcomingLive) {
      const mins = Math.max(1, Math.ceil((timecodeToSeconds(upcomingLive.startTime) - nowSec) / 60));
      out.push({
        key: `live_${upcomingLive.id}`,
        level: 'warn',
        text: `En Vivo en ${mins} min: ${upcomingLive.title} (${upcomingLive.startTime.slice(0, 5)}).`,
      });
    }
    return out;
  }, [hostStale, nowMs, remote.loading, remote.todayDay?.blocks, status]);

  useEffect(() => {
    if (!browserAlertsEnabled || typeof Notification === 'undefined') return;
    if (Notification.permission !== 'granted') return;
    liveAlerts.forEach((alert) => {
      if (notifiedKeys[alert.key]) return;
      try {
        new Notification('CanalFlow Móvil', { body: alert.text });
        setNotifiedKeys((prev) => ({ ...prev, [alert.key]: true }));
      } catch {
        // Ignore browser restriction
      }
    });
  }, [browserAlertsEnabled, liveAlerts, notifiedKeys]);

  const handleToggleBrowserAlerts = async () => {
    const next = !browserAlertsEnabled;
    if (next && typeof Notification !== 'undefined' && Notification.permission === 'default') {
      try {
        await Notification.requestPermission();
      } catch {
        // Ignore
      }
    }
    setBrowserAlertsEnabled(next);
    const cur = loadV3Settings();
    saveV3Settings({ ...cur, mobileBrowserNotifications: next });
  };

  const expectedPairPrefix = useMemo(() => {
    if (typeof window === 'undefined') return '';
    return (new URLSearchParams(window.location.search).get('pair') || '').trim();
  }, []);

  const isWrongAccount = Boolean(
    user &&
      expectedPairPrefix &&
      !user.uid.toLowerCase().startsWith(expectedPairPrefix.toLowerCase())
  );

  const handleSignIn = async () => {
    setAuthError(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google.';
      if (msg.includes('auth/unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'tu dominio';
        setAuthError(
          `Dominio no autorizado en Firebase (${host}). Agrégalo en Firebase Console → Authentication → Configuración → Dominios autorizados.`
        );
      } else {
        setAuthError(msg);
      }
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-300 flex items-center justify-center p-6 text-sm">
        Conectando con Control Remoto...
      </div>
    );
  }

  if (!user || !user.emailVerified) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-sm bg-[#111827] border border-slate-800 rounded-2xl p-6 space-y-5 text-center">
          <div className="mx-auto w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center">
            <Smartphone className="w-6 h-6 text-amber-400" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-xl font-bold text-white">
              CanalFlow Control Móvil
            </h1>
            <p className="text-xs text-slate-400 leading-relaxed">
              Inicia sesión con la <strong className="text-slate-200">misma cuenta Google</strong> que usas en la PC de cabina para supervisar y controlar vMix de forma remota y segura.
            </p>
          </div>
          {user && !user.emailVerified && (
            <div className="text-xs text-amber-300 bg-amber-950/40 border border-amber-700/60 rounded-lg p-3">
              Tu correo aún no está verificado. Verifica tu cuenta Google para habilitar el enlace remoto.
            </div>
          )}
          {authError && (
            <div className="text-xs text-red-300 bg-red-950/40 border border-red-700/60 rounded-lg p-3">
              {authError}
            </div>
          )}
          <button
            type="button"
            onClick={() => void handleSignIn()}
            className="w-full min-h-[48px] bg-amber-600 hover:bg-amber-500 text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors"
          >
            <LogIn className="w-4 h-4" />
            Entrar con Google
          </button>
        </div>
      </div>
    );
  }

  if (isWrongAccount) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-sm bg-[#111827] border border-red-800/70 rounded-2xl p-6 space-y-5 text-center">
          <div className="mx-auto w-12 h-12 rounded-xl bg-red-500/15 border border-red-500/40 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6 text-red-400" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-lg font-bold text-white">
              Cuenta no autorizada
            </h1>
            <p className="text-xs text-slate-400 leading-relaxed">
              Iniciaste sesión con <strong className="text-slate-200">{user.email}</strong>, pero este enlace está bloqueado exclusivamente para la cuenta vinculada en la PC de cabina.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            className="w-full min-h-[46px] bg-slate-800 hover:bg-slate-700 text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Cambiar de cuenta Google
          </button>
        </div>
      </div>
    );
  }

  if (!remote.loading && !status) {
    return (
      <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex items-center justify-center p-6">
        <div className="w-full max-w-sm bg-[#111827] border border-slate-800 rounded-2xl p-6 space-y-5 text-center">
          <div className="mx-auto w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center">
            <ShieldAlert className="w-6 h-6 text-amber-400" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-lg font-bold text-white">
              Acceso privado · Sin cabina vinculada
            </h1>
            <p className="text-xs text-slate-400 leading-relaxed">
              No se encontró ninguna cabina activa para la cuenta{' '}
              <strong className="text-slate-200">{user.email}</strong>. Si eres el operador, abre CanalFlow en tu PC con esta misma cuenta Google y activa <strong className="text-slate-200">Control Móvil</strong>.
            </p>
          </div>
          <div className="flex flex-col gap-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="w-full min-h-[46px] bg-amber-600 hover:bg-amber-500 text-white font-semibold text-sm rounded-xl flex items-center justify-center gap-2 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Volver a verificar
            </button>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="w-full min-h-[44px] bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-xs rounded-xl flex items-center justify-center gap-2 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              Cambiar de cuenta Google
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isWideStudioView = tab === 'studio' && studioModule !== 'hub' && studioModule !== 'quick_rundown';

  return (
    <div
      className={`min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col mx-auto ${
        isWideStudioView ? 'max-w-5xl' : 'max-w-lg'
      }`}
    >
      {/* Compact Sticky Header */}
      <header className="sticky top-0 z-20 px-4 py-3 bg-[#0E131D]/95 backdrop-blur border-b border-slate-800/80 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Radio className={`w-4 h-4 shrink-0 ${status?.isRunning ? 'text-red-400 animate-pulse' : 'text-amber-400'}`} />
            <span className="font-display font-bold text-sm text-white truncate">
              {status?.stationName || 'CanalFlow Móvil'}
            </span>
          </div>
          <div className="flex items-center gap-2 text-[11px] font-mono text-slate-400 mt-0.5 tabular-nums">
            <span>{liveClockStr}</span>
            <span>·</span>
            {status?.vmixConnected && !hostStale ? (
              <span className="text-emerald-400 flex items-center gap-1 font-sans">
                <Wifi className="w-3 h-3" /> vMix OK
              </span>
            ) : (
              <span className="text-amber-300 flex items-center gap-1 font-sans">
                <WifiOff className="w-3 h-3" /> {hostStale ? 'Cabina offline' : 'vMix sin enlace'}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void handleToggleBrowserAlerts()}
            aria-label={browserAlertsEnabled ? 'Desactivar alertas' : 'Activar alertas'}
            title={browserAlertsEnabled ? 'Alertas activas' : 'Activar alertas en este móvil'}
            className={`p-2.5 rounded-lg ${
              browserAlertsEnabled
                ? 'bg-amber-600/20 text-amber-300 border border-amber-500/40'
                : 'bg-slate-800/80 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {browserAlertsEnabled ? <Bell className="w-4 h-4" /> : <BellOff className="w-4 h-4" />}
          </button>
          <button
            type="button"
            onClick={() => void remote.sendCommand('REQUEST_REFRESH', 'Actualizar estado')}
            disabled={remote.sending}
            aria-label="Actualizar estado de cabina"
            className="p-2.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-200 disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${remote.sending ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={() => void signOut(auth)}
            aria-label="Cerrar sesión"
            className="p-2.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 text-slate-300"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 p-4 space-y-4 pb-24">
        {hostStale && !remote.loading && (
          <div className="bg-amber-950/40 border border-amber-700/70 rounded-xl px-3.5 py-2.5 text-xs text-amber-200 flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
            <span>
              {status && !status.hostActive
                ? 'La escucha remota está pausada en la PC de cabina. Actívala en la sección Control Móvil.'
                : 'Sin señal reciente de la PC de cabina. Verifica que CanalFlow esté abierto con esta misma cuenta Google.'}
            </span>
          </div>
        )}

        {liveAlerts.length > 0 && (
          <div className="space-y-1.5">
            {liveAlerts.map((al) => (
              <div
                key={al.key}
                className={`rounded-xl px-3.5 py-2.5 text-xs flex items-start gap-2.5 border ${
                  al.level === 'critical'
                    ? 'bg-red-950/45 border-red-700/70 text-red-200'
                    : 'bg-amber-950/35 border-amber-700/60 text-amber-200'
                }`}
              >
                <Bell className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{al.text}</span>
              </div>
            ))}
          </div>
        )}

        {remote.feedback && (
          <div
            className={`rounded-xl px-3.5 py-2.5 text-xs flex items-center justify-between gap-2 border ${
              remote.feedback.kind === 'error'
                ? 'bg-red-950/40 border-red-700/70 text-red-200'
                : remote.feedback.kind === 'ok'
                ? 'bg-emerald-950/40 border-emerald-700/70 text-emerald-200'
                : 'bg-slate-800/80 border-slate-700 text-slate-200'
            }`}
          >
            <span className="truncate">{remote.feedback.text}</span>
            <button
              type="button"
              onClick={remote.clearFeedback}
              className="text-[11px] opacity-80 hover:opacity-100 shrink-0 underline"
            >
              OK
            </button>
          </div>
        )}

        {status?.lastAckMessage && (
          <div className="flex items-center gap-2 text-[11px] text-slate-400 px-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span className="truncate">Cabina: {status.lastAckMessage}</span>
          </div>
        )}

        {/* On-Air Hero Monitor Card (Full on Control tab to keep Programming spacious) */}
        {tab === 'control' && (
          <section className="bg-[#111827] border border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span
              className={`font-semibold tracking-wide ${
                status?.emergencyActive
                  ? 'text-red-400'
                  : status?.isAdBreak
                  ? 'text-amber-300'
                  : status?.isRunning
                  ? 'text-red-400'
                  : 'text-slate-400'
              }`}
            >
              {status?.emergencyActive
                ? 'EMERGENCIA EN BUCLE'
                : status?.isAdBreak
                ? 'PAUSA PUBLICITARIA'
                : status?.isRunning
                ? 'AL AIRE · EMITIENDO'
                : 'EN ESPERA · PAUSADO'}
            </span>
            <span className="font-mono text-slate-300 tabular-nums">
              {status?.currentDurationSec ? `-${secondsToTimecode(liveRemainingSec)}` : '--:--:--'}
            </span>
          </div>

          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-white leading-snug line-clamp-2">
              {status?.isAdBreak
                ? status.adSpotLabel || status.adPodName || 'Tanda comercial'
                : status?.currentTitle || (remote.loading ? 'Cargando estado...' : 'Sin programa seleccionado')}
            </h2>
            <p className="text-xs text-slate-400 line-clamp-1">
              {status?.isAdBreak
                ? `${status.adPodName || 'Publicidad'} · Retorno al programa al finalizar`
                : status?.currentSubtitle ||
                  (status?.virtualNowTitle
                    ? `En horario actual: ${status.virtualNowTitle}`
                    : 'Abre la escaleta para lanzar un bloque')}
            </p>
          </div>

          <div className="space-y-1.5">
            <div className="h-2 w-full bg-[#080B12] rounded-full overflow-hidden">
              <div
                className={`h-full transition-all duration-500 ${
                  status?.isAdBreak ? 'bg-amber-500' : status?.emergencyActive ? 'bg-red-500' : 'bg-emerald-500'
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 tabular-nums">
              <span>{secondsToTimecode(liveElapsedSec)}</span>
              <span>{secondsToTimecode(status?.currentDurationSec || 0)}</span>
            </div>
          </div>

          {status?.lastError && (
            <div className="text-[11px] text-red-300 bg-red-950/40 border border-red-800/60 rounded-lg px-2.5 py-1.5">
              Aviso vMix: {status.lastError}
            </div>
          )}
        </section>
        )}

        {tab === 'control' && (
          <div className="space-y-3">
            {/* Primary Action: Sync to Wall Clock */}
            <button
              type="button"
              disabled={remote.sending}
              onClick={() => void remote.sendCommand('SYNC_WALL_CLOCK', 'Entrar en Horario Actual')}
              className="w-full min-h-[54px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 active:scale-[0.99] disabled:opacity-50 text-white font-semibold text-sm flex items-center justify-center gap-2 transition"
            >
              <Zap className="w-4 h-4" />
              Entrar en Horario Actual
            </button>

            {/* Play/Pause & Next */}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={remote.sending}
                onClick={() =>
                  void remote.sendCommand(
                    'PLAY_PAUSE',
                    status?.isRunning ? 'Pausar emisión' : 'Reanudar emisión'
                  )
                }
                className={`min-h-[56px] px-3 rounded-xl font-semibold text-sm flex items-center justify-center gap-2 active:scale-[0.99] disabled:opacity-50 transition ${
                  status?.isRunning
                    ? 'bg-amber-600 hover:bg-amber-500 text-white'
                    : 'bg-[#111827] border border-emerald-600/70 text-emerald-300'
                }`}
              >
                {status?.isRunning ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                {status?.isRunning ? 'Pausar' : 'Reanudar'}
              </button>

              <button
                type="button"
                disabled={remote.sending || !status?.nextBlockId}
                onClick={() =>
                  void remote.sendCommand(
                    'TAKE_NEXT',
                    `Siguiente: ${status?.nextTitle || 'Bloque'}`
                  )
                }
                className="min-h-[56px] px-3 rounded-xl bg-[#111827] border border-slate-700 hover:bg-slate-800 active:scale-[0.99] disabled:opacity-40 text-white font-semibold text-sm flex items-center justify-center gap-2 transition"
              >
                <FastForward className="w-4 h-4 text-emerald-400" />
                Siguiente
              </button>
            </div>

            {status?.nextTitle && (
              <div className="text-[11px] text-slate-400 px-1 truncate">
                Siguiente programado:{' '}
                <strong className="text-slate-200 font-medium">{status.nextTitle}</strong>{' '}
                {status.nextStartTime && (
                  <span className="font-mono text-slate-400">({status.nextStartTime.slice(0, 5)})</span>
                )}
              </div>
            )}

            {/* Commercial Break Control */}
            <div className="bg-[#111827] border border-slate-800 rounded-2xl p-3.5 space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-white">
                <Megaphone className="w-4 h-4 text-amber-400" />
                Publicidad en Vivo
              </div>
              {status?.isAdBreak ? (
                <button
                  type="button"
                  disabled={remote.sending}
                  onClick={() =>
                    void remote.sendCommand('RESUME_PROGRAM', 'Retornar al programa ahora')
                  }
                  className="w-full min-h-[50px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-sm flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  <RotateCcw className="w-4 h-4" />
                  Retornar al Programa Ahora
                </button>
              ) : (
                <div className="space-y-2">
                  <select
                    value={effectivePodId}
                    onChange={(e) => setSelectedPodId(e.target.value)}
                    aria-label="Elegir tanda publicitaria"
                    className="w-full min-h-[44px] bg-[#0B0F17] border border-slate-700 text-slate-200 text-xs rounded-xl px-3 focus:outline-none focus:border-amber-500"
                  >
                    {remote.adPods.length === 0 ? (
                      <option value="">Sin tandas sincronizadas</option>
                    ) : (
                      remote.adPods.map((pod) => (
                        <option key={pod.id} value={pod.id}>
                          {pod.name} ({pod.spotIds.length} spots)
                        </option>
                      ))
                    )}
                  </select>
                  <button
                    type="button"
                    disabled={remote.sending || !effectivePodId}
                    onClick={() => {
                      const podName =
                        remote.adPods.find((p) => p.id === effectivePodId)?.name || 'Tanda';
                      void remote.sendCommand(
                        'TRIGGER_AD_BREAK',
                        `Pausa: ${podName}`,
                        effectivePodId
                      );
                    }}
                    className="w-full min-h-[48px] rounded-xl bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/60 text-amber-200 font-semibold text-sm disabled:opacity-40"
                  >
                    Insertar Pausa Ahora
                  </button>
                </div>
              )}
            </div>

            {/* Secondary Toggles: Logo & Auto-Follow */}
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                disabled={remote.sending}
                onClick={() =>
                  void remote.sendCommand(
                    'TOGGLE_LOGO',
                    status?.overlayActive ? 'Ocultar Logo' : 'Activar Logo'
                  )
                }
                className={`min-h-[50px] px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-2 transition disabled:opacity-50 ${
                  status?.overlayActive
                    ? 'bg-amber-950/50 border-amber-600/70 text-amber-200'
                    : 'bg-[#111827] border-slate-700 text-slate-300'
                }`}
              >
                <Layers className="w-4 h-4" />
                Logo: {status?.overlayActive ? 'ON' : 'OFF'}
              </button>

              <button
                type="button"
                disabled={remote.sending}
                onClick={() =>
                  void remote.sendCommand(
                    'TOGGLE_AUTO_FOLLOW',
                    status?.autoFollow ? 'Desactivar Auto-Continuar' : 'Activar Auto-Continuar'
                  )
                }
                className={`min-h-[50px] px-3 rounded-xl text-xs font-semibold border flex items-center justify-center gap-2 transition disabled:opacity-50 ${
                  status?.autoFollow
                    ? 'bg-emerald-950/50 border-emerald-700/70 text-emerald-300'
                    : 'bg-[#111827] border-slate-700 text-slate-300'
                }`}
              >
                Auto-Continuar: {status?.autoFollow ? 'ON' : 'OFF'}
              </button>
            </div>

            {/* Two-tap Emergency Safety Button */}
            <button
              type="button"
              disabled={remote.sending}
              onClick={() => {
                if (!confirmEmergency) {
                  setConfirmEmergency(true);
                  return;
                }
                setConfirmEmergency(false);
                void remote.sendCommand('EMERGENCY', 'Cortinilla de Emergencia');
              }}
              className={`w-full min-h-[52px] rounded-xl font-semibold text-sm border flex items-center justify-center gap-2 transition disabled:opacity-50 ${
                confirmEmergency
                  ? 'bg-red-600 border-red-400 text-white animate-pulse'
                  : 'bg-[#111827] border-red-800/80 text-red-300 hover:bg-red-950/40'
              }`}
            >
              <ShieldAlert className="w-4 h-4" />
              {confirmEmergency
                ? 'Pulsa de nuevo para confirmar EMERGENCIA'
                : 'Cortinilla de Emergencia'}
            </button>
          </div>
        )}

        {/* Lazily mounted Programming Studio (stays alive across tabs once opened) */}
        {studioActivated && (
          <div className={tab === 'rundown' || tab === 'studio' ? 'block' : 'hidden'}>
            <MobileStudioView
              mode={tab === 'rundown' ? 'rundown' : 'studio'}
              activeModule={studioModule}
              onSelectModule={setStudioModule}
              remoteStatus={status}
              sending={remote.sending}
              onSendCommand={remote.sendCommand}
              onJumpToControl={() => setTab('control')}
            />
          </div>
        )}
      </main>

      {/* Bottom Thumb Navigation Bar */}
      <nav
        aria-label="Navegación móvil"
        className={`fixed bottom-0 inset-x-0 mx-auto bg-[#0E131D]/95 backdrop-blur border-t border-slate-800 grid grid-cols-3 ${
          isWideStudioView ? 'max-w-5xl' : 'max-w-lg'
        }`}
      >
        <button
          type="button"
          onClick={() => setTab('control')}
          className={`min-h-[58px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition ${
            tab === 'control' ? 'text-amber-400' : 'text-slate-400'
          }`}
        >
          <Radio className="w-4 h-4" />
          Control
        </button>
        <button
          type="button"
          onClick={() => setTab('rundown')}
          className={`min-h-[58px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition ${
            tab === 'rundown' ? 'text-amber-400' : 'text-slate-400'
          }`}
        >
          <CalendarClock className="w-4 h-4" />
          Escaleta ({remote.todayDay?.blocks.length || 0})
        </button>
        <button
          type="button"
          onClick={() => {
            if (tab === 'studio' && studioModule !== 'hub') {
              setStudioModule('hub');
            }
            setTab('studio');
          }}
          className={`min-h-[58px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition ${
            tab === 'studio' ? 'text-amber-400' : 'text-slate-400'
          }`}
        >
          <SlidersHorizontal className="w-4 h-4" />
          Programar
        </button>
      </nav>
    </div>
  );
};
