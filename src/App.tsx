import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cloud, HardDrive, KeyRound, LogOut, Menu, Search, X } from 'lucide-react';
import { AdsManagerView } from './components/AdsManagerView';
import { AsRunLogView } from './components/AsRunLogView';
import { AutoSchedulerView } from './components/AutoSchedulerView';
import { BannerOverlayPage } from './components/BannerOverlayPage';
import { CleanupAuditView } from './components/CleanupAuditView';
import { CommandPaletteModal } from './components/CommandPaletteModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { InstantDayModal } from './components/InstantDayModal';
import { MasterControlView } from './components/MasterControlView';
import { MediaLibraryView } from './components/MediaLibraryView';
import { MobileRemoteView } from './components/MobileRemoteView';
import { PlaylistsView } from './components/PlaylistsView';
import { RemoteSetupView } from './components/RemoteSetupView';
import { ScheduleGridView } from './components/ScheduleGridView';
import { SeriesManagerView } from './components/SeriesManagerView';
import { Sidebar } from './components/Sidebar';
import { SystemHubView } from './components/SystemHubView';
import { VmixConnectionModal } from './components/VmixConnectionModal';
import { useBroadcastStore } from './hooks/useBroadcastStore';
import { usePlayoutEngine } from './hooks/usePlayoutEngine';
import {
  loadRemoteHostEnabled,
  saveRemoteHostEnabled,
  useRemoteControlHost,
} from './hooks/useRemoteControl';
import {
  AdPod,
  AppSection,
  DayTemplate,
  MediaItem,
  Playlist,
  RemoteCommand,
  ScheduleBlock,
  ScheduleDay,
  Series,
} from './types/broadcast';
import {
  loadTrafficConfig,
  saveTrafficConfig,
  TrafficConfig,
} from './utils/trafficConfig';
import { getBroadcastDateKey, timecodeToSeconds } from './utils/timecode';
import {
  loadLocalBroadcastPrefs,
  saveLocalBroadcastPrefs,
} from './utils/operatorPrefs';
import {
  appendActivityLog,
  hasAdminPin,
  loadV3Settings,
  TrashEntry,
  verifyAdminPin,
} from './utils/v3WorkspacePrefs';

const DAILY_REFRESH_KEY = 'canalflow_last_daily_refresh_date_v1';

