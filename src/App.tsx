import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Cloud, LogIn, LogOut, Menu, X } from 'lucide-react';
import { AdsManagerView } from './components/AdsManagerView';
import { AsRunLogView } from './components/AsRunLogView';
import { AutoSchedulerView } from './components/AutoSchedulerView';
import { BroadcastOverlayPage } from './components/BroadcastOverlayPage';
import { ErrorBoundary } from './components/ErrorBoundary';
import { GraphicsTickerView } from './components/GraphicsTickerView';
import { InstantDayModal } from './components/InstantDayModal';
import { MasterControlView } from './components/MasterControlView';
import { MediaLibraryView } from './components/MediaLibraryView';
import { PlaylistsView } from './components/PlaylistsView';
import { ScheduleGridView } from './components/ScheduleGridView';
import { SeriesManagerView } from './components/SeriesManagerView';
import { Sidebar } from './components/Sidebar';
import { VmixConnectionModal } from './components/VmixConnectionModal';
import { useBroadcastStore } from './hooks/useBroadcastStore';
import { usePlayoutEngine } from './hooks/usePlayoutEngine';
import {
  AppSection,
  CustomOverlayTitle,
  GraphicsLiveSnapshot,
  OverlayGraphicsConfig,
  ScheduleBlock,
  ScheduleDay,
} from './types/broadcast';
import {
  loadGraphicsConfig,
  pushGraphicsStateToLocalServer,
  saveGraphicsConfig,
  writeGraphicsSnapshot,
} from './utils/graphicsConfig';
import {
  loadTrafficConfig,
  saveTrafficConfig,
  TrafficConfig,
} from './utils/trafficConfig';
import { getDateKey, timecodeToSeconds } from './utils/timecode';
import { setVmixOverlayState, setVmixTitleText } from './utils/vmixApi';
import {
  loadLocalBroadcastPrefs,
  saveLocalBroadcastPrefs,
} from './utils/operatorPrefs';

const DAILY_REFRESH_KEY = 'canalflow_last_daily_refresh_date_v1';

