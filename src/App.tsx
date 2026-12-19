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
  GraphicsLiveSnapshot,
  ScheduleBlock,
  ScheduleDay,
  TickerGraphicsConfig,
} from './types/broadcast';
import {
  buildOverlayUrl,
  fetchAllRssFeeds,
  loadGraphicsConfig,
  pushGraphicsStateToServer,
  RssFetchResult,
  saveGraphicsConfig,
  saveGraphicsLiveSnapshot,
  savePngAssetToBridge,
  saveXamlAssetToBridge,
} from './utils/graphicsConfig';
import { getDateKey, pad2, timecodeToSeconds } from './utils/timecode';
import {
  addVmixBrowserInput,
  addVmixLocalAssetInput,
  reloadVmixBrowserInput,
  setVmixInputImage,
  setVmixOverlayState,
  setVmixTitleText,
} from './utils/vmixApi';
import {
  buildNativeXamlTitle,
  computeTickerLayoutMetrics,
  getPngFilename,
  getXamlFilename,
  renderOverlayPngDataUrl,
} from './utils/vmixNativeAssets';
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

  const engine = usePlayoutEngine({
    scheduleDays: store.scheduleDays,
    mediaItems: store.mediaItems,
    adPods: store.adPods,
    seriesList: store.seriesList,
    vmixConfig: store.vmixConfig,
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

  const [graphicsConfig, setGraphicsConfig] = useState<TickerGraphicsConfig>(() =>
    loadGraphicsConfig()
  );
  const [rssStatuses, setRssStatuses] = useState<RssFetchResult[]>([]);
  const [rssLoading, setRssLoading] = useState(false);
  const [tickerVisible, setTickerVisible] = useState<boolean>(
    () => loadGraphicsConfig().tickerEnabled
  );
  const [nowVisible, setNowVisible] = useState(false);
  const [nextVisible, setNextVisible] = useState(false);
  const [overlayFeedback, setOverlayFeedback] = useState<{
    ok: boolean;
    message: string;
    at: string;
  } | null>(null);
  const [nowNextAppearanceSec, setNowNextAppearanceSec] = useState<number | null>(null);

  const lastNowBlockIdRef = useRef<string | null>(null);
  const nowNextTriggerAtMsRef = useRef<number | null>(null);
  const prevRepeatMinRef = useRef<number>(Math.max(0, Number(graphicsConfig.nowPlayingRepeatMin) || 0));
  const lastUpNextBlockIdRef = useRef<string | null>(null);
  const prevPlayoutRunningRef = useRef<boolean>(false);
  const prevAdBreakActiveRef = useRef<boolean>(false);
  const prevPlayoutDateKeyRef = useRef<string>('');
  const tickerStepOffsetRef = useRef<number>(0);
  const tickerStepInFlightRef = useRef<boolean>(false);
  const tickerRotateIdxRef = useRef<number>(0);
  const lastTickerPushedKeyRef = useRef<string>('');
  const lastTickerPushedTextRef = useRef<string>('');
  const tickerMarqueeTextRef = useRef<string>('');
  const tickerRotationItemsRef = useRef<string[]>([]);
  const graphicsConfigRef = useRef(graphicsConfig);
  const vmixConfigRef = useRef(store.vmixConfig);
  const liveSnapshotRef = useRef<GraphicsLiveSnapshot | null>(null);
  const nowHideTimerRef = useRef<number | null>(null);
  const nextHideTimerRef = useRef<number | null>(null);
  const prevTickerEffectiveRef = useRef<boolean | null>(null);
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

  const recordOverlayFeedback = useCallback((ok: boolean, message: string) => {
    const d = new Date();
    const at = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    setOverlayFeedback({ ok, message, at });
  }, []);

  const handleSaveGraphicsConfig = useCallback((next: TickerGraphicsConfig) => {
    setGraphicsConfig(next);
    saveGraphicsConfig(next);
    void pushGraphicsStateToServer({ config: next }, store.vmixConfig);
    setTickerVisible(next.tickerEnabled);
  }, [store.vmixConfig]);

  const refreshRssFeeds = useCallback(async () => {
    if (graphicsConfig.rssFeeds.filter((f) => f.enabled && f.url.trim()).length === 0) {
      setRssStatuses([]);
      return;
    }
    setRssLoading(true);
    try {
      const results = await fetchAllRssFeeds(graphicsConfig.rssFeeds, 10);
      setRssStatuses(results);
    } finally {
      setRssLoading(false);
    }
  }, [graphicsConfig.rssFeeds]);

  const rssHeadlines = useMemo(() => {
    const out: { title: string; source: string; link?: string }[] = [];
    for (const feed of rssStatuses) {
      if (!feed.ok) continue;
      for (const item of feed.items) {
        if (item.title.trim()) {
          out.push({ title: item.title.trim(), source: item.source, link: item.link });
        }
      }
    }
    return out;
  }, [rssStatuses]);

  const isAdBreakActive = Boolean(engine.playout.interruptedProgram);
  const effectiveTickerVisible =
    tickerVisible && (!isAdBreakActive || graphicsConfig.tickerKeepOnDuringAds);

  const nowTitle = engine.currentBlock?.title || store.stationName;
  const nowSubtitle = isAdBreakActive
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

  const nextTitle = engine.nextBlock?.title || '';
  const nextSubtitle = engine.nextBlock
    ? engine.nextBlock.startTime
      ? `A las ${engine.nextBlock.startTime.slice(0, 5)}`
      : engine.nextBlock.subtitle || 'Próximo programa'
    : '';
  const nextStartTime = engine.nextBlock?.startTime?.slice(0, 8) || '';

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
      tickerVisible: effectiveTickerVisible,
      headlines: rssHeadlines,
      updatedAtMs: Date.now(),
    }),
    [
      effectiveTickerVisible,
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
      rssHeadlines,
      store.stationName,
    ]
  );

  const tickerRotationItems = useMemo(() => {
    const manual = (graphicsConfig.tickerManualMessages || []).map((s) => s.trim()).filter(Boolean);
    const rss = rssHeadlines.map((h) => h.title.trim()).filter(Boolean);
    const combined = [...manual, ...rss];
    return combined.length > 0 ? combined : ['Señal en vivo · Noticias católicas'];
  }, [graphicsConfig.tickerManualMessages, rssHeadlines]);

  const tickerMarqueeText = useMemo(() => {
    const sep = graphicsConfig.tickerSeparator || '   ✦   ';
    return tickerRotationItems.join(sep) + sep;
  }, [graphicsConfig.tickerSeparator, tickerRotationItems]);

  // Keep latest ticker & config refs fresh without tearing down active intervals
  tickerMarqueeTextRef.current = tickerMarqueeText;
  tickerRotationItemsRef.current = tickerRotationItems;
  graphicsConfigRef.current = graphicsConfig;
  vmixConfigRef.current = store.vmixConfig;
  liveSnapshotRef.current = liveSnapshot;

  // Publish live graphics snapshot for standalone vMix Browser Input overlays (local + server + bridge)
  useEffect(() => {
    saveGraphicsLiveSnapshot(liveSnapshot);
    void pushGraphicsStateToServer(
      { config: graphicsConfig, snapshot: liveSnapshot },
      store.vmixConfig
    );
  }, [graphicsConfig, liveSnapshot, store.vmixConfig]);

  // Periodic RSS polling
  const feedSignature = graphicsConfig.rssFeeds
    .map((f) => `${f.id}:${f.enabled ? 1 : 0}:${f.url}`)
    .join('|');
  useEffect(() => {
    void refreshRssFeeds();
    const intervalMs = Math.max(2, graphicsConfig.tickerRefreshMin || 15) * 60 * 1000;
    const timer = window.setInterval(() => {
      void refreshRssFeeds();
    }, intervalMs);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedSignature, graphicsConfig.tickerRefreshMin]);

  const dispatchVmixOverlay = useCallback(
    async (
      label: string,
      visible: boolean,
      channel: number,
      inputNumber: number,
      texts?: { field?: string; value: string }[],
      pngMode?: 'ticker' | 'now' | 'next' | 'all'
    ): Promise<{ ok: boolean; detail: string }> => {
      const fnName = visible ? `OverlayInput${channel}In` : `OverlayInput${channel}Out`;

      if (inputNumber <= 0) {
        const detail = `${label}: Input inválido (#${inputNumber}). Configura un Input de vMix válido.`;
        engine.appendLog(fnName, { Input: inputNumber }, false, detail);
        recordOverlayFeedback(false, detail);
        return { ok: false, detail };
      }

      if (store.vmixConfig.connectionMode === 'simulator') {
        const detail = `Modo Simulador activo: ${label} (${fnName} Input #${inputNumber}) no se envió a un vMix real. Cambia a Puente local o Directo en "Configurar vMix".`;
        engine.appendLog(fnName, { Input: inputNumber }, true, detail);
        recordOverlayFeedback(false, detail);
        return { ok: true, detail };
      }

      const matchedInput = engine.vmixStatus.inputs.find((inp) => inp.number === inputNumber);
      if (visible && engine.vmixStatus.connected && engine.vmixStatus.inputs.length > 0 && !matchedInput) {
        const detail = `${label}: El Input #${inputNumber} no existe en vMix. Elige un Input existente o créalo como XAML nativo / Imagen PNG.`;
        engine.appendLog(fnName, { Input: inputNumber }, false, detail);
        recordOverlayFeedback(false, detail);
        return { ok: false, detail };
      }

      const targetRef: string | number = matchedInput?.key || inputNumber;
      const isTitleInput = matchedInput
        ? /gt|title|xaml/i.test(matchedInput.type)
        : false;
      const isImageInput = matchedInput
        ? /^image$/i.test(matchedInput.type)
        : false;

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

      if (visible && isImageInput && pngMode && store.vmixConfig.connectionMode === 'bridge') {
        const dataUrl = renderOverlayPngDataUrl(pngMode, graphicsConfig, liveSnapshot);
        if (dataUrl) {
          const saveRes = await savePngAssetToBridge(
            pngMode,
            getPngFilename(pngMode),
            dataUrl,
            store.vmixConfig
          );
          if (saveRes.ok && saveRes.filePath) {
            const imgRes = await setVmixInputImage(store.vmixConfig, targetRef, saveRes.filePath);
            engine.appendLog('SetImage', { Input: inputNumber, Value: saveRes.filePath }, imgRes.ok, imgRes.detail);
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
      recordOverlayFeedback(
        res.ok,
        res.ok
          ? `${label} ${visible ? `activado en vMix (Overlay ${channel} · Input #${inputNumber})` : `ocultado en vMix (Overlay ${channel})`}.`
          : `Error vMix en ${label} (Overlay ${channel} · Input #${inputNumber}): ${res.detail}`
      );
      if (res.ok) {
        // Refresh XML overlay status quickly so the badge reflects real vMix state
        window.setTimeout(() => {
          void engine.testVmixConnection();
        }, 250);
      }
      return res;
    },
    [engine, graphicsConfig, liveSnapshot, recordOverlayFeedback, store.vmixConfig]
  );

  const handleCreateBrowserInput = useCallback(
    async (mode: 'ticker' | 'now' | 'next' | 'all') => {
      const url = buildOverlayUrl(mode, store.vmixConfig, graphicsConfig.overlayKeyMode);
      const res = await addVmixBrowserInput(store.vmixConfig, url);
      engine.appendLog('AddInput', { Value: `Browser|${url}` }, res.ok, res.detail);
      recordOverlayFeedback(res.ok, res.detail);
      if (res.ok && res.inputNumber) {
        const patch: Partial<TickerGraphicsConfig> =
          mode === 'ticker' || mode === 'all'
            ? { tickerOverlayInputNumber: res.inputNumber }
            : mode === 'now'
              ? { nowPlayingOverlayInputNumber: res.inputNumber }
              : { upNextOverlayInputNumber: res.inputNumber };
        handleSaveGraphicsConfig({ ...graphicsConfig, ...patch });
        void engine.testVmixConnection();
      }
    },
    [engine, graphicsConfig, handleSaveGraphicsConfig, recordOverlayFeedback, store.vmixConfig]
  );

  const handleCreateNativeXamlInput = useCallback(
    async (mode: 'ticker' | 'now' | 'next') => {
      const xaml = buildNativeXamlTitle(mode, graphicsConfig, liveSnapshot);
      const fileName = getXamlFilename(mode);
      const saveRes = await saveXamlAssetToBridge(mode, fileName, xaml, store.vmixConfig);
      if (!saveRes.ok || !saveRes.filePath) {
        recordOverlayFeedback(false, saveRes.error || 'No se pudo guardar el archivo .xaml en el puente local.');
        return;
      }
      const addRes = await addVmixLocalAssetInput(store.vmixConfig, 'Xaml', saveRes.filePath);
      engine.appendLog('AddInput', { Value: `Xaml|${saveRes.filePath}` }, addRes.ok, addRes.detail);
      recordOverlayFeedback(addRes.ok, addRes.detail);
      if (addRes.ok && addRes.inputNumber) {
        const patch: Partial<TickerGraphicsConfig> =
          mode === 'ticker'
            ? {
                tickerOverlayInputNumber: addRes.inputNumber,
                tickerVmixBadgeField: 'Badge.Text',
                tickerVmixTextField: 'Headline.Text',
                tickerVmixClockField: 'Clock.Text',
              }
            : mode === 'now'
              ? {
                  nowPlayingOverlayInputNumber: addRes.inputNumber,
                  nowPlayingVmixTitleField: 'Label.Text',
                  nowPlayingVmixProgramField: 'Program.Text',
                }
              : {
                  upNextOverlayInputNumber: addRes.inputNumber,
                  upNextVmixTitleField: 'Label.Text',
                  upNextVmixProgramField: 'Program.Text',
                  upNextVmixTimeField: 'Time.Text',
                };
        handleSaveGraphicsConfig({ ...graphicsConfig, ...patch });
        void engine.testVmixConnection();
      }
    },
    [engine, graphicsConfig, handleSaveGraphicsConfig, liveSnapshot, recordOverlayFeedback, store.vmixConfig]
  );

  const handleCreatePngOverlayInput = useCallback(
    async (mode: 'ticker' | 'now' | 'next' | 'all') => {
      const dataUrl = renderOverlayPngDataUrl(mode, graphicsConfig, liveSnapshot);
      if (!dataUrl) {
        recordOverlayFeedback(false, 'No se pudo renderizar la imagen PNG transparente.');
        return;
      }
      const saveRes = await savePngAssetToBridge(mode, getPngFilename(mode), dataUrl, store.vmixConfig);
      if (!saveRes.ok || !saveRes.filePath) {
        recordOverlayFeedback(false, saveRes.error || 'No se pudo guardar el PNG en el puente local.');
        return;
      }
      const addRes = await addVmixLocalAssetInput(store.vmixConfig, 'Image', saveRes.filePath);
      engine.appendLog('AddInput', { Value: `Image|${saveRes.filePath}` }, addRes.ok, addRes.detail);
      recordOverlayFeedback(addRes.ok, addRes.detail);
      if (addRes.ok && addRes.inputNumber) {
        const patch: Partial<TickerGraphicsConfig> =
          mode === 'ticker' || mode === 'all'
            ? { tickerOverlayInputNumber: addRes.inputNumber }
            : mode === 'now'
              ? { nowPlayingOverlayInputNumber: addRes.inputNumber }
              : { upNextOverlayInputNumber: addRes.inputNumber };
        handleSaveGraphicsConfig({ ...graphicsConfig, ...patch });
        void engine.testVmixConnection();
      }
    },
    [engine, graphicsConfig, handleSaveGraphicsConfig, liveSnapshot, recordOverlayFeedback, store.vmixConfig]
  );

  const handleReloadBrowserInput = useCallback(
    async (mode: 'ticker' | 'now' | 'next' | 'all') => {
      const targetNum =
        mode === 'now'
          ? graphicsConfig.nowPlayingOverlayInputNumber
          : mode === 'next'
            ? graphicsConfig.upNextOverlayInputNumber
            : graphicsConfig.tickerOverlayInputNumber;
      const matched = engine.vmixStatus.inputs.find((i) => i.number === targetNum);
      const url = buildOverlayUrl(mode, store.vmixConfig, graphicsConfig.overlayKeyMode);
      const res = await reloadVmixBrowserInput(store.vmixConfig, matched?.key || targetNum, url);
      engine.appendLog('BrowserReload', { Input: targetNum, Value: url }, res.ok, res.detail);
      recordOverlayFeedback(
        res.ok,
        res.ok
          ? `URL forzada y recargada en Input #${targetNum}: ${url}`
          : `Error al recargar Browser Input #${targetNum}: ${res.detail}`
      );
    },
    [engine, graphicsConfig, recordOverlayFeedback, store.vmixConfig]
  );

  const handleToggleTickerLive = useCallback(
    async (forceVisible?: boolean) => {
      const next = forceVisible !== undefined ? forceVisible : !tickerVisible;
      const effectiveNext = next && (!isAdBreakActive || graphicsConfig.tickerKeepOnDuringAds);
      const clockNow = new Date();
      const clockText = `${pad2(clockNow.getHours())}:${pad2(clockNow.getMinutes())}`;
      const motionMode = graphicsConfig.tickerMotionMode || 'step';
      if (effectiveNext) {
        tickerStepOffsetRef.current = 0;
        tickerRotateIdxRef.current = 0;
        lastTickerPushedTextRef.current = '';
      }
      const initialWinLen = computeTickerLayoutMetrics(graphicsConfig).stepWinChars;
      const initialTickerText =
        motionMode === 'scroll'
          ? tickerMarqueeText
          : motionMode === 'step'
            ? (tickerMarqueeText + tickerMarqueeText).slice(0, initialWinLen)
            : tickerRotationItems[0] || '';
      const res = await dispatchVmixOverlay(
        'Ticker RSS',
        effectiveNext,
        graphicsConfig.tickerOverlayChannel,
        graphicsConfig.tickerOverlayInputNumber,
        [
          { field: graphicsConfig.tickerVmixBadgeField || 'Badge.Text', value: graphicsConfig.tickerLabel },
          { field: graphicsConfig.tickerVmixTextField || 'Headline.Text', value: initialTickerText },
          { field: graphicsConfig.tickerVmixClockField || 'Clock.Text', value: clockText },
        ],
        'ticker'
      );
      if (effectiveNext && (res.ok || store.vmixConfig.connectionMode === 'simulator')) {
        lastTickerPushedTextRef.current = motionMode === 'scroll' ? tickerMarqueeText : '';
      }
      prevTickerEffectiveRef.current = effectiveNext;
      if (store.vmixConfig.connectionMode === 'simulator' || res.ok) {
        setTickerVisible(next);
      }
    },
    [
      dispatchVmixOverlay,
      graphicsConfig.tickerKeepOnDuringAds,
      graphicsConfig.tickerLabel,
      graphicsConfig.tickerMotionMode,
      graphicsConfig.tickerOverlayChannel,
      graphicsConfig.tickerOverlayInputNumber,
      graphicsConfig.tickerVmixBadgeField,
      graphicsConfig.tickerVmixClockField,
      graphicsConfig.tickerVmixTextField,
      isAdBreakActive,
      store.vmixConfig.connectionMode,
      tickerMarqueeText,
      tickerRotationItems,
      tickerVisible,
    ]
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
        ],
        'now'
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
        ],
        'next'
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

  // Sync ticker overlay with ad break policy (only when effective visibility actually changes)
  useEffect(() => {
    if (prevTickerEffectiveRef.current === null) {
      prevTickerEffectiveRef.current = effectiveTickerVisible;
      return;
    }
    if (prevTickerEffectiveRef.current === effectiveTickerVisible) return;
    prevTickerEffectiveRef.current = effectiveTickerVisible;
    void dispatchVmixOverlay(
      'Ticker RSS',
      effectiveTickerVisible,
      graphicsConfig.tickerOverlayChannel,
      graphicsConfig.tickerOverlayInputNumber,
      undefined,
      'ticker'
    );
  }, [
    dispatchVmixOverlay,
    effectiveTickerVisible,
    graphicsConfig.tickerOverlayChannel,
    graphicsConfig.tickerOverlayInputNumber,
  ]);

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
            graphicsConfig.nowPlayingOverlayInputNumber,
            undefined,
            'now'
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
            graphicsConfig.upNextOverlayInputNumber,
            undefined,
            'next'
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

  // Primitive ticker input signature so 1-second vMix XML polling NEVER resets ticker timers/offsets
  const tickerMatchedInput = engine.vmixStatus.inputs.find(
    (i) => i.number === graphicsConfig.tickerOverlayInputNumber
  );
  const tickerTargetRef = tickerMatchedInput
    ? tickerMatchedInput.key || String(tickerMatchedInput.number)
    : '';
  const tickerInputType = tickerMatchedInput?.type || '';
  const tickerTextFieldsSig = (tickerMatchedInput?.textFields || []).map((f) => f.name).join('|');
  const tickerMotionMode = graphicsConfig.tickerMotionMode || 'step';

  const resolveTickerTextField = useCallback((configuredField?: string): string => {
    const names = tickerTextFieldsSig ? tickerTextFieldsSig.split('|').filter(Boolean) : [];
    const clean = (configuredField || '').trim();
    if (names.length === 0) return clean || 'Headline.Text';
    if (clean && names.includes(clean)) return clean;
    const preferred = names.find((n) => /headline|ticker|message|text|body|scroll/i.test(n));
    return preferred || names[0] || clean || 'Headline.Text';
  }, [tickerTextFieldsSig]);

  // Auto-sync Catholic RSS headlines on native vMix XAML/GT Title or Image PNG inputs (scroll / step / rotate)
  useEffect(() => {
    if (!effectiveTickerVisible || store.vmixConfig.connectionMode === 'simulator') return;
    if (!tickerTargetRef) return;
    const isTitle = /gt|title|xaml/i.test(tickerInputType);
    const isImage = /^image$/i.test(tickerInputType) && store.vmixConfig.connectionMode === 'bridge';
    if (!isTitle && !isImage) return;

    const inputInstanceKey = `${tickerTargetRef}|${tickerInputType}|${tickerMotionMode}|${tickerTextFieldsSig}`;
    if (lastTickerPushedKeyRef.current !== inputInstanceKey) {
      lastTickerPushedKeyRef.current = inputInstanceKey;
      lastTickerPushedTextRef.current = '';
    }

    const pushBadgeAndClock = () => {
      if (!isTitle) return;
      const cfg = graphicsConfigRef.current;
      const d = new Date();
      const clockText = `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
      const fieldNames = tickerTextFieldsSig ? tickerTextFieldsSig.split('|').filter(Boolean) : [];
      if (
        cfg.tickerVmixBadgeField &&
        (fieldNames.length === 0 || fieldNames.includes(cfg.tickerVmixBadgeField))
      ) {
        void setVmixTitleText(
          vmixConfigRef.current,
          tickerTargetRef,
          cfg.tickerVmixBadgeField,
          cfg.tickerLabel || 'NOTICIAS CATÓLICAS'
        );
      }
      if (
        cfg.tickerVmixClockField &&
        (fieldNames.length === 0 || fieldNames.includes(cfg.tickerVmixClockField))
      ) {
        void setVmixTitleText(
          vmixConfigRef.current,
          tickerTargetRef,
          cfg.tickerVmixClockField,
          clockText
        );
      }
    };

    // 1) Native WPF / GT marquee scroll: push full text ONLY when it actually changes so animation never resets
    if (isTitle && tickerMotionMode === 'scroll') {
      const pushIfChanged = () => {
        const cfg = graphicsConfigRef.current;
        const targetField = resolveTickerTextField(cfg.tickerVmixTextField);
        const latestText = tickerMarqueeTextRef.current;
        if (targetField && latestText && latestText !== lastTickerPushedTextRef.current) {
          lastTickerPushedTextRef.current = latestText;
          void setVmixTitleText(vmixConfigRef.current, tickerTargetRef, targetField, latestText);
        }
      };
      pushBadgeAndClock();
      pushIfChanged();
      const clockTimer = window.setInterval(() => {
        pushBadgeAndClock();
        pushIfChanged();
      }, 30_000);
      return () => window.clearInterval(clockTimer);
    }

    // 2) Fast, non-clipping step-scroll driven by CanalFlow via SetText with in-flight guard
    if (isTitle && tickerMotionMode === 'step') {
      pushBadgeAndClock();
      const speedNorm = Math.max(25, Math.min(180, Number(graphicsConfig.tickerSpeedSec) || 65));
      const stepChars = speedNorm <= 45 ? 4 : speedNorm <= 80 ? 3 : 2;
      const stepMs = Math.max(70, Math.min(240, Math.round(speedNorm * 1.45)));
      const pushStep = () => {
        if (tickerStepInFlightRef.current) return;
        const cfg = graphicsConfigRef.current;
        const targetField = resolveTickerTextField(cfg.tickerVmixTextField);
        if (!targetField) return;
        const winLen = computeTickerLayoutMetrics(cfg).stepWinChars;
        const base = tickerMarqueeTextRef.current || 'Señal en vivo · Noticias católicas';
        const doubled = base + base;
        const safeOffset = tickerStepOffsetRef.current % Math.max(1, base.length);
        const slice = doubled.slice(safeOffset, safeOffset + winLen);
        tickerStepOffsetRef.current = (safeOffset + stepChars) % Math.max(1, base.length);
        tickerStepInFlightRef.current = true;
        void setVmixTitleText(vmixConfigRef.current, tickerTargetRef, targetField, slice).finally(() => {
          tickerStepInFlightRef.current = false;
        });
      };
      pushStep();
      const stepTimer = window.setInterval(pushStep, stepMs);
      const clockTimer = window.setInterval(pushBadgeAndClock, 30_000);
      return () => {
        window.clearInterval(stepTimer);
        window.clearInterval(clockTimer);
        tickerStepInFlightRef.current = false;
      };
    }

    // 3) Rotate full headline one by one (XAML rotate mode or Image PNG)
    const pushHeadline = () => {
      const items = tickerRotationItemsRef.current;
      const safeItems = items.length > 0 ? items : ['Señal en vivo · Noticias católicas'];
      const headline = safeItems[tickerRotateIdxRef.current % safeItems.length] || '';
      tickerRotateIdxRef.current = (tickerRotateIdxRef.current + 1) % safeItems.length;
      const cfg = graphicsConfigRef.current;
      if (isTitle) {
        pushBadgeAndClock();
        const targetField = resolveTickerTextField(cfg.tickerVmixTextField);
        if (targetField) {
          void setVmixTitleText(vmixConfigRef.current, tickerTargetRef, targetField, headline);
        }
      } else if (isImage && liveSnapshotRef.current) {
        const dataUrl = renderOverlayPngDataUrl('ticker', cfg, liveSnapshotRef.current, headline);
        if (dataUrl) {
          void savePngAssetToBridge('ticker', getPngFilename('ticker'), dataUrl, vmixConfigRef.current).then(
            (saved) => {
              if (saved.ok && saved.filePath) {
                void setVmixInputImage(vmixConfigRef.current, tickerTargetRef, saved.filePath);
              }
            }
          );
        }
      }
    };

    pushHeadline();
    const rotateMs = Math.max(4, Math.min(60, Number(graphicsConfig.tickerRotateSec) || 8)) * 1000;
    const timer = window.setInterval(pushHeadline, rotateMs);
    return () => window.clearInterval(timer);
  }, [
    effectiveTickerVisible,
    graphicsConfig.tickerMotionMode,
    graphicsConfig.tickerRotateSec,
    graphicsConfig.tickerSpeedSec,
    resolveTickerTextField,
    store.vmixConfig.connectionMode,
    tickerInputType,
    tickerMotionMode,
    tickerTargetRef,
    tickerTextFieldsSig,
  ]);

  // Push updated marquee text in scroll mode only when content actually changes (no timer tear-down)
  useEffect(() => {
    if (!effectiveTickerVisible || store.vmixConfig.connectionMode === 'simulator') return;
    if (!tickerTargetRef || tickerMotionMode !== 'scroll') return;
    if (!/gt|title|xaml/i.test(tickerInputType)) return;
    const targetField = resolveTickerTextField(graphicsConfig.tickerVmixTextField);
    if (!targetField) return;
    if (tickerMarqueeText === lastTickerPushedTextRef.current) return;
    lastTickerPushedTextRef.current = tickerMarqueeText;
    void setVmixTitleText(store.vmixConfig, tickerTargetRef, targetField, tickerMarqueeText);
  }, [
    effectiveTickerVisible,
    graphicsConfig.tickerVmixTextField,
    resolveTickerTextField,
    store.vmixConfig,
    tickerInputType,
    tickerMarqueeText,
    tickerMotionMode,
    tickerTargetRef,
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
      setNowNextAppearanceSec(repeatMin * 60);
    } else {
      nowNextTriggerAtMsRef.current = null;
      setNowNextAppearanceSec(null);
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
        setNowNextAppearanceSec((prev) => (prev === null ? prev : null));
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
        // Schedule next cycle FIRST to prevent double firing
        nowNextTriggerAtMsRef.current = nowMs + repeatMin * 60_000;
        setNowNextAppearanceSec(repeatMin * 60);
        if (!currentlyVisible) {
          triggerNowWithAutoHide();
        }
      } else {
        setNowNextAppearanceSec((prev) => (prev === remainingSec ? prev : remainingSec));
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
            Cortinillas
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
              tickerVisible={effectiveTickerVisible}
              nowOverlayVisible={nowVisible}
              nextOverlayVisible={nextVisible}
              tickerOverlayChannel={graphicsConfig.tickerOverlayChannel}
              nowOverlayChannel={graphicsConfig.nowPlayingOverlayChannel}
              nextOverlayChannel={graphicsConfig.upNextOverlayChannel}
              onToggleTickerOverlay={() => void handleToggleTickerLive()}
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
              liveSnapshot={liveSnapshot}
              vmixConfig={store.vmixConfig}
              vmixStatus={engine.vmixStatus}
              overlayFeedback={overlayFeedback}
              rssStatuses={rssStatuses}
              rssLoading={rssLoading}
              nowNextAppearanceSec={nowNextAppearanceSec}
              onSaveConfig={handleSaveGraphicsConfig}
              onRefreshRss={refreshRssFeeds}
              onRefreshVmixInputs={engine.testVmixConnection}
              onCreateBrowserInput={handleCreateBrowserInput}
              onCreateNativeXamlInput={handleCreateNativeXamlInput}
              onCreatePngOverlayInput={handleCreatePngOverlayInput}
              onReloadBrowserInput={handleReloadBrowserInput}
              onToggleTickerLive={handleToggleTickerLive}
              onToggleNowPlayingLive={async (visible) => {
                await handleToggleNowPlayingLive(visible);
              }}
              onToggleUpNextLive={async (visible) => {
                await handleToggleUpNextLive(visible);
              }}
            />
          )}

          {activeSection === 'ads' && (
            <AdsManagerView
              adPods={store.adPods}
              mediaItems={store.mediaItems}
              scheduleDays={store.scheduleDays}
              activeDateKey={engine.playout.dateKey}
              ownerId={store.user?.uid || 'local_operator'}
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
  const overlayMode = useMemo<'ticker' | 'now' | 'next' | 'all' | null>(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('overlay');
    if (raw === 'ticker' || raw === 'now' || raw === 'next' || raw === 'all') {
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