function BroadcastWorkspace() {
  const store = useBroadcastStore();
  const [activeSection, setActiveSection] = useState<AppSection>('master');
  const [vmixModalOpen, setVmixModalOpen] = useState(false);
  const [instantDayOpen, setInstantDayOpen] = useState(false);
  const [instantDayTab, setInstantDayTab] = useState<'now' | 'calendar'>('now');
  const [instantDayDateKey, setInstantDayDateKey] = useState<string>(() =>
    getBroadcastDateKey(new Date(), loadV3Settings().broadcastDayStartHour)
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [operatorLocked, setOperatorLocked] = useState<boolean>(
    () => loadLocalBroadcastPrefs().operatorModeLocked
  );
  const [pinConfigured, setPinConfigured] = useState<boolean>(() => hasAdminPin());
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [autoPrunePastDays, setAutoPrunePastDays] = useState<boolean>(
    () => loadLocalBroadcastPrefs().autoPrunePastDays
  );
  const [remoteHostEnabled, setRemoteHostEnabled] = useState<boolean>(loadRemoteHostEnabled);
  const [bridgeWarning, setBridgeWarning] = useState<string | null>(null);
  const dailyRefreshInFlightRef = useRef(false);
  const lastPrunedDateKeyRef = useRef<string>('');

  // Global Ctrl+K / Cmd+K shortcut for quick command palette
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleToggleRemoteHost = useCallback((next: boolean) => {
    setRemoteHostEnabled(next);
    saveRemoteHostEnabled(next);
  }, []);

  const applyOperatorLock = useCallback(
    (next: boolean) => {
      setOperatorLocked(next);
      const cur = loadLocalBroadcastPrefs();
      saveLocalBroadcastPrefs({ ...cur, operatorModeLocked: next });
      if (
        next &&
        activeSection !== 'master' &&
        activeSection !== 'schedule' &&
        activeSection !== 'asrun' &&
        activeSection !== 'remote'
      ) {
        setActiveSection('master');
      }
    },
    [activeSection]
  );

  const handleToggleOperatorLock = useCallback(() => {
    if (operatorLocked && hasAdminPin()) {
      setPinInput('');
      setPinError(null);
      setPinModalOpen(true);
      return;
    }
    applyOperatorLock(!operatorLocked);
  }, [applyOperatorLock, operatorLocked]);

  const handleConfirmUnlockPin = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await verifyAdminPin(pinInput);
    if (!ok) {
      setPinError('PIN incorrecto.');
      return;
    }
    setPinModalOpen(false);
    setPinInput('');
    setPinError(null);
    applyOperatorLock(false);
    appendActivityLog('Desbloquear cabina', 'Acceso administrador autorizado por PIN', 'PC');
  };

  const handleToggleAutoPrunePastDays = useCallback((next: boolean) => {
    setAutoPrunePastDays(next);
    const cur = loadLocalBroadcastPrefs();
    saveLocalBroadcastPrefs({ ...cur, autoPrunePastDays: next });
  }, []);

  useEffect(() => {
    const desktop = (
      window as unknown as {
        canalflowDesktop?: {
          getBridgeStatus?: () => Promise<{ ok: boolean; port: number; error: string | null }>;
        };
      }
    ).canalflowDesktop;
    if (!desktop?.getBridgeStatus) return;
    void desktop.getBridgeStatus().then((st) => {
      if (st && !st.ok && st.error) setBridgeWarning(st.error);
    });
  }, []);

  const openInstantModal = (tab: 'now' | 'calendar' = 'now', dateKey?: string) => {
    setInstantDayTab(tab);
    setInstantDayDateKey(
      dateKey || getBroadcastDateKey(new Date(), loadV3Settings().broadcastDayStartHour)
    );
    setInstantDayOpen(true);
  };

  const handleDailyRefreshCheck = useCallback(
    (wallNow: Date) => {
      if (!store.vmixConfig.autoRefreshDailyVideos || dailyRefreshInFlightRef.current) {
        return;
      }
      const todayKey = getBroadcastDateKey(wallNow, loadV3Settings().broadcastDayStartHour);
      try {
        if (localStorage.getItem(DAILY_REFRESH_KEY) === todayKey) {
          return;
        }
      } catch {
        return;
      }

      const targetSec = timecodeToSeconds(store.vmixConfig.dailyRefreshTime || '21:05');
      const nowSec =
        wallNow.getHours() * 3600 + wallNow.getMinutes() * 60 + wallNow.getSeconds();
      if (nowSec < targetSec) return;

      dailyRefreshInFlightRef.current = true;
      try {
        localStorage.setItem(DAILY_REFRESH_KEY, todayKey);
      } catch {
        // Ignore
      }

      void store.refreshDailyMediaAndSync().finally(() => {
        dailyRefreshInFlightRef.current = false;
      });
    },
    [store]
  );

  const [trafficConfig, setTrafficConfig] = useState<TrafficConfig>(() => loadTrafficConfig());

  const handleSaveTrafficConfig = useCallback(
    (next: TrafficConfig) => {
      setTrafficConfig(next);
      saveTrafficConfig(next);
      void store.syncOperationalPrefsToCloud(next as unknown as Record<string, unknown>);
    },
    [store]
  );

  const handleOperationalPrefsChanged = useCallback(() => {
    void store.syncOperationalPrefsToCloud();
  }, [store]);

  const engine = usePlayoutEngine({
    scheduleDays: store.scheduleDays,
    mediaItems: store.mediaItems,
    adPods: store.adPods,
    seriesList: store.seriesList,
    vmixConfig: store.vmixConfig,
    trafficConfig,
    onAdvanceSeriesEpisode: (seriesId, nextIdx) => {
      void store.advanceSeriesEpisodeCursor(seriesId, nextIdx);
    },
    onDailyRefreshCheck: handleDailyRefreshCheck,
  });

  const currentTodayKey = getBroadcastDateKey(engine.now, loadV3Settings().broadcastDayStartHour);
  useEffect(() => {
    if (!autoPrunePastDays || store.loadingCloud) return;
    if (lastPrunedDateKeyRef.current === currentTodayKey) return;
    const hasPastDays = store.scheduleDays.some((d) => d.dateKey < currentTodayKey);
    if (!hasPastDays) return;
    lastPrunedDateKeyRef.current = currentTodayKey;
    void store.prunePastScheduleDays(currentTodayKey);
  }, [autoPrunePastDays, currentTodayKey, store.loadingCloud, store.prunePastScheduleDays, store.scheduleDays]);

  const remoteSnapshot = useMemo(() => {
    const inter = engine.playout.interruptedProgram;
    const activeAd = inter ? inter.adQueue[inter.currentAdIndex] : null;
    const isAdBreak = Boolean(inter);
    return {
      stationName: store.stationName || 'CanalFlow',
      hostActive: remoteHostEnabled,
      vmixConnected: engine.vmixStatus.connected,
      isRunning: engine.playout.isRunning,
      autoFollow: engine.playout.autoFollow,
      overlayActive: engine.playout.overlayActive,
      emergencyActive: Boolean(engine.playout.emergencyActive),
      isAdBreak,
      dateKey: engine.playout.dateKey,
      currentBlockId: engine.currentBlock?.id || '',
      currentTitle: engine.currentBlock?.title || '',
      currentSubtitle: engine.currentBlock?.subtitle || '',
      currentDurationSec: isAdBreak
        ? activeAd?.durationSec || 0
        : engine.currentBlock?.durationSec || 0,
      currentElapsedSec: isAdBreak
        ? inter?.currentAdElapsedSec || 0
        : engine.playout.elapsedSec || 0,
      elapsedAnchorMs: isAdBreak
        ? inter?.adAnchorTimestampMs || Date.now()
        : engine.playout.anchorTimestampMs || Date.now(),
      nextBlockId: engine.nextBlock?.id || '',
      nextTitle: engine.nextBlock?.title || '',
      nextStartTime: engine.nextBlock?.startTime || '',
      adPodName: inter?.adPodName || '',
      adSpotLabel: activeAd?.title || '',
      lastError:
        engine.playout.qcAlert ||
        (engine.playout.pendingFixedBlock
          ? `En Vivo protegido: "${engine.playout.pendingFixedBlock.title}" (${engine.playout.pendingFixedBlock.startTime}) espera confirmación en cabina.`
          : '') ||
        engine.playout.lastError ||
        '',
      bgClockEnabled: engine.bgClockPrefs.enabled,
      virtualNowTitle: engine.virtualNow.block?.title || '',
      virtualNowElapsedSec: engine.virtualNow.elapsedSec || 0,
    };
  }, [
    engine.bgClockPrefs.enabled,
    engine.currentBlock,
    engine.nextBlock,
    engine.playout,
    engine.virtualNow.block?.title,
    engine.virtualNow.elapsedSec,
    engine.vmixStatus.connected,
    remoteHostEnabled,
    store.stationName,
  ]);

  const handleExecuteRemoteCommand = useCallback(
    async (cmd: RemoteCommand): Promise<{ ok: boolean; message: string }> => {
      appendActivityLog(
        `Orden remota: ${cmd.action}`,
        cmd.label || cmd.targetId || 'Control desde celular',
        'Móvil'
      );
      switch (cmd.action) {
        case 'PLAY_PAUSE': {
          const wasRunning = engine.playout.isRunning;
          await engine.togglePlayPause();
          return {
            ok: true,
            message: wasRunning ? 'Emisión pausada desde el móvil.' : 'Emisión reanudada desde el móvil.',
          };
        }
        case 'SYNC_WALL_CLOCK': {
          await engine.syncToWallClockNow();
          return { ok: true, message: 'Sincronizado al horario actual en vivo.' };
        }
        case 'TAKE_NEXT': {
          if (!engine.nextBlock) {
            return { ok: false, message: 'No hay un siguiente bloque programado.' };
          }
          await engine.takeBlockOnAir(engine.nextBlock, 0);
          return { ok: true, message: `Al aire: ${engine.nextBlock.title}` };
        }
        case 'TAKE_BLOCK': {
          const dayBlocks = engine.activeDay?.blocks || [];
          const target = dayBlocks.find((b) => b.id === cmd.targetId);
          if (!target) {
            return { ok: false, message: 'Bloque no encontrado en la parrilla activa.' };
          }
          await engine.takeBlockOnAir(target, 0);
          return { ok: true, message: `Al aire: ${target.title}` };
        }
        case 'TRIGGER_AD_BREAK': {
          if (!cmd.targetId) {
            return { ok: false, message: 'Selecciona una tanda publicitaria válida.' };
          }
          await engine.triggerAdBreak(cmd.targetId);
          return { ok: true, message: 'Tanda publicitaria enviada al aire.' };
        }
        case 'RESUME_PROGRAM': {
          await engine.resumeInterruptedProgram();
          return { ok: true, message: 'Retorno al programa principal ejecutado.' };
        }
        case 'TOGGLE_LOGO': {
          await engine.toggleOverlay();
          return {
            ok: true,
            message: engine.playout.overlayActive ? 'Logo ocultado.' : 'Logo activado.',
          };
        }
        case 'TOGGLE_AUTO_FOLLOW': {
          engine.toggleAutoFollow();
          return {
            ok: true,
            message: engine.playout.autoFollow
              ? 'Auto-Continuar desactivado.'
              : 'Auto-Continuar activado.',
          };
        }
        case 'EMERGENCY': {
          await engine.triggerEmergencySlate();
          return { ok: true, message: 'Cortinilla de Emergencia activada.' };
        }
        case 'REQUEST_REFRESH': {
          if (store.isCloudActive) {
            await store.reloadCloudWorkspace();
            return {
              ok: true,
              message:
                cmd.targetId === 'workspace'
                  ? 'Cambios de programación sincronizados en la PC.'
                  : 'Estado y programación de cabina actualizados.',
            };
          }
          return { ok: true, message: 'Estado de cabina actualizado.' };
        }
        default:
          return { ok: false, message: 'Orden no reconocida.' };
      }
    },
    [engine, store]
  );

  const remoteHost = useRemoteControlHost({
    uid: store.user?.uid || null,
    isCloudActive: store.isCloudActive,
    enabled: remoteHostEnabled,
    snapshot: remoteSnapshot,
    onExecuteCommand: handleExecuteRemoteCommand,
  });

  const handleSendBlockFromGrid = (block: ScheduleBlock) => {
    void engine.takeBlockOnAir(block, 0);
    setActiveSection('master');
  };

  const handleTriggerAdFromManager = (podId: string) => {
    void engine.triggerAdBreak(podId);
    setActiveSection('master');
  };

  const handleOpenScheduleDay = (dateKey: string) => {
    engine.setActiveDateKey(dateKey);
    setActiveSection('schedule');
  };

  const handleLaunchInstantDay = async (day: ScheduleDay, firstBlock: ScheduleBlock) => {
    await engine.takeBlockOnAir(firstBlock, 0, 'AUTO', day.dateKey, true);
    setActiveSection('master');
  };

  const handleClearScheduleRange = async (
    startDateKey: string,
    endDateKey: string,
    stopActivePlayout: boolean
  ) => {
    const removedKeys = await store.deleteScheduleDaysRange(startDateKey, endDateKey);
    if (stopActivePlayout) {
      engine.stopAndClearPlayoutIfDateInRange(removedKeys);
    }
    return removedKeys;
  };

  const handleDeleteAllScheduleDays = async () => {
    const removedKeys = await store.deleteAllScheduleDays();
    engine.stopAndClearPlayoutIfDateInRange(removedKeys);
    return removedKeys;
  };

  const handleResetLocalWorkspace = async () => {
    const removedKeys = await store.resetLocalWorkspace();
    engine.stopAndClearPlayoutIfDateInRange(removedKeys);
    return removedKeys;
  };

  const handleRestoreTrashEntry = async (entry: TrashEntry) => {
    switch (entry.kind) {
      case 'media': {
        const item = entry.payload as MediaItem;
        const exists = store.mediaItems.some((m) => m.id === item.id);
        await store.saveMediaItem(item, !exists);
        break;
      }
      case 'playlist': {
        const pl = entry.payload as Playlist;
        const exists = store.playlists.some((p) => p.id === pl.id);
        await store.savePlaylist(pl, !exists);
        break;
      }
      case 'adPod': {
        const pod = entry.payload as AdPod;
        const exists = store.adPods.some((p) => p.id === pod.id);
        await store.saveAdPod(pod, !exists);
        break;
      }
      case 'series': {
        const ser = entry.payload as Series;
        const exists = store.seriesList.some((s) => s.id === ser.id);
        await store.saveSeries(ser, !exists);
        break;
      }
      case 'dayTemplate': {
        const tpl = entry.payload as DayTemplate;
        const exists = store.dayTemplates.some((t) => t.id === tpl.id);
        await store.saveDayTemplate(tpl, !exists);
        break;
      }
      case 'scheduleDay': {
        const day = entry.payload as ScheduleDay;
        await store.saveScheduleDay(day);
        break;
      }
    }
    appendActivityLog('Restaurar de papelera', entry.title, 'PC');
  };

  const handleRelinkMediaPath = async (
    mediaId: string,
    newPath: string,
    newDurationSec?: number
  ) => {
    const item = store.mediaItems.find((m) => m.id === mediaId);
    if (!item) return;
    await store.saveMediaItem(
      {
        ...item,
        filePath: newPath,
        durationSec:
          typeof newDurationSec === 'number' && newDurationSec > 0
            ? Math.round(newDurationSec)
            : item.durationSec,
      },
      false
    );
    appendActivityLog('Reubicar archivo', item.title, 'PC');
  };

  const handleRelinkSeriesEpisodePath = async (
    seriesId: string,
    episodeId: string,
    newPath: string,
    newDurationSec?: number
  ) => {
    const ser = store.seriesList.find((s) => s.id === seriesId);
    if (!ser) return;
    const nextEps = ser.episodes.map((ep) =>
      ep.id === episodeId
        ? {
            ...ep,
            filePath: newPath,
            durationSec:
              typeof newDurationSec === 'number' && newDurationSec > 0
                ? Math.round(newDurationSec)
                : ep.durationSec,
          }
        : ep
    );
    await store.saveSeries({ ...ser, episodes: nextEps }, false);
    appendActivityLog('Reubicar capítulo', ser.title, 'PC');
  };

  return (
    <div className="min-h-screen bg-[#090A0D] text-slate-100 flex flex-col">
      {/* Unified MCR Console Top Bar */}
      <header className="h-14 px-4 lg:px-6 border-b border-white/[0.07] bg-[#0C0E13] flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Abrir menú lateral"
            className="lg:hidden p-1.5 text-slate-300 hover:text-white rounded-md hover:bg-white/[0.06]"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveSection('master');
            }}
            className="flex items-center gap-2 font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            <span
              className={`inline-block w-2 h-2 rounded-full ${
                engine.playout.isRunning ? 'bg-rose-500 animate-pulse' : 'bg-amber-500'
              }`}
              aria-hidden="true"
            />
            CanalFlow
          </a>
        </div>

        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="hidden sm:flex items-center gap-2.5 px-3.5 py-1.5 w-full max-w-md rounded-lg bg-[#090A0D] hover:bg-[#101218] border border-white/[0.08] text-xs text-slate-400 hover:text-slate-200 transition-colors"
        >
          <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <span className="truncate flex-1 text-left">Buscar sección, fecha, serie o video...</span>
          <span className="font-mono text-[10px] text-slate-500 border border-white/[0.1] rounded px-1.5 py-0.5 shrink-0">
            Ctrl+K
          </span>
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setPaletteOpen(true)}
            aria-label="Buscar"
            className="sm:hidden p-2 rounded-lg bg-white/[0.06] text-slate-200"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setVmixModalOpen(true)}
            disabled={operatorLocked}
            className="px-3.5 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-500 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            Configurar vMix
          </button>
        </div>
      </header>

      {/* Main Workspace Split */}
      <div className="flex-1 flex min-h-0 relative">
        {/* Desktop Sidebar */}
        <div className="hidden lg:flex">
          <Sidebar
            activeSection={activeSection}
            onSelectSection={setActiveSection}
            stationName={store.stationName}
            onUpdateStationName={store.updateStationName}
            now={engine.now}
            isOnAir={engine.playout.isRunning}
            isAdBreak={Boolean(engine.playout.interruptedProgram)}
            vmixConfig={store.vmixConfig}
            vmixConnected={engine.vmixStatus.connected}
            onOpenVmixModal={() => setVmixModalOpen(true)}
            operatorLocked={operatorLocked}
            onToggleOperatorLock={handleToggleOperatorLock}
            collapsed={sidebarCollapsed}
            onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
            hasPin={pinConfigured}
          />
        </div>

        {/* Mobile Drawer Sidebar */}
        {mobileMenuOpen && (
          <div className="lg:hidden fixed inset-y-14 left-0 z-40 flex">
            <Sidebar
              activeSection={activeSection}
              onSelectSection={(sec) => {
                setActiveSection(sec);
                setMobileMenuOpen(false);
              }}
              stationName={store.stationName}
              onUpdateStationName={store.updateStationName}
              now={engine.now}
              isOnAir={engine.playout.isRunning}
              isAdBreak={Boolean(engine.playout.interruptedProgram)}
              vmixConfig={store.vmixConfig}
              vmixConnected={engine.vmixStatus.connected}
              onOpenVmixModal={() => {
                setMobileMenuOpen(false);
                setVmixModalOpen(true);
              }}
              operatorLocked={operatorLocked}
              onToggleOperatorLock={handleToggleOperatorLock}
              hasPin={pinConfigured}
            />
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 overflow-y-auto p-5 lg:p-7 space-y-5">
          {/* Local-First / Optional Cloud Status Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-[#101218] border border-white/[0.07] rounded-lg text-xs">
            <div className="flex items-center gap-2.5 text-slate-300">
              {store.isCloudActive ? (
                <Cloud className="w-4 h-4 shrink-0 text-emerald-400" />
              ) : (
                <HardDrive className="w-4 h-4 shrink-0 text-emerald-400" />
              )}
              {store.isCloudActive && store.user ? (
                <span>
                  Nube activa solo para Control Móvil · Operador:{' '}
                  <strong className="text-white font-medium">
                    {store.user.displayName || 'Canal TV'}
                  </strong>
                </span>
              ) : (
                <span>
                  Modo 100% Local activo · Tus datos se guardan solo en esta PC (nada se envía a la nube)
                </span>
              )}
              {store.loadingCloud && (
                <span className="text-amber-400 ml-2">Cargando datos...</span>
              )}
              {store.syncError && (
                <span className="text-rose-400 ml-2">{store.syncError}</span>
              )}
              {bridgeWarning && (
                <span className="text-amber-300 ml-2">Puente local: {bridgeWarning}</span>
              )}
            </div>

            {store.isCloudActive && (
              <button
                type="button"
                onClick={() => {
                  handleToggleRemoteHost(false);
                  void store.disableCloudMode();
                }}
                className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white font-medium whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                Volver a 100% Local
              </button>
            )}
          </div>

          {activeSection === 'master' && (
            <MasterControlView
              playout={engine.playout}
              activeDay={engine.activeDay}
              scheduleDays={store.scheduleDays}
              currentBlock={engine.currentBlock}
              nextBlock={engine.nextBlock}
              adPods={store.adPods}
              mediaItems={store.mediaItems}
              vmixConfig={store.vmixConfig}
              commandLogs={engine.commandLogs}
              autoStartWaiting={engine.autoStartWaiting}
              onCancelAutoStart={engine.cancelAutoStartWaiting}
              onStartBroadcast={() => void engine.startBroadcast()}
              onStopBroadcast={() => void engine.stopBroadcast()}
              onTogglePlayPause={() => void engine.togglePlayPause()}
              onTakeBlock={(blk) => void engine.takeBlockOnAir(blk, 0)}
              onTriggerAdBreak={(podId) => void engine.triggerAdBreak(podId)}
              onTriggerEmergency={() => void engine.triggerEmergencySlate()}
              onResumeProgram={() => void engine.resumeInterruptedProgram()}
              onToggleAutoFollow={engine.toggleAutoFollow}
              onToggleOverlay={() => void engine.toggleOverlay()}
              onSelectDateKey={engine.setActiveDateKey}
              onScrubPosition={(sec) => void engine.scrubCurrentPosition(sec)}
              onOpenInstantDay={() => openInstantModal('now')}
              virtualNow={engine.virtualNow}
              bgClockPrefs={engine.bgClockPrefs}
              vmixConnected={engine.vmixStatus.connected}
              onUpdateBgClockPrefs={engine.updateBackgroundClockPrefs}
              onSyncToWallClockNow={() => void engine.syncToWallClockNow()}
              onToggleLiveHold={engine.toggleLiveHold}
              onConfirmPendingFixed={() => void engine.confirmPendingFixedBlock()}
              onDismissPendingFixed={engine.dismissPendingFixedBlock}
              onDeleteDay={(dateKey) => void handleClearScheduleRange(dateKey, dateKey, true)}
            />
          )}

          {activeSection === 'schedule' && (
            <ScheduleGridView
              scheduleDays={store.scheduleDays}
              mediaItems={store.mediaItems}
              mediaCategories={store.mediaCategories}
              seriesList={store.seriesList}
              playlists={store.playlists}
              adPods={store.adPods}
              ownerId={store.user?.uid || 'local_operator'}
              initialDateKey={engine.playout.dateKey}
              activePlayoutDateKey={engine.playout.dateKey}
              isPlayoutRunning={engine.playout.isRunning}
              onSaveDay={store.saveScheduleDay}
              onClearScheduleRange={handleClearScheduleRange}
              onSendBlockOnAir={handleSendBlockFromGrid}
              onOpenInstantDay={() => openInstantModal('now')}
              onOpenCalendarPlanner={(dateKey) => openInstantModal('calendar', dateKey)}
              trafficConfig={trafficConfig}
              onAdvanceSeriesEpisode={(seriesId, nextIdx) => {
                void store.advanceSeriesEpisodeCursor(seriesId, nextIdx);
              }}
              readOnly={operatorLocked}
            />
          )}

          {activeSection === 'generator' && (
            <AutoSchedulerView
              ownerId={store.user?.uid || 'local_operator'}
              templates={store.dayTemplates}
              mediaItems={store.mediaItems}
              mediaCategories={store.mediaCategories}
              seriesList={store.seriesList}
              playlists={store.playlists}
              adPods={store.adPods}
              existingDays={store.scheduleDays}
              trafficConfig={trafficConfig}
              onSaveTemplate={store.saveDayTemplate}
              onDeleteTemplate={store.deleteDayTemplate}
              onSaveGeneratedDays={store.saveGeneratedScheduleRange}
              onOpenScheduleDay={handleOpenScheduleDay}
              onImportFolderMedia={store.saveMediaItemsBatch}
              onSavePlaylist={store.savePlaylist}
              onSaveAdPod={store.saveAdPod}
              onApplyCatholicPreset={store.applyCatholicPreset}
            />
          )}

          {activeSection === 'ads' && (
            <AdsManagerView
              adPods={store.adPods}
              mediaItems={store.mediaItems}
              scheduleDays={store.scheduleDays}
              activeDateKey={engine.playout.dateKey}
              ownerId={store.user?.uid || 'local_operator'}
              trafficConfig={trafficConfig}
              onChangeTrafficConfig={handleSaveTrafficConfig}
              onSaveAdPod={store.saveAdPod}
              onDeleteAdPod={store.deleteAdPod}
              onTriggerAdBreakNow={handleTriggerAdFromManager}
              onImportFolderMedia={store.saveMediaItemsBatch}
            />
          )}

          {activeSection === 'series' && (
            <SeriesManagerView
              seriesList={store.seriesList}
              ownerId={store.user?.uid || 'local_operator'}
              onSaveSeries={store.saveSeries}
              onAdvanceEpisode={store.advanceSeriesEpisodeCursor}
              onDeleteSeries={store.deleteSeries}
              onOperationalPrefsChanged={handleOperationalPrefsChanged}
            />
          )}

          {activeSection === 'playlists' && (
            <PlaylistsView
              playlists={store.playlists}
              mediaItems={store.mediaItems}
              mediaCategories={store.mediaCategories}
              ownerId={store.user?.uid || 'local_operator'}
              onSavePlaylist={store.savePlaylist}
              onDeletePlaylist={store.deletePlaylist}
              onImportFolderMedia={store.saveMediaItemsBatch}
            />
          )}

          {activeSection === 'media' && (
            <MediaLibraryView
              mediaItems={store.mediaItems}
              mediaCategories={store.mediaCategories}
              ownerId={store.user?.uid || 'local_operator'}
              onAddCategory={store.addMediaCategory}
              onDeleteCategory={store.deleteMediaCategory}
              onSaveMedia={store.saveMediaItem}
              onSaveMediaBatch={store.saveMediaItemsBatch}
              onDeleteMedia={store.deleteMediaItem}
              onSavePlaylist={store.savePlaylist}
              onSaveAdPod={store.saveAdPod}
              onReplaceDailyMedia={store.replaceDailyMediaAndSync}
              onRefreshDailyMedia={store.refreshDailyMediaAndSync}
              onOperationalPrefsChanged={handleOperationalPrefsChanged}
            />
          )}

          {activeSection === 'asrun' && (
            <AsRunLogView
              logs={engine.asRunLogs}
              mediaItems={store.mediaItems}
              scheduleDays={store.scheduleDays}
              trafficConfig={trafficConfig}
              onClearLogs={engine.clearAsRunLogs}
            />
          )}

          {activeSection === 'cleanup' && (
            <CleanupAuditView
              mediaItems={store.mediaItems}
              mediaCategories={store.mediaCategories}
              seriesList={store.seriesList}
              playlists={store.playlists}
              adPods={store.adPods}
              dayTemplates={store.dayTemplates}
              scheduleDays={store.scheduleDays}
              trafficConfig={trafficConfig}
              autoPrunePastDays={autoPrunePastDays}
              onToggleAutoPrunePastDays={handleToggleAutoPrunePastDays}
              onPrunePastScheduleDays={store.prunePastScheduleDays}
              onDeleteAllScheduleDays={handleDeleteAllScheduleDays}
              onResetLocalWorkspace={handleResetLocalWorkspace}
              onCleanWorkspaceReferences={store.cleanWorkspaceReferences}
              onDeleteMediaItemsBatch={store.deleteMediaItemsBatch}
              onDeletePlaylist={store.deletePlaylist}
              onDeleteCategory={store.deleteMediaCategory}
              onAddCategory={store.addMediaCategory}
              onChangeTrafficConfig={handleSaveTrafficConfig}
            />
          )}

          {activeSection === 'system' && (
            <SystemHubView
              mediaItems={store.mediaItems}
              seriesList={store.seriesList}
              vmixConfig={store.vmixConfig}
              currentBlock={engine.currentBlock}
              nextBlock={engine.nextBlock}
              onRestoreTrashEntry={handleRestoreTrashEntry}
              onRelinkMediaPath={handleRelinkMediaPath}
              onRelinkSeriesEpisodePath={handleRelinkSeriesEpisodePath}
              onPinChanged={() => setPinConfigured(hasAdminPin())}
              onOperationalPrefsChanged={handleOperationalPrefsChanged}
            />
          )}

          {activeSection === 'remote' && (
            <RemoteSetupView
              isCloudActive={store.isCloudActive}
              userUid={store.user?.uid}
              userEmail={store.user?.email}
              userDisplayName={store.user?.displayName || store.user?.email}
              enabled={remoteHostEnabled}
              onToggleEnabled={handleToggleRemoteHost}
              lastPublishedAt={remoteHost.lastPublishedAt}
              hostError={remoteHost.hostError}
              recentLogs={remoteHost.recentLogs}
              onPublishNow={() => void remoteHost.pushStatusNow()}
              onSignIn={() => void store.signInWithGoogle()}
              localOnlyMode={store.localOnlyMode}
              cloudPendingPush={store.cloudPendingPush}
              onPushLocalToCloud={store.pushLocalWorkspaceToCloud}
              onReloadFromCloud={store.reloadCloudWorkspace}
              onDisableCloudMode={() => {
                handleToggleRemoteHost(false);
                void store.disableCloudMode();
              }}
            />
          )}
        </main>
      </div>

      <CommandPaletteModal
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onSelectSection={setActiveSection}
        onOpenScheduleDate={handleOpenScheduleDay}
        onOpenVmixModal={() => setVmixModalOpen(true)}
        onOpenInstantDay={() => openInstantModal('now')}
        operatorLocked={operatorLocked}
        scheduleDays={store.scheduleDays}
        seriesList={store.seriesList}
        playlists={store.playlists}
        mediaItems={store.mediaItems}
      />

      {pinModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPinModalOpen(false)}
        >
          <form
            onSubmit={(e) => void handleConfirmUnlockPin(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xs bg-[#111827] border border-slate-700 rounded-2xl p-5 space-y-4"
          >
            <div className="flex items-center gap-2 text-white font-semibold text-sm">
              <KeyRound className="w-4 h-4 text-amber-400" />
              Desbloquear Modo Administrador
            </div>
            <p className="text-xs text-slate-400">
              Ingresa el PIN de cabina para habilitar la edición completa.
            </p>
            <input
              type="password"
              inputMode="numeric"
              autoFocus
              maxLength={6}
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value.replace(/\D/g, ''))}
              placeholder="••••"
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2.5 text-center font-mono text-lg tracking-[0.4em] text-white focus:outline-none focus:border-amber-500"
            />
            {pinError && <div className="text-xs text-red-400 text-center">{pinError}</div>}
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPinModalOpen(false)}
                className="flex-1 py-2 rounded-lg bg-slate-800 text-slate-300 text-xs font-medium"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="flex-1 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
              >
                Desbloquear
              </button>
            </div>
          </form>
        </div>
      )}

      <VmixConnectionModal
        open={vmixModalOpen}
        onClose={() => setVmixModalOpen(false)}
        stationName={store.stationName}
        onUpdateStationName={store.updateStationName}
        config={store.vmixConfig}
        status={engine.vmixStatus}
        onSaveConfig={store.saveVmixConfig}
        onTestConnection={engine.testVmixConnection}
        onExportBackup={store.exportWorkspaceBackup}
        onImportBackup={store.importWorkspaceBackup}
      />

      <InstantDayModal
        open={instantDayOpen}
        onClose={() => setInstantDayOpen(false)}
        ownerId={store.user?.uid || 'local_operator'}
        mediaItems={store.mediaItems}
        mediaCategories={store.mediaCategories}
        playlists={store.playlists}
        adPods={store.adPods}
        scheduleDays={store.scheduleDays}
        todayDay={
          store.scheduleDays.find(
            (d) =>
              d.dateKey ===
              getBroadcastDateKey(new Date(), loadV3Settings().broadcastDayStartHour)
          ) || null
        }
        initialTab={instantDayTab}
        initialDateKey={instantDayDateKey}
        onImportFolderMedia={store.saveMediaItemsBatch}
        onSavePlaylist={store.savePlaylist}
        onSaveAdPod={store.saveAdPod}
        onSaveDay={store.saveScheduleDay}
        onLaunchOnAir={handleLaunchInstantDay}
        onOpenDayInSchedule={handleOpenScheduleDay}
      />
    </div>
  );
}

export default function App() {
  const searchParams =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const isBannerMode = searchParams?.get('banner') === '1';
  const isRemoteMode = searchParams?.get('remote') === '1';

  if (isBannerMode) {
    return (
      <ErrorBoundary>
        <BannerOverlayPage />
      </ErrorBoundary>
    );
  }

  if (isRemoteMode) {
    return (
      <ErrorBoundary>
        <MobileRemoteView />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <BroadcastWorkspace />
    </ErrorBoundary>
  );
}