function BroadcastWorkspace() {
  const store = useBroadcastStore();
  const [activeSection, setActiveSection] = useState<AppSection>('master');
  const [vmixModalOpen, setVmixModalOpen] = useState(false);
  const [instantDayOpen, setInstantDayOpen] = useState(false);
  const [instantDayTab, setInstantDayTab] = useState<'now' | 'calendar'>('now');
  const [instantDayDateKey, setInstantDayDateKey] = useState<string>(() => getDateKey(new Date()));
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [operatorLocked, setOperatorLocked] = useState<boolean>(
    () => loadLocalBroadcastPrefs().operatorModeLocked
  );
  const [bridgeWarning, setBridgeWarning] = useState<string | null>(null);
  const dailyRefreshInFlightRef = useRef(false);

  const handleToggleOperatorLock = useCallback(() => {
    setOperatorLocked((prev) => {
      const next = !prev;
      const cur = loadLocalBroadcastPrefs();
      saveLocalBroadcastPrefs({ ...cur, operatorModeLocked: next });
      if (next && activeSection !== 'master' && activeSection !== 'schedule' && activeSection !== 'asrun') {
        setActiveSection('master');
      }
      return next;
    });
  }, [activeSection]);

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
    setInstantDayDateKey(dateKey || getDateKey(new Date()));
    setInstantDayOpen(true);
  };

  const handleDailyRefreshCheck = useCallback(
    (wallNow: Date) => {
      if (!store.vmixConfig.autoRefreshDailyVideos || dailyRefreshInFlightRef.current) {
        return;
      }
      const todayKey = getDateKey(wallNow);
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

  const handleSaveTrafficConfig = useCallback((next: TrafficConfig) => {
    setTrafficConfig(next);
    saveTrafficConfig(next);
  }, []);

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

  const [graphicsConfig, setGraphicsConfig] = useState<OverlayGraphicsConfig>(() =>
    loadGraphicsConfig()
  );
  const [nowVisible, setNowVisible] = useState(false);
  const [nextVisible, setNextVisible] = useState(false);

  const lastNowBlockIdRef = useRef<string | null>(null);
  const nowNextTriggerAtMsRef = useRef<number | null>(null);
  const prevRepeatMinRef = useRef<number>(Math.max(0, Number(graphicsConfig.nowPlayingRepeatMin) || 0));
  const lastUpNextBlockIdRef = useRef<string | null>(null);
  const prevPlayoutRunningRef = useRef<boolean>(false);
  const prevAdBreakActiveRef = useRef<boolean>(false);
  const prevPlayoutDateKeyRef = useRef<string>('');
  const nowHideTimerRef = useRef<number | null>(null);
  const nextHideTimerRef = useRef<number | null>(null);
  const latestNowStateRef = useRef({
    autoShow: graphicsConfig.nowPlayingAutoShow,
    repeatMin: Math.max(0, Number(graphicsConfig.nowPlayingRepeatMin) || 0),
    durationSec: Math.max(0, Number(graphicsConfig.nowPlayingDurationSec) || 0),
    isAdBreakActive: false,
    nowVisible: false,
    nextVisible: false,
    isRunning: false,
    vmixAnyVideoRunning: false,
  });
  const latestToggleNowRef = useRef<(forceVisible?: boolean) => Promise<boolean>>(async () => false);
  const latestToggleNextRef = useRef<(forceVisible?: boolean) => Promise<boolean>>(async () => false);

  const liveSnapshotRef = useRef<GraphicsLiveSnapshot | null>(null);

  const handleSaveGraphicsConfig = useCallback(
    (next: OverlayGraphicsConfig) => {
      setGraphicsConfig(next);
      saveGraphicsConfig(next);
      if (liveSnapshotRef.current) {
        void pushGraphicsStateToLocalServer(next, liveSnapshotRef.current, store.vmixConfig);
      }
    },
    [store.vmixConfig]
  );

  const isAdBreakActive = Boolean(engine.playout.interruptedProgram);

  const autoNowTitle = engine.currentBlock?.title || store.stationName;
  const autoNowSubtitle = isAdBreakActive
    ? 'Pausa comercial'
    : engine.currentBlock?.subtitle ||
      (engine.currentBlock?.sourceType === 'series_episode'
        ? 'Serie en emisión'
        : engine.currentBlock?.sourceType === 'playlist_item'
          ? 'Bloque de programación'
          : engine.currentBlock?.sourceType === 'filler'
            ? 'Relleno del canal'
            : 'Programación regular');
  const nowStartTime = engine.currentBlock?.startTime?.slice(0, 8) || '';

  const autoNextTitle = engine.nextBlock?.title || '';
  const autoNextSubtitle = engine.nextBlock
    ? engine.nextBlock.startTime
      ? `A las ${engine.nextBlock.startTime.slice(0, 5)}`
      : engine.nextBlock.subtitle || 'Próximo programa'
    : '';
  const autoNextStartTime = engine.nextBlock?.startTime?.slice(0, 8) || '';

  const nowTitle = graphicsConfig.nowPlayingCustomTitle?.trim() || autoNowTitle;
  const nowSubtitle = graphicsConfig.nowPlayingCustomSubtitle?.trim() || autoNowSubtitle;
  const nextTitle = graphicsConfig.upNextCustomTitle?.trim() || autoNextTitle;
  const nextSubtitle = graphicsConfig.upNextCustomSubtitle?.trim() || autoNextSubtitle;
  const nextStartTime = graphicsConfig.upNextCustomTime?.trim() || autoNextStartTime;
  const customTitles = useMemo(
    () => graphicsConfig.customTitles || [],
    [graphicsConfig.customTitles]
  );

  const liveSnapshot = useMemo<GraphicsLiveSnapshot>(
    () => ({
      stationName: store.stationName,
      isOnAir: engine.playout.isRunning,
      isAdBreak: isAdBreakActive,
      nowTitle,
      nowSubtitle,
      nowStartTime,
      nextTitle,
      nextSubtitle,
      nextStartTime,
      nowVisible,
      nextVisible,
      customTitles,
      updatedAtMs: Date.now(),
    }),
    [
      customTitles,
      engine.playout.isRunning,
      isAdBreakActive,
      nextStartTime,
      nextSubtitle,
      nextTitle,
      nextVisible,
      nowStartTime,
      nowSubtitle,
      nowTitle,
      nowVisible,
      store.stationName,
    ]
  );

  liveSnapshotRef.current = liveSnapshot;

  // Publish live graphics snapshot for standalone vMix Browser Input overlays (local + server + bridge)
  useEffect(() => {
    writeGraphicsSnapshot(liveSnapshot);
    void pushGraphicsStateToLocalServer(graphicsConfig, liveSnapshot, store.vmixConfig);
  }, [graphicsConfig, liveSnapshot, store.vmixConfig]);

  const dispatchVmixOverlay = useCallback(
    async (
      label: string,
      visible: boolean,
      channel: number,
      inputNumber: number,
      texts?: { field?: string; value: string }[]
    ): Promise<{ ok: boolean; detail: string }> => {
      const fnName = visible ? `OverlayInput${channel}In` : `OverlayInput${channel}Out`;

      if (inputNumber <= 0) {
        const detail = `${label}: Input inválido (#${inputNumber}). Configura un Input de vMix válido.`;
        engine.appendLog(fnName, { Input: inputNumber }, false, detail);
        return { ok: false, detail };
      }

      if (store.vmixConfig.connectionMode === 'simulator') {
        const detail = `Modo Simulador activo: ${label} (${fnName} Input #${inputNumber}) no se envió a un vMix real.`;
        engine.appendLog(fnName, { Input: inputNumber }, true, detail);
        return { ok: true, detail };
      }

      const matchedInput = engine.vmixStatus.inputs.find((inp) => inp.number === inputNumber);
      if (visible && engine.vmixStatus.connected && engine.vmixStatus.inputs.length > 0 && !matchedInput) {
        const detail = `${label}: El Input #${inputNumber} no existe en vMix. Elige un Input existente o créalo como XAML nativo / Imagen PNG.`;
        engine.appendLog(fnName, { Input: inputNumber }, false, detail);
        return { ok: false, detail };
      }

      const targetRef: string | number = matchedInput?.key || inputNumber;
      const isTitleInput = matchedInput ? /gt|title|xaml/i.test(matchedInput.type) : false;

      if (visible && isTitleInput && texts && texts.length > 0) {
        for (const t of texts) {
          if (t.field && t.field.trim()) {
            const textRes = await setVmixTitleText(store.vmixConfig, targetRef, t.field, t.value);
            engine.appendLog(
              'SetText',
              { Input: inputNumber, SelectedName: t.field, Value: t.value.slice(0, 40) },
              textRes.ok,
              textRes.detail
            );
          }
        }
      }

      const res = await setVmixOverlayState(
        store.vmixConfig,
        visible,
        channel,
        targetRef
      );
      engine.appendLog(
        fnName,
        visible ? { Input: inputNumber } : {},
        res.ok,
        res.ok
          ? `${label}: ${visible ? `ACTIVADO en Overlay ${channel} (Input #${inputNumber})` : `DESACTIVADO Overlay ${channel}`}`
          : `${label}: ${res.detail}`
      );
      if (res.ok) {
        window.setTimeout(() => {
          void engine.testVmixConnection();
        }, 250);
      }
      return res;
    },
    [engine, store.vmixConfig]
  );

  const handlePushVmixNowNextText = useCallback(async () => {
    if (store.vmixConfig.connectionMode === 'simulator') return;
    const nowMatched = engine.vmixStatus.inputs.find(
      (inp) => inp.number === graphicsConfig.nowPlayingOverlayInputNumber
    );
    if (graphicsConfig.nowPlayingOverlayInputNumber > 0) {
      const targetRef = nowMatched?.key || graphicsConfig.nowPlayingOverlayInputNumber;
      if (graphicsConfig.nowPlayingVmixTitleField) {
        await setVmixTitleText(
          store.vmixConfig,
          targetRef,
          graphicsConfig.nowPlayingVmixTitleField,
          graphicsConfig.nowPlayingLabel
        );
      }
      if (graphicsConfig.nowPlayingVmixProgramField) {
        await setVmixTitleText(
          store.vmixConfig,
          targetRef,
          graphicsConfig.nowPlayingVmixProgramField,
          nowTitle
        );
      }
    }

    const nextMatched = engine.vmixStatus.inputs.find(
      (inp) => inp.number === graphicsConfig.upNextOverlayInputNumber
    );
    if (graphicsConfig.upNextOverlayInputNumber > 0) {
      const targetRef = nextMatched?.key || graphicsConfig.upNextOverlayInputNumber;
      if (graphicsConfig.upNextVmixTitleField) {
        await setVmixTitleText(
          store.vmixConfig,
          targetRef,
          graphicsConfig.upNextVmixTitleField,
          graphicsConfig.upNextLabel
        );
      }
      if (graphicsConfig.upNextVmixProgramField) {
        await setVmixTitleText(
          store.vmixConfig,
          targetRef,
          graphicsConfig.upNextVmixProgramField,
          nextTitle || 'Próxima emisión'
        );
      }
      if (graphicsConfig.upNextVmixTimeField) {
        await setVmixTitleText(
          store.vmixConfig,
          targetRef,
          graphicsConfig.upNextVmixTimeField,
          nextStartTime ? nextStartTime.slice(0, 5) : ''
        );
      }
    }
  }, [
    engine.vmixStatus.inputs,
    graphicsConfig.nowPlayingLabel,
    graphicsConfig.nowPlayingOverlayInputNumber,
    graphicsConfig.nowPlayingVmixProgramField,
    graphicsConfig.nowPlayingVmixTitleField,
    graphicsConfig.upNextLabel,
    graphicsConfig.upNextOverlayInputNumber,
    graphicsConfig.upNextVmixProgramField,
    graphicsConfig.upNextVmixTimeField,
    graphicsConfig.upNextVmixTitleField,
    nextStartTime,
    nextTitle,
    nowTitle,
    store.vmixConfig,
  ]);

  const handlePushCustomTitle = useCallback(
    async (item: CustomOverlayTitle) => {
      if (store.vmixConfig.connectionMode === 'simulator' || item.inputNumber <= 0) return;
      const matched = engine.vmixStatus.inputs.find((inp) => inp.number === item.inputNumber);
      const targetRef = matched?.key || item.inputNumber;
      if (item.vmixTitleField) {
        await setVmixTitleText(store.vmixConfig, targetRef, item.vmixTitleField, item.badge);
      }
      if (item.vmixProgramField) {
        await setVmixTitleText(store.vmixConfig, targetRef, item.vmixProgramField, item.title);
      }
      if (item.vmixSubtitleField && item.subtitle) {
        await setVmixTitleText(store.vmixConfig, targetRef, item.vmixSubtitleField, item.subtitle);
      }
    },
    [engine.vmixStatus.inputs, store.vmixConfig]
  );

  const handleToggleCustomTitle = useCallback(
    async (titleId: string, forceVisible?: boolean) => {
      const list = graphicsConfig.customTitles || [];
      const item = list.find((t) => t.id === titleId);
      if (!item) return;
      const nextVis = forceVisible !== undefined ? forceVisible : !item.visible;
      const updatedList = list.map((t) => (t.id === titleId ? { ...t, visible: nextVis } : t));
      handleSaveGraphicsConfig({ ...graphicsConfig, customTitles: updatedList });

      if (item.inputNumber > 0) {
        await dispatchVmixOverlay(
          item.badge || item.title || 'Título personalizado',
          nextVis,
          item.overlayChannel,
          item.inputNumber,
          [
            { field: item.vmixTitleField, value: item.badge },
            { field: item.vmixProgramField, value: item.title },
            ...(item.vmixSubtitleField
              ? [{ field: item.vmixSubtitleField, value: item.subtitle }]
              : []),
          ]
        );
      }
    },
    [dispatchVmixOverlay, graphicsConfig, handleSaveGraphicsConfig]
  );

  const handleToggleNowPlayingLive = useCallback(
    async (forceVisible?: boolean): Promise<boolean> => {
      if (nowHideTimerRef.current) {
        window.clearTimeout(nowHideTimerRef.current);
        nowHideTimerRef.current = null;
      }
      const next = forceVisible !== undefined ? forceVisible : !nowVisible;
      const sharedChannel =
        graphicsConfig.nowPlayingOverlayChannel === graphicsConfig.upNextOverlayChannel;
      // Avoid sending OverlayInputXOut if the other title is currently occupying the shared channel
      if (!next && sharedChannel && latestNowStateRef.current.nextVisible) {
        setNowVisible(false);
        return true;
      }
      if (next && sharedChannel && latestNowStateRef.current.nextVisible) {
        if (nextHideTimerRef.current) {
          window.clearTimeout(nextHideTimerRef.current);
          nextHideTimerRef.current = null;
        }
        setNextVisible(false);
      }
      const res = await dispatchVmixOverlay(
        'Estás viendo',
        next,
        graphicsConfig.nowPlayingOverlayChannel,
        graphicsConfig.nowPlayingOverlayInputNumber,
        [
          { field: graphicsConfig.nowPlayingVmixTitleField, value: graphicsConfig.nowPlayingLabel },
          { field: graphicsConfig.nowPlayingVmixProgramField, value: nowTitle },
        ]
      );
      const ok = store.vmixConfig.connectionMode === 'simulator' || res.ok;
      if (ok) {
        setNowVisible(next);
      }
      return ok;
    },
    [
      dispatchVmixOverlay,
      graphicsConfig.nowPlayingLabel,
      graphicsConfig.nowPlayingOverlayChannel,
      graphicsConfig.nowPlayingOverlayInputNumber,
      graphicsConfig.nowPlayingVmixProgramField,
      graphicsConfig.nowPlayingVmixTitleField,
      graphicsConfig.upNextOverlayChannel,
      nowTitle,
      nowVisible,
      store.vmixConfig.connectionMode,
    ]
  );

  const handleToggleUpNextLive = useCallback(
    async (forceVisible?: boolean): Promise<boolean> => {
      if (nextHideTimerRef.current) {
        window.clearTimeout(nextHideTimerRef.current);
        nextHideTimerRef.current = null;
      }
      const next = forceVisible !== undefined ? forceVisible : !nextVisible;
      const sharedChannel =
        graphicsConfig.nowPlayingOverlayChannel === graphicsConfig.upNextOverlayChannel;
      // Avoid sending OverlayInputXOut if the other title is currently occupying the shared channel
      if (!next && sharedChannel && latestNowStateRef.current.nowVisible) {
        setNextVisible(false);
        return true;
      }
      if (next && sharedChannel && latestNowStateRef.current.nowVisible) {
        if (nowHideTimerRef.current) {
          window.clearTimeout(nowHideTimerRef.current);
          nowHideTimerRef.current = null;
        }
        setNowVisible(false);
      }
      const res = await dispatchVmixOverlay(
        'A continuación',
        next,
        graphicsConfig.upNextOverlayChannel,
        graphicsConfig.upNextOverlayInputNumber,
        [
          { field: graphicsConfig.upNextVmixTitleField, value: graphicsConfig.upNextLabel },
          { field: graphicsConfig.upNextVmixProgramField, value: nextTitle || 'Próxima emisión' },
          {
            field: graphicsConfig.upNextVmixTimeField,
            value: nextStartTime ? nextStartTime.slice(0, 5) : '',
          },
        ]
      );
      const ok = store.vmixConfig.connectionMode === 'simulator' || res.ok;
      if (ok) {
        setNextVisible(next);
      }
      return ok;
    },
    [
      dispatchVmixOverlay,
      graphicsConfig.nowPlayingOverlayChannel,
      graphicsConfig.upNextLabel,
      graphicsConfig.upNextOverlayChannel,
      graphicsConfig.upNextOverlayInputNumber,
      graphicsConfig.upNextVmixProgramField,
      graphicsConfig.upNextVmixTimeField,
      graphicsConfig.upNextVmixTitleField,
      nextStartTime,
      nextTitle,
      nextVisible,
      store.vmixConfig.connectionMode,
    ]
  );


  const activeVmixInput = useMemo(() => {
    if (!engine.vmixStatus.connected || !engine.vmixStatus.activeInput) return null;
    return engine.vmixStatus.inputs.find((i) => i.number === engine.vmixStatus.activeInput) || null;
  }, [engine.vmixStatus.activeInput, engine.vmixStatus.connected, engine.vmixStatus.inputs]);

  const vmixAnyVideoRunning = useMemo(() => {
    if (!engine.vmixStatus.connected || store.vmixConfig.connectionMode === 'simulator') {
      return false;
    }
    return Boolean(
      activeVmixInput &&
        activeVmixInput.state === 'Running' &&
        activeVmixInput.durationMs > 2000 &&
        !/gt|title|xaml|browser|image|colour|color/i.test(activeVmixInput.type)
    );
  }, [activeVmixInput, engine.vmixStatus.connected, store.vmixConfig.connectionMode]);

  // Keep refs updated for stable wall-clock timers (avoids effect tear-down on every tick/render)
  useEffect(() => {
    latestNowStateRef.current = {
      autoShow: graphicsConfig.nowPlayingAutoShow,
      repeatMin: Math.max(0, Number(graphicsConfig.nowPlayingRepeatMin) || 0),
      durationSec: Math.max(0, Number(graphicsConfig.nowPlayingDurationSec) || 0),
      isAdBreakActive,
      nowVisible,
      nextVisible,
      isRunning: engine.playout.isRunning,
      vmixAnyVideoRunning,
    };
  }, [
    engine.playout.isRunning,
    graphicsConfig.nowPlayingAutoShow,
    graphicsConfig.nowPlayingDurationSec,
    graphicsConfig.nowPlayingRepeatMin,
    isAdBreakActive,
    nextVisible,
    nowVisible,
    vmixAnyVideoRunning,
  ]);

  useEffect(() => {
    latestToggleNowRef.current = handleToggleNowPlayingLive;
  }, [handleToggleNowPlayingLive]);

  useEffect(() => {
    latestToggleNextRef.current = handleToggleUpNextLive;
  }, [handleToggleUpNextLive]);

  // Reset block trigger refs on play restart, day rollover, or return from ad break
  useEffect(() => {
    const wasRunning = prevPlayoutRunningRef.current;
    const wasAdBreak = prevAdBreakActiveRef.current;
    const prevDateKey = prevPlayoutDateKeyRef.current;

    if (
      (!wasRunning && engine.playout.isRunning) ||
      (prevDateKey && prevDateKey !== engine.playout.dateKey) ||
      (wasAdBreak && !isAdBreakActive)
    ) {
      lastNowBlockIdRef.current = null;
      if (!wasRunning && engine.playout.isRunning) {
        lastUpNextBlockIdRef.current = null;
      }
      if (prevDateKey && prevDateKey !== engine.playout.dateKey) {
        lastUpNextBlockIdRef.current = null;
      }
    }

    if (isAdBreakActive && !wasAdBreak) {
      if (nowHideTimerRef.current) {
        window.clearTimeout(nowHideTimerRef.current);
        nowHideTimerRef.current = null;
      }
      if (nextHideTimerRef.current) {
        window.clearTimeout(nextHideTimerRef.current);
        nextHideTimerRef.current = null;
      }
      const hadNow = latestNowStateRef.current.nowVisible;
      const hadNext = latestNowStateRef.current.nextVisible;
      if (hadNow || hadNext) {
        latestNowStateRef.current.nowVisible = false;
        latestNowStateRef.current.nextVisible = false;
        setNowVisible(false);
        setNextVisible(false);
        if (hadNow) {
          void dispatchVmixOverlay(
            'Estás viendo',
            false,
            graphicsConfig.nowPlayingOverlayChannel,
            graphicsConfig.nowPlayingOverlayInputNumber
          );
        }
        if (
          hadNext &&
          (!hadNow ||
            graphicsConfig.upNextOverlayChannel !== graphicsConfig.nowPlayingOverlayChannel)
        ) {
          void dispatchVmixOverlay(
            'A continuación',
            false,
            graphicsConfig.upNextOverlayChannel,
            graphicsConfig.upNextOverlayInputNumber
          );
        }
      }
    }

    prevPlayoutRunningRef.current = engine.playout.isRunning;
    prevAdBreakActiveRef.current = isAdBreakActive;
    prevPlayoutDateKeyRef.current = engine.playout.dateKey;
  }, [
    dispatchVmixOverlay,
    engine.playout.dateKey,
    engine.playout.isRunning,
    graphicsConfig.nowPlayingOverlayChannel,
    graphicsConfig.nowPlayingOverlayInputNumber,
    graphicsConfig.upNextOverlayChannel,
    graphicsConfig.upNextOverlayInputNumber,
    isAdBreakActive,
  ]);


  // Helper to show "Estás viendo" and start its hide timer only AFTER vMix confirms OverlayIn
  const triggerNowWithAutoHide = useCallback(() => {
    if (latestNowStateRef.current.isAdBreakActive) return;
    const { durationSec } = latestNowStateRef.current;
    if (nowHideTimerRef.current) {
      window.clearTimeout(nowHideTimerRef.current);
      nowHideTimerRef.current = null;
    }
    void latestToggleNowRef.current(true).then((ok) => {
      if (!ok) return;
      if (latestNowStateRef.current.isAdBreakActive) {
        void latestToggleNowRef.current(false);
        return;
      }
      if (durationSec > 0) {
        if (nowHideTimerRef.current) window.clearTimeout(nowHideTimerRef.current);
        nowHideTimerRef.current = window.setTimeout(() => {
          nowHideTimerRef.current = null;
          if (!latestNowStateRef.current.isAdBreakActive) {
            void latestToggleNowRef.current(false);
          }
        }, durationSec * 1000);
      }
    });
  }, []);

  // Show "Estás viendo" immediately when a new program block starts in playout
  useEffect(() => {
    if (!graphicsConfig.nowPlayingAutoShow || !engine.playout.isRunning || isAdBreakActive) {
      return;
    }
    const block = engine.currentBlock;
    if (!block?.id || block.id === lastNowBlockIdRef.current) return;

    lastNowBlockIdRef.current = block.id;
    const { repeatMin } = latestNowStateRef.current;
    if (repeatMin > 0) {
      nowNextTriggerAtMsRef.current = Date.now() + repeatMin * 60_000;
    } else {
      nowNextTriggerAtMsRef.current = null;
    }

    triggerNowWithAutoHide();
  }, [
    engine.currentBlock,
    engine.playout.isRunning,
    graphicsConfig.nowPlayingAutoShow,
    isAdBreakActive,
    triggerNowWithAutoHide,
  ]);

  // Bulletproof wall-clock repeat timer for "Estás viendo" (runs during playout OR manual vMix video playback)
  useEffect(() => {
    const tick = () => {
      const {
        autoShow,
        repeatMin,
        isAdBreakActive: adActive,
        isRunning,
        vmixAnyVideoRunning: vmixPlaying,
        nowVisible: currentlyVisible,
      } = latestNowStateRef.current;
      const activelyBroadcasting = isRunning || vmixPlaying;
      if (!autoShow || repeatMin <= 0 || adActive || !activelyBroadcasting) {
        nowNextTriggerAtMsRef.current = null;
        prevRepeatMinRef.current = repeatMin;
        return;
      }

      const nowMs = Date.now();
      if (prevRepeatMinRef.current !== repeatMin || nowNextTriggerAtMsRef.current === null) {
        prevRepeatMinRef.current = repeatMin;
        nowNextTriggerAtMsRef.current = nowMs + repeatMin * 60_000;
      }

      const remainingSec = Math.ceil((nowNextTriggerAtMsRef.current - nowMs) / 1000);
      if (remainingSec <= 0) {
        nowNextTriggerAtMsRef.current = nowMs + repeatMin * 60_000;
        if (!currentlyVisible) {
          triggerNowWithAutoHide();
        }
      }
    };

    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [triggerNowWithAutoHide]);

  // Auto-show "A continuación" shortly before current program ends (uses real vMix duration/position when matched)
  useEffect(() => {
    if (
      !graphicsConfig.upNextAutoShow ||
      !engine.playout.isRunning ||
      isAdBreakActive ||
      !engine.currentBlock ||
      !engine.nextBlock
    ) {
      return;
    }

    // Re-arm if block was restarted from the beginning
    if (engine.playout.elapsedSec <= 2 && lastUpNextBlockIdRef.current === engine.currentBlock.id) {
      lastUpNextBlockIdRef.current = null;
    }

    // Prefer real vMix playback timecode when the active input matches the current program block
    let totalSec = engine.currentBlock.durationSec;
    let currentElapsedSec = engine.playout.elapsedSec;
    if (activeVmixInput && activeVmixInput.durationMs > 5000) {
      const blockFile = (engine.currentBlock.filePath.split(/[/\\]/).pop() || '').toLowerCase();
      const inputTitle = (activeVmixInput.title || '').toLowerCase();
      const blockTitle = (engine.currentBlock.title || '').toLowerCase();
      const blockInputNum = (engine.currentBlock.vmixInputName || '').trim();
      const matchesBlock =
        (blockFile && inputTitle.includes(blockFile)) ||
        (blockTitle && inputTitle.includes(blockTitle)) ||
        (blockInputNum && String(activeVmixInput.number) === blockInputNum) ||
        !/gt|title|xaml|browser|image|colour|color/i.test(activeVmixInput.type);
      if (matchesBlock && activeVmixInput.positionMs >= 0 && activeVmixInput.durationMs >= activeVmixInput.positionMs) {
        totalSec = activeVmixInput.durationMs / 1000;
        currentElapsedSec = activeVmixInput.positionMs / 1000;
      }
    }

    const remainingSec = Math.max(0, totalSec - currentElapsedSec);
    // Avoid firing "A continuación" immediately at t=0 on short blocks/bumpers
    const configuredLead = Math.max(5, Number(graphicsConfig.upNextLeadSec) || 180);
    const effectiveLeadSec =
      totalSec <= configuredLead + 15
        ? Math.max(5, Math.floor(totalSec * 0.35))
        : configuredLead;
    const minElapsedSec = Math.min(5, Math.max(1, Math.floor(totalSec * 0.2)));

    if (
      currentElapsedSec >= minElapsedSec &&
      remainingSec <= effectiveLeadSec &&
      remainingSec > 1 &&
      lastUpNextBlockIdRef.current !== engine.currentBlock.id
    ) {
      lastUpNextBlockIdRef.current = engine.currentBlock.id;
      const hideAfterSec = Math.max(0, Number(graphicsConfig.upNextDurationSec) || 0);
      if (nextHideTimerRef.current) {
        window.clearTimeout(nextHideTimerRef.current);
        nextHideTimerRef.current = null;
      }
      void latestToggleNextRef.current(true).then((ok) => {
        if (ok && hideAfterSec > 0) {
          if (nextHideTimerRef.current) window.clearTimeout(nextHideTimerRef.current);
          nextHideTimerRef.current = window.setTimeout(() => {
            nextHideTimerRef.current = null;
            void latestToggleNextRef.current(false);
          }, hideAfterSec * 1000);
        }
      });
    }
  }, [
    activeVmixInput,
    engine.currentBlock,
    engine.nextBlock,
    engine.playout.elapsedSec,
    engine.playout.isRunning,
    graphicsConfig.upNextAutoShow,
    graphicsConfig.upNextDurationSec,
    graphicsConfig.upNextLeadSec,
    isAdBreakActive,
  ]);

  // Cleanup overlay timers on unmount
  useEffect(() => {
    return () => {
      if (nowHideTimerRef.current) window.clearTimeout(nowHideTimerRef.current);
      if (nextHideTimerRef.current) window.clearTimeout(nextHideTimerRef.current);
    };
  }, []);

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

  return (
    <div className="min-h-screen bg-[#0B0F17] text-slate-100 flex flex-col">
      {/* Strict 3-Zone Top Bar */}
      <header className="h-14 px-6 border-b border-slate-800/80 bg-[#0E131D] flex items-center justify-between gap-8 shrink-0">
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Abrir menú lateral"
            className="lg:hidden p-1.5 text-slate-300 hover:text-white rounded-md hover:bg-slate-800"
          >
            {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveSection('master');
            }}
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            CanalFlow
          </a>
        </div>

        <nav
          className="hidden md:flex items-center gap-6 text-xs font-medium text-slate-300"
          aria-label="Navegación rápida"
        >
          <button
            type="button"
            onClick={() => setActiveSection('master')}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'master' ? 'text-amber-400' : ''
            }`}
          >
            Emisión en Vivo
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('schedule')}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'schedule' ? 'text-amber-400' : ''
            }`}
          >
            Horarios Fijos
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('generator')}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'generator' ? 'text-amber-400' : ''
            }`}
          >
            Generador Mensual
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('graphics')}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'graphics' ? 'text-amber-400' : ''
            }`}
          >
            Rótulos
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('ads')}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'ads' ? 'text-amber-400' : ''
            }`}
          >
            Publicidad
          </button>
          <button
            type="button"
            onClick={() => setActiveSection('series')}
            className={`hover:text-white transition-colors whitespace-nowrap shrink-0 ${
              activeSection === 'series' ? 'text-amber-400' : ''
            }`}
          >
            Series
          </button>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setVmixModalOpen(true)}
            className="px-4 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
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
            />
          </div>
        )}

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 overflow-y-auto p-6 lg:p-8 space-y-6">
          {/* Cloud Sync / Operator Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-[#111827] border border-slate-800/80 rounded-lg text-xs">
            <div className="flex items-center gap-2.5 text-slate-300">
              <Cloud
                className={`w-4 h-4 shrink-0 ${
                  store.isCloudActive ? 'text-emerald-400' : 'text-slate-400'
                }`}
              />
              {store.isCloudActive && store.user ? (
                <span>
                  Sincronizado en la nube · Operador:{' '}
                  <strong className="text-white font-medium">
                    {store.user.displayName || 'Canal TV'}
                  </strong>
                </span>
              ) : (
                <span>
                  Modo local activo · Inicia sesión con Google para respaldar parrillas, series y pautas en la nube
                </span>
              )}
              {store.loadingCloud && (
                <span className="text-amber-400 ml-2">Cargando datos...</span>
              )}
              {store.syncError && (
                <span className="text-red-400 ml-2">{store.syncError}</span>
              )}
              {bridgeWarning && (
                <span className="text-amber-300 ml-2">Puente local: {bridgeWarning}</span>
              )}
            </div>

            <div>
              {store.isCloudActive ? (
                <button
                  type="button"
                  onClick={() => void store.signOutUser()}
                  className="inline-flex items-center gap-1.5 text-slate-300 hover:text-white font-medium whitespace-nowrap"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  Cerrar sesión
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void store.signInWithGoogle()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-md font-medium whitespace-nowrap"
                >
                  <LogIn className="w-3.5 h-3.5 text-amber-400" />
                  Conectar Cuenta Google
                </button>
              )}
            </div>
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
              nowOverlayVisible={nowVisible}
              nextOverlayVisible={nextVisible}
              nowOverlayChannel={graphicsConfig.nowPlayingOverlayChannel}
              nextOverlayChannel={graphicsConfig.upNextOverlayChannel}
              onToggleNowOverlay={() => void handleToggleNowPlayingLive()}
              onToggleNextOverlay={() => void handleToggleUpNextLive()}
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

          {activeSection === 'graphics' && (
            <GraphicsTickerView
              config={graphicsConfig}
              snapshot={liveSnapshot}
              vmixConfig={store.vmixConfig}
              autoNowTitle={autoNowTitle}
              autoNowSubtitle={autoNowSubtitle}
              autoNextTitle={autoNextTitle}
              autoNextSubtitle={autoNextSubtitle}
              autoNextStartTime={autoNextStartTime}
              onChangeConfig={handleSaveGraphicsConfig}
              onToggleNowLive={(visible) => {
                void handleToggleNowPlayingLive(visible);
              }}
              onToggleNextLive={(visible) => {
                void handleToggleUpNextLive(visible);
              }}
              onPushVmixNowNextText={handlePushVmixNowNextText}
              onToggleCustomTitle={(id, visible) => {
                void handleToggleCustomTitle(id, visible);
              }}
              onPushCustomTitle={handlePushCustomTitle}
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
            />
          )}

          {activeSection === 'asrun' && (
            <AsRunLogView
              logs={engine.asRunLogs}
              mediaItems={store.mediaItems}
              trafficConfig={trafficConfig}
              onClearLogs={engine.clearAsRunLogs}
            />
          )}
        </main>
      </div>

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
          store.scheduleDays.find((d) => d.dateKey === getDateKey(new Date())) || null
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
  const overlayMode = useMemo<'now' | 'next' | 'all' | null>(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('overlay');
    if (raw === 'now' || raw === 'next' || raw === 'all') {
      return raw;
    }
    return null;
  }, []);

  if (overlayMode) {
    return (
      <ErrorBoundary>
        <BroadcastOverlayPage mode={overlayMode} />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <BroadcastWorkspace />
    </ErrorBoundary>
  );
}
