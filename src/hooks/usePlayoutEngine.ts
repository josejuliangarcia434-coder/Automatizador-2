import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdPod,
  AsRunEventType,
  AsRunLogEntry,
  InterruptedProgramState,
  MediaItem,
  PlayoutState,
  ScheduleBlock,
  ScheduleDay,
  Series,
  VmixCommandLog,
  VmixConfig,
} from '../types/broadcast';
import {
  generateId,
  getBroadcastDateKey,
  pad2,
  secondsToTimecode,
  timecodeToSeconds,
  toBroadcastOffsetSec,
} from '../utils/timecode';
import {
  applyVmixTitleTexts,
  doesVmixInputMatchTarget,
  ensureVmixInputLoaded,
  fetchVmixStatus,
  loadAdPodIntoVmixList,
  preloadVmixInputToPreview,
  removeVmixInput,
  sendVmixCommand,
  setVmixInputVolume,
  setVmixOverlayState,
  transitionAndEnsureOnAir,
  triggerEmergencyInput,
  updateVmixBannerPngInput,
  VmixStatusResponse,
} from '../utils/vmixApi';
import { loadLocalBroadcastPrefs } from '../utils/operatorPrefs';
import { selectTrafficSpotsForBreak, TrafficConfig } from '../utils/trafficConfig';
import {
  getBlockTrim,
  getCategoryVolumePreset,
  loadV3Settings,
  VmixBrowserBannerConfig,
  VmixTitleSlotConfig,
} from '../utils/v3WorkspacePrefs';
import { renderBannerPngDataUrl } from '../utils/bannerPngRenderer';
import {
  cleanBroadcastSubtitle,
  cleanDisplayTitle,
  isMusicBlock,
} from '../utils/vmixTitleTemplates';
import {
  loadGraphicsSettings,
  pushGraphicsEngineState,
  toPublicGraphicsState,
} from '../utils/graphicsEngine';

const PLAYOUT_STORAGE_KEY = 'canalflow_playout_live_v2';
const ASRUN_STORAGE_KEY = 'canalflow_asrun_logs_v1';
const BG_CLOCK_STORAGE_KEY = 'canalflow_bg_schedule_v1';
const TRIGGERED_FIXED_KEY = 'canalflow_triggered_fixed_v1';

function loadPersistedFixedIds(dateKey: string): Set<string> {
  try {
    const raw = localStorage.getItem(TRIGGERED_FIXED_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as { dateKey?: string; ids?: string[] };
    if (parsed && parsed.dateKey === dateKey && Array.isArray(parsed.ids)) {
      return new Set(parsed.ids.filter((id) => typeof id === 'string'));
    }
  } catch {
    // Ignore
  }
  return new Set();
}

function savePersistedFixedIds(dateKey: string, ids: Set<string>): void {
  try {
    localStorage.setItem(TRIGGERED_FIXED_KEY, JSON.stringify({ dateKey, ids: Array.from(ids) }));
  } catch {
    // Ignore
  }
}

export interface BackgroundClockPrefs {
  enabled: boolean;
  autoSyncOnReconnect: boolean;
}

export interface VirtualScheduleState {
  dateKey: string;
  block: ScheduleBlock | null;
  nextBlock: ScheduleBlock | null;
  elapsedSec: number;
  remainingSec: number;
  isWaitingForFirst: boolean;
  dayEnded: boolean;
  wallTimeStr: string;
}

function loadBackgroundClockPrefs(): BackgroundClockPrefs {
  try {
    const raw = localStorage.getItem(BG_CLOCK_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<BackgroundClockPrefs>;
      return {
        enabled: parsed.enabled !== false,
        autoSyncOnReconnect: parsed.autoSyncOnReconnect !== false,
      };
    }
  } catch {
    // Ignore
  }
  return { enabled: true, autoSyncOnReconnect: true };
}

function computeVirtualSchedule(
  wallDate: Date,
  scheduleDays: ScheduleDay[],
  startHour = 0
): VirtualScheduleState {
  const dateKey = getBroadcastDateKey(wallDate, startHour);
  const wallSecOfDay =
    wallDate.getHours() * 3600 + wallDate.getMinutes() * 60 + wallDate.getSeconds();
  const wallOffsetSec = toBroadcastOffsetSec(wallSecOfDay, startHour);
  const wallTimeStr = `${pad2(wallDate.getHours())}:${pad2(wallDate.getMinutes())}:${pad2(wallDate.getSeconds())}`;

  const day = scheduleDays.find((d) => d.dateKey === dateKey);
  if (!day || day.blocks.length === 0) {
    return {
      dateKey,
      block: null,
      nextBlock: null,
      elapsedSec: 0,
      remainingSec: 0,
      isWaitingForFirst: false,
      dayEnded: false,
      wallTimeStr,
    };
  }

  const sorted = [...day.blocks].sort(
    (a, b) =>
      toBroadcastOffsetSec(timecodeToSeconds(a.startTime), startHour) -
      toBroadcastOffsetSec(timecodeToSeconds(b.startTime), startHour)
  );

  const firstStart = toBroadcastOffsetSec(timecodeToSeconds(sorted[0].startTime), startHour);
  if (wallOffsetSec < firstStart) {
    return {
      dateKey,
      block: null,
      nextBlock: sorted[0],
      elapsedSec: 0,
      remainingSec: Math.max(0, firstStart - wallOffsetSec),
      isWaitingForFirst: true,
      dayEnded: false,
      wallTimeStr,
    };
  }

  for (let i = 0; i < sorted.length; i++) {
    const blk = sorted[i];
    const startSec = toBroadcastOffsetSec(timecodeToSeconds(blk.startTime), startHour);
    const nextBlk = sorted[i + 1] || null;
    const slotEnd = nextBlk
      ? Math.max(startSec + 1, toBroadcastOffsetSec(timecodeToSeconds(nextBlk.startTime), startHour))
      : startSec + Math.max(1, blk.durationSec);

    if (wallOffsetSec >= startSec && wallOffsetSec < slotEnd) {
      const rawElapsed = Math.max(0, wallOffsetSec - startSec);
      const clampedElapsed =
        blk.sourceType === 'live'
          ? 0
          : Math.max(0, Math.min(Math.max(0, blk.durationSec - 1), rawElapsed));
      const remainingSec = Math.max(0, slotEnd - wallOffsetSec);
      return {
        dateKey,
        block: blk,
        nextBlock: nextBlk,
        elapsedSec: clampedElapsed,
        remainingSec,
        isWaitingForFirst: false,
        dayEnded: false,
        wallTimeStr,
      };
    }
  }

  return {
    dateKey,
    block: null,
    nextBlock: null,
    elapsedSec: 0,
    remainingSec: 0,
    isWaitingForFirst: false,
    dayEnded: true,
    wallTimeStr,
  };
}

interface UsePlayoutEngineProps {
  scheduleDays: ScheduleDay[];
  mediaItems: MediaItem[];
  adPods: AdPod[];
  seriesList: Series[];
  vmixConfig: VmixConfig;
  trafficConfig?: TrafficConfig;
  onAdvanceSeriesEpisode: (seriesId: string, nextIdx: number) => void;
  onDailyRefreshCheck?: (now: Date) => void;
}

function loadInitialPlayout(todayKey: string): PlayoutState {
  try {
    const raw = localStorage.getItem(PLAYOUT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as PlayoutState;
      if (parsed && typeof parsed.dateKey === 'string') {
        const nowMs = Date.now();
        let recoveredElapsed = parsed.elapsedSec || 0;
        if (parsed.isRunning && parsed.anchorTimestampMs > 0) {
          recoveredElapsed = Math.max(
            0,
            (parsed.anchorElapsedSec || 0) + Math.floor((nowMs - parsed.anchorTimestampMs) / 1000)
          );
        }
        let recoveredInter = parsed.interruptedProgram;
        if (recoveredInter && parsed.isRunning && recoveredInter.adAnchorTimestampMs > 0) {
          recoveredInter = {
            ...recoveredInter,
            currentAdElapsedSec: Math.max(
              0,
              (recoveredInter.adAnchorElapsedSec || 0) +
                Math.floor((nowMs - recoveredInter.adAnchorTimestampMs) / 1000)
            ),
          };
        }
        return {
          ...parsed,
          elapsedSec: recoveredElapsed,
          interruptedProgram: recoveredInter,
        };
      }
    }
  } catch {
    // Ignore parse errors
  }

  return {
    isRunning: false,
    autoFollow: true,
    dateKey: todayKey,
    currentBlockId: null,
    elapsedSec: 0,
    anchorTimestampMs: Date.now(),
    anchorElapsedSec: 0,
    overlayActive: false,
    interruptedProgram: null,
    lastError: null,
  };
}

function loadAsRunLogs(): AsRunLogEntry[] {
  try {
    const raw = localStorage.getItem(ASRUN_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AsRunLogEntry[];
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // Ignore
  }
  return [];
}

export function usePlayoutEngine({
  scheduleDays,
  mediaItems,
  adPods,
  seriesList,
  vmixConfig,
  trafficConfig,
  onAdvanceSeriesEpisode,
  onDailyRefreshCheck,
}: UsePlayoutEngineProps) {
  const initialStartHour = loadV3Settings().broadcastDayStartHour;
  const todayKey = getBroadcastDateKey(new Date(), initialStartHour);

  const [now, setNow] = useState<Date>(() => new Date());
  const [vmixStatus, setVmixStatus] = useState<VmixStatusResponse>({
    connected: vmixConfig.connectionMode === 'simulator',
    version: vmixConfig.connectionMode === 'simulator' ? 'vMix 27 (Simulador)' : undefined,
    inputs: [],
  });
  const [commandLogs, setCommandLogs] = useState<VmixCommandLog[]>([]);
  const [asRunLogs, setAsRunLogs] = useState<AsRunLogEntry[]>(loadAsRunLogs);
  const [playout, setPlayout] = useState<PlayoutState>(() => loadInitialPlayout(todayKey));
  const [bgClockPrefs, setBgClockPrefs] = useState<BackgroundClockPrefs>(loadBackgroundClockPrefs);

  const triggeredFixedIdsRef = useRef<Set<string>>(loadPersistedFixedIds(playout.dateKey || todayKey));
  const triggeredCueIdsRef = useRef<Set<string>>(new Set());
  const adPreloadAttemptedCueIdRef = useRef<string | null>(null);
  const activeManagedKeyRef = useRef<string | null>(null);
  const activeAdManagedKeyRef = useRef<string | null>(null);
  const pendingCleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const adTriggerLockRef = useRef(false);
  const spotRotationCursorRef = useRef<Record<string, number>>({});
  const adAdvanceLockRef = useRef(false);
  const resumeLockRef = useRef(false);
  const preloadLockRef = useRef(false);
  const preloadAttemptedBlockIdRef = useRef<string | null>(null);
  const preloadedBlockRef = useRef<{ blockId: string; key: string; isManaged: boolean } | null>(null);
  const eofTriggeredBlockRef = useRef<string | null>(null);
  const lastStallRef = useRef<{ key: string; posMs: number; count: number }>({
    key: '',
    posMs: -1,
    count: 0,
  });
  const advanceToAdSpotRef = useRef<((inter: InterruptedProgramState, nextIdx: number) => Promise<void>) | null>(null);
  const resumeInterruptedProgramRef = useRef<(() => Promise<void>) | null>(null);
  const autoBootFiredRef = useRef(false);
  const autoBootHandledThisConnectRef = useRef(false);
  const manualPauseRef = useRef(false);
  const stoppedOffAirRef = useRef(false);
  const pollInFlightRef = useRef(false);
  const pollBackoffSkipRef = useRef(0);
  const prevVmixConnectedRef = useRef<boolean>(vmixConfig.connectionMode === 'simulator');
  const nowPlayingShownForBlockIdRef = useRef<string | null>(null);
  const nowPlayingLastElapsedRef = useRef<number | null>(null);
  const upNextShownForBlockIdRef = useRef<string | null>(null);
  const titleHideTimersRef = useRef<Map<number, ReturnType<typeof setTimeout>>>(new Map());
  const graphicsHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeTitleChannelsRef = useRef<Set<number>>(new Set());
  const mediaItemsRef = useRef<MediaItem[]>(mediaItems);
  mediaItemsRef.current = mediaItems;
  const [autoStartWaiting, setAutoStartWaiting] = useState(false);
  const vmixStatusRef = useRef(vmixStatus);
  vmixStatusRef.current = vmixStatus;
  const vmixInputsRef = useRef(vmixStatus.inputs);
  vmixInputsRef.current = vmixStatus.inputs;
  const vmixConfigRef = useRef(vmixConfig);
  vmixConfigRef.current = vmixConfig;
  const playoutRef = useRef<PlayoutState>(playout);
  playoutRef.current = playout;
  const activeDayRef = useRef<ScheduleDay | null>(null);
  const currentBlockRef = useRef<ScheduleBlock | null>(null);
  const nextBlockRef = useRef<ScheduleBlock | null>(null);
  const desktopAsRunLoadedRef = useRef(false);

  // Persist background schedule clock preferences
  useEffect(() => {
    try {
      localStorage.setItem(BG_CLOCK_STORAGE_KEY, JSON.stringify(bgClockPrefs));
    } catch {
      // Ignore quota
    }
  }, [bgClockPrefs]);

  const updateBackgroundClockPrefs = useCallback((patch: Partial<BackgroundClockPrefs>) => {
    setBgClockPrefs((prev) => ({ ...prev, ...patch }));
  }, []);

  // Persist playout state for reload resilience
  useEffect(() => {
    try {
      localStorage.setItem(PLAYOUT_STORAGE_KEY, JSON.stringify(playout));
    } catch {
      // Ignore quota
    }
  }, [playout]);

  // Persist As-Run logs
  useEffect(() => {
    try {
      localStorage.setItem(ASRUN_STORAGE_KEY, JSON.stringify(asRunLogs.slice(0, 1000)));
    } catch {
      // Ignore quota
    }
  }, [asRunLogs]);

  // Load extended As-Run history from Electron Desktop JSONL once at startup
  useEffect(() => {
    if (desktopAsRunLoadedRef.current) return;
    desktopAsRunLoadedRef.current = true;
    const desktop = (
      window as unknown as {
        canalflowDesktop?: {
          loadAsRunLogs?: (limit?: number) => Promise<AsRunLogEntry[]>;
        };
      }
    ).canalflowDesktop;
    if (!desktop?.loadAsRunLogs) return;
    void desktop.loadAsRunLogs(5000).then((rows) => {
      if (!Array.isArray(rows) || rows.length === 0) return;
      setAsRunLogs((prev) => {
        const seen = new Set(prev.map((e) => e.id));
        const merged = [...prev];
        for (const r of rows) {
          if (r && r.id && !seen.has(r.id)) {
            seen.add(r.id);
            merged.push(r);
          }
        }
        return merged.slice(0, 5000);
      });
    });
  }, []);

  // Notify Electron powerSaveBlocker when on-air state changes
  useEffect(() => {
    const desktop = (
      window as unknown as {
        canalflowDesktop?: { setOnAirPowerGuard?: (active: boolean) => void };
      }
    ).canalflowDesktop;
    desktop?.setOnAirPowerGuard?.(playout.isRunning);
  }, [playout.isRunning]);

  const activeDay = useMemo(() => {
    return (
      scheduleDays.find((d) => d.dateKey === playout.dateKey) ||
      scheduleDays[0] ||
      null
    );
  }, [scheduleDays, playout.dateKey]);
  activeDayRef.current = activeDay;

  const currentBlock: ScheduleBlock | null = useMemo(() => {
    if (!activeDay || !playout.currentBlockId) return null;
    return activeDay.blocks.find((b) => b.id === playout.currentBlockId) || null;
  }, [activeDay, playout.currentBlockId]);
  currentBlockRef.current = currentBlock;

  const nextBlock: ScheduleBlock | null = useMemo(() => {
    if (!activeDay || !currentBlock) return null;
    const idx = activeDay.blocks.findIndex((b) => b.id === currentBlock.id);
    if (idx >= 0 && idx + 1 < activeDay.blocks.length) {
      return activeDay.blocks[idx + 1];
    }
    return null;
  }, [activeDay, currentBlock]);
  nextBlockRef.current = nextBlock;

  const virtualNow: VirtualScheduleState = useMemo(
    () => computeVirtualSchedule(now, scheduleDays, loadV3Settings().broadcastDayStartHour),
    [now, scheduleDays]
  );

  const appendLog = useCallback(
    (command: string, params: Record<string, string | number>, ok: boolean, detail: string) => {
      const d = new Date();
      const ts = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
      const paramStr = Object.entries(params)
        .map(([k, v]) => `${k}=${v}`)
        .join(', ');
      setCommandLogs((prev) =>
        [
          {
            id: generateId('log'),
            timestamp: ts,
            command,
            params: paramStr || '-',
            targetMode: vmixConfig.connectionMode,
            ok,
            detail,
          },
          ...prev,
        ].slice(0, 80)
      );
    },
    [vmixConfig.connectionMode]
  );

  const appendAsRun = useCallback(
    (entry: Omit<AsRunLogEntry, 'id' | 'dateKey' | 'timestamp'>) => {
      const d = new Date();
      const dateKey = getBroadcastDateKey(d, loadV3Settings().broadcastDayStartHour);
      const timestamp = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
      const record: AsRunLogEntry = {
        id: generateId('ar'),
        dateKey,
        timestamp,
        ...entry,
      };
      setAsRunLogs((prev) => [record, ...prev].slice(0, 5000));
      const desktop = (
        window as unknown as {
          canalflowDesktop?: {
            appendAsRunLog?: (entry: AsRunLogEntry) => void;
          };
        }
      ).canalflowDesktop;
      desktop?.appendAsRunLog?.(record);
    },
    []
  );

  const clearAsRunLogs = useCallback(() => {
    setAsRunLogs([]);
  }, []);

  const dispatchVmix = useCallback(
    async (fn: string, params: Record<string, string | number> = {}) => {
      const res = await sendVmixCommand(vmixConfig, fn, params);
      appendLog(fn, params, res.ok, res.detail);
      return res;
    },
    [appendLog, vmixConfig]
  );

  const testVmixConnection = useCallback(async () => {
    const status = await fetchVmixStatus(vmixConfig);
    setVmixStatus(status);
    appendLog(
      'API_XML_POLL',
      { host: `${vmixConfig.host}:${vmixConfig.port}` },
      status.connected,
      status.connected
        ? `Conectado (${status.version || 'vMix'}) · ${status.inputs.length} inputs`
        : status.error || 'Sin respuesta'
    );
    return status;
  }, [appendLog, vmixConfig]);

  // Stable, non-overlapping XML polling when connected to real vMix
  useEffect(() => {
    if (vmixConfig.connectionMode === 'simulator') {
      setVmixStatus((prev) => ({
        ...prev,
        connected: true,
        version: 'vMix 27 (Simulador)',
      }));
      return;
    }

    // Safe minimum 1500ms so we never flood vMix's HTTP server
    const intervalMs = Math.max(1500, Math.min(10000, vmixConfig.pollIntervalMs || 2000));
    pollBackoffSkipRef.current = 0;

    const timer = setInterval(() => {
      if (pollInFlightRef.current) return;

      // LIVE SILENCE: stop ALL polling/HTTP traffic to vMix while a Live block is on air
      const liveGuardPlayout = playoutRef.current;
      const liveGuardBlock = currentBlockRef.current;
      if (
        liveGuardPlayout.isRunning &&
        !liveGuardPlayout.interruptedProgram &&
        !liveGuardPlayout.emergencyActive &&
        liveGuardBlock?.sourceType === 'live'
      ) {
        return;
      }

      if (pollBackoffSkipRef.current > 0) {
        pollBackoffSkipRef.current -= 1;
        return;
      }

      pollInFlightRef.current = true;
      const cfg = vmixConfigRef.current;

      void fetchVmixStatus(cfg)
        .then((status) => {
          setVmixStatus(status);
          if (!status.connected) {
            // Back off briefly while vMix is closed/unreachable instead of hammering the port
            pollBackoffSkipRef.current = 2;
            return;
          }
          pollBackoffSkipRef.current = 0;

          const curPlayout = playoutRef.current;
          const curBlock = currentBlockRef.current;
          const nxtBlock = nextBlockRef.current;
          const eofWindowMs = Math.max(1500, Math.round(intervalMs * 1.35));

          // A. Real vMix state monitoring during active Ad Break (advance/resume on real EOF/Completed)
          if (status.activeInput && curPlayout.isRunning && curPlayout.interruptedProgram) {
            const inter = curPlayout.interruptedProgram;
            const activeAd = inter.adQueue[inter.currentAdIndex];
            const adTarget = inter.activeAdInputKey || String(cfg.adInputNumber || 4);
            const activeAdInp = status.inputs.find(
              (i) => i.key === adTarget || String(i.number) === adTarget || i.number === status.activeInput
            );
            if (activeAdInp && activeAd && !adAdvanceLockRef.current && !resumeLockRef.current) {
              const adReachedEnd =
                activeAdInp.state === 'Completed' ||
                (activeAdInp.durationMs > 1500 &&
                  activeAdInp.positionMs > 400 &&
                  activeAdInp.durationMs - activeAdInp.positionMs <= eofWindowMs);
              if (adReachedEnd) {
                const nextIdx = inter.currentAdIndex + 1;
                if (nextIdx < inter.adQueue.length) {
                  adAdvanceLockRef.current = true;
                  void advanceToAdSpotRef.current?.(inter, nextIdx);
                } else {
                  resumeLockRef.current = true;
                  void resumeInterruptedProgramRef.current?.();
                }
                return;
              }
              if (activeAdInp.state === 'Running' && activeAdInp.positionMs > 0) {
                const vmixAdSec = Math.floor(activeAdInp.positionMs / 1000);
                setPlayout((prev) => {
                  if (
                    prev.interruptedProgram &&
                    Math.abs(vmixAdSec - prev.interruptedProgram.currentAdElapsedSec) >= 2
                  ) {
                    return {
                      ...prev,
                      interruptedProgram: {
                        ...prev.interruptedProgram,
                        currentAdElapsedSec: vmixAdSec,
                        adAnchorElapsedSec: vmixAdSec,
                        adAnchorTimestampMs: Date.now(),
                      },
                    };
                  }
                  return prev;
                });
              }
              // QC alert if ad input is muted
              const adQc = activeAdInp.muted
                ? 'AUDIO SILENCIADO: La entrada de publicidad está en MUTE en vMix.'
                : null;
              setPlayout((prev) => (prev.qcAlert === adQc ? prev : { ...prev, qcAlert: adQc }));
            }
          }

          // B. Real vMix state monitoring during active Program / Live (trim-aware EOF + QC alerts)
          if (
            status.activeInput &&
            curPlayout.isRunning &&
            !curPlayout.interruptedProgram &&
            !curPlayout.emergencyActive &&
            curBlock
          ) {
            const activeInp = status.inputs.find((i) => i.number === status.activeInput);
            const matchesCurrentBlock = doesVmixInputMatchTarget(activeInp, {
              managedKey: activeManagedKeyRef.current,
              vmixInputName: curBlock.vmixInputName,
              filePath: curBlock.filePath,
              liveInputRef: curBlock.liveInputRef,
            });
            const isLiveBlock = curBlock.sourceType === 'live';

            // QC check (Mute / Freeze / Unexpected Pause)
            let nextQcAlert: string | null = null;
            if (activeInp) {
              if (activeInp.muted) {
                nextQcAlert = 'AUDIO SILENCIADO: La señal al aire (PGM) está en MUTE en vMix.';
              } else if (matchesCurrentBlock && !isLiveBlock) {
                const stallKey = `${curBlock.id}:${activeInp.key || activeInp.number}`;
                if (activeInp.state === 'Running') {
                  if (
                    lastStallRef.current.key === stallKey &&
                    lastStallRef.current.posMs === activeInp.positionMs
                  ) {
                    lastStallRef.current.count += 1;
                  } else {
                    lastStallRef.current = { key: stallKey, posMs: activeInp.positionMs, count: 0 };
                  }
                  if (lastStallRef.current.count >= 3) {
                    nextQcAlert = 'VIDEO CONGELADO: La reproducción en vMix no avanza.';
                  }
                } else if (
                  (activeInp.state === 'Paused' || activeInp.state === 'Completed') &&
                  !manualPauseRef.current
                ) {
                  nextQcAlert = `SEÑAL DETENIDA: El video en PGM quedó en estado ${activeInp.state}.`;
                } else {
                  lastStallRef.current = { key: stallKey, posMs: activeInp.positionMs, count: 0 };
                }
              }
            }
            setPlayout((prev) =>
              prev.qcAlert === nextQcAlert ? prev : { ...prev, qcAlert: nextQcAlert }
            );

            if (matchesCurrentBlock && activeInp && !isLiveBlock && activeInp.positionMs > 0) {
              const blockTrim = getBlockTrim(curBlock);
              const trimEndMs = Math.max(0, blockTrim.trimEndSec * 1000);
              const effectiveDurationMs =
                activeInp.durationMs > trimEndMs + 2000
                  ? activeInp.durationMs - trimEndMs
                  : activeInp.durationMs;

              if (
                cfg.useVmixEndOfFileTrigger !== false &&
                curPlayout.autoFollow &&
                effectiveDurationMs > 2500 &&
                activeInp.positionMs > 1000 &&
                (activeInp.state === 'Completed' ||
                  effectiveDurationMs - activeInp.positionMs <= eofWindowMs) &&
                eofTriggeredBlockRef.current !== curBlock.id
              ) {
                eofTriggeredBlockRef.current = curBlock.id;
                if (nxtBlock) {
                  appendLog(
                    'EOF_SYNC',
                    {
                      Input: `#${activeInp.number}`,
                      restanteMs: Math.max(0, effectiveDurationMs - activeInp.positionMs),
                      trimEndSec: blockTrim.trimEndSec,
                    },
                    true,
                    `Fin real/OUT en vMix -> cambiando a ${nxtBlock.title}`
                  );
                  void takeBlockOnAirRef.current?.(nxtBlock, 0, 'AUTO');
                  return;
                } else if (cfg.autoFallbackToEmergency !== false) {
                  void triggerEmergencySlateRef.current?.('Fin real de escaleta en vMix');
                  return;
                }
              }

              if (activeInp.state === 'Running') {
                const vmixSec = Math.floor(activeInp.positionMs / 1000);
                setPlayout((prev) => {
                  if (Math.abs(vmixSec - prev.elapsedSec) >= 3) {
                    return {
                      ...prev,
                      elapsedSec: vmixSec,
                      anchorElapsedSec: vmixSec,
                      anchorTimestampMs: Date.now(),
                    };
                  }
                  return prev;
                });
              }
            }
          }
        })
        .finally(() => {
          pollInFlightRef.current = false;
        });
    }, intervalMs);

    return () => {
      clearInterval(timer);
    };
  }, [
    appendLog,
    vmixConfig.bridgeUrl,
    vmixConfig.connectionMode,
    vmixConfig.host,
    vmixConfig.pollIntervalMs,
    vmixConfig.port,
  ]);

  const toggleOverlay = useCallback(
    async (forceVisible?: boolean) => {
      const next = forceVisible !== undefined ? forceVisible : !playout.overlayActive;
      const res = await setVmixOverlayState(vmixConfig, next);
      appendLog(
        `OverlayInput${vmixConfig.overlayChannel}${next ? 'In' : 'Out'}`,
        { Input: vmixConfig.overlayInputNumber },
        res.ok,
        res.detail
      );
      setPlayout((prev) => ({ ...prev, overlayActive: next }));
      appendAsRun({
        eventType: 'OVERLAY_TOGGLE',
        title: `Overlay Canal ${vmixConfig.overlayChannel} ${next ? 'Activado' : 'Oculto'}`,
        subtitle: `Input #${vmixConfig.overlayInputNumber}`,
        category: 'system',
        durationSec: 0,
        filePath: '-',
        vmixInput: String(vmixConfig.overlayInputNumber),
        notes: next ? 'Bug / Logo en pantalla' : 'Logo retirado',
      });
    },
    [appendAsRun, appendLog, playout.overlayActive, vmixConfig]
  );

  const clearAllTitleOverlays = useCallback(
    async (sendOut = true) => {
      titleHideTimersRef.current.forEach((t) => clearTimeout(t));
      titleHideTimersRef.current.clear();
      if (graphicsHideTimerRef.current) {
        clearTimeout(graphicsHideTimerRef.current);
        graphicsHideTimerRef.current = null;
      }
      const channels = Array.from(activeTitleChannelsRef.current);
      activeTitleChannelsRef.current.clear();
      if (!sendOut || channels.length === 0) return;
      for (const ch of channels) {
        const res = await setVmixOverlayState(vmixConfigRef.current, false, ch);
        appendLog(`OverlayInput${ch}Out`, { Motivo: 'Limpiar título' }, res.ok, res.detail);
      }
    },
    [appendLog]
  );

  const showBrowserBanner = useCallback(
    async (
      bannerCfg: VmixBrowserBannerConfig,
      mode: 'now' | 'music' | 'next',
      labelText: string,
      headline: string,
      subtitle: string,
      visibleDurationSec: number
    ) => {
      const cfg = vmixConfigRef.current;
      const ch = Math.max(1, Math.min(8, bannerCfg.overlayChannel || 2));
      const inp = Math.max(1, Math.min(200, bannerCfg.inputNumber || 5));

      const dataUrl = renderBannerPngDataUrl({
        mode,
        label: labelText,
        title: headline,
        subtitle,
        position: bannerCfg.position,
      });
      if (!dataUrl) {
        appendLog('BANNER_PNG', { Input: inp }, false, 'No se pudo dibujar la imagen PNG.');
        return;
      }

      const updateRes = await updateVmixBannerPngInput(cfg, inp, dataUrl);
      appendLog(
        'SetImage (Banner PNG)',
        { Input: inp, Modo: mode, Titulo: headline },
        updateRes.ok,
        updateRes.detail
      );
      if (!updateRes.ok) return;

      // Brief settle so vMix finishes decoding the new PNG before animating the overlay IN
      if (cfg.connectionMode !== 'simulator') {
        await new Promise((resolve) => setTimeout(resolve, 140));
      }

      const inRes = await setVmixOverlayState(cfg, true, ch, inp);
      appendLog(
        `OverlayInput${ch}In`,
        { Input: inp, Banner: `${labelText}: ${headline}` },
        inRes.ok,
        inRes.detail
      );

      activeTitleChannelsRef.current.add(ch);
      const prevTimer = titleHideTimersRef.current.get(ch);
      if (prevTimer) clearTimeout(prevTimer);
      const hideMs = Math.max(1000, Math.round(visibleDurationSec * 1000));
      const timer = setTimeout(() => {
        titleHideTimersRef.current.delete(ch);
        activeTitleChannelsRef.current.delete(ch);
        void setVmixOverlayState(vmixConfigRef.current, false, ch).then((outRes) => {
          appendLog(`OverlayInput${ch}Out`, { Banner: labelText }, outRes.ok, outRes.detail);
        });
      }, hideMs);
      titleHideTimersRef.current.set(ch, timer);
    },
    [appendLog]
  );

  const showTitleTemplate = useCallback(
    async (
      slotKey: 'nowPlaying' | 'upNext',
      slot: VmixTitleSlotConfig,
      headline: string,
      subtitle: string,
      visibleDurationSec: number
    ) => {
      const cfg = vmixConfigRef.current;
      const ch = Math.max(1, Math.min(8, slot.overlayChannel || 2));
      const inp = Math.max(1, Math.min(200, slot.inputNumber || 2));
      const label = slotKey === 'nowPlaying' ? 'Estás viendo' : 'A continuación';

      const textRes = await applyVmixTitleTexts(cfg, inp, {
        preferredTitleField: slot.titleField,
        preferredSubtitleField: slot.subtitleField,
        headline,
        subtitle,
        knownInputs: vmixStatusRef.current.inputs,
      });
      appendLog(
        'SetText (Título)',
        {
          Input: inp,
          Field: textRes.titleUsed || slot.titleField || 'auto',
          Value: headline,
        },
        textRes.ok,
        textRes.detail
      );

      // Brief settle so vMix finishes painting the updated WPF/GT text before animating the overlay IN
      if (textRes.detectedFieldsCount > 0 && cfg.connectionMode !== 'simulator') {
        await new Promise((resolve) => setTimeout(resolve, 110));
      }

      const targetOverlayInput = textRes.targetRef || inp;
      const inRes = await setVmixOverlayState(cfg, true, ch, targetOverlayInput);
      appendLog(
        `OverlayInput${ch}In`,
        { Input: inp, Titulo: `${label}: ${headline}` },
        inRes.ok,
        inRes.detail
      );

      activeTitleChannelsRef.current.add(ch);
      const prevTimer = titleHideTimersRef.current.get(ch);
      if (prevTimer) clearTimeout(prevTimer);
      const hideMs = Math.max(1000, Math.round(visibleDurationSec * 1000));
      const timer = setTimeout(() => {
        titleHideTimersRef.current.delete(ch);
        activeTitleChannelsRef.current.delete(ch);
        void setVmixOverlayState(vmixConfigRef.current, false, ch).then((outRes) => {
          appendLog(`OverlayInput${ch}Out`, { Titulo: label }, outRes.ok, outRes.detail);
        });
      }, hideMs);
      titleHideTimersRef.current.set(ch, timer);
    },
    [appendLog]
  );

  // Sync compact shutdown snapshot to Electron main so closing with X cleans vMix immediately
  const pushShutdownSnapshot = useCallback(() => {
    const desktop = (
      window as unknown as {
        canalflowDesktop?: {
          syncShutdownState?: (payload: Record<string, unknown>) => void;
        };
      }
    ).canalflowDesktop;
    if (!desktop?.syncShutdownState) return;
    const v3Now = loadV3Settings();
    const tt = v3Now.titleTemplates;
    const overlayChannels = Array.from(
      new Set([
        vmixConfigRef.current.overlayChannel || 1,
        tt.browserBanner.overlayChannel,
        tt.nowPlaying.overlayChannel,
        tt.upNext.overlayChannel,
      ])
    ).filter((c) => c >= 1 && c <= 8);
    const managedKeys = [
      activeManagedKeyRef.current,
      activeAdManagedKeyRef.current,
      preloadedBlockRef.current?.isManaged ? preloadedBlockRef.current.key : null,
    ].filter((k): k is string => Boolean(k));
    const curBlk = currentBlockRef.current;
    const staticVideoRefs =
      curBlk && curBlk.sourceType !== 'live' && curBlk.vmixInputName && !activeManagedKeyRef.current
        ? [curBlk.vmixInputName]
        : [];
    desktop.syncShutdownState({
      host: vmixConfigRef.current.host,
      port: vmixConfigRef.current.port,
      connectionMode: vmixConfigRef.current.connectionMode,
      adInputNumber: vmixConfigRef.current.adInputNumber || 4,
      overlayChannels,
      managedKeys,
      staticVideoRefs,
    });
  }, []);

  useEffect(() => {
    pushShutdownSnapshot();
  }, [
    currentBlock,
    playout.interruptedProgram,
    playout.isRunning,
    playout.overlayActive,
    playout.preloadedBlockId,
    pushShutdownSnapshot,
    vmixConfig,
  ]);

  useEffect(() => {
    return () => {
      titleHideTimersRef.current.forEach((t) => clearTimeout(t));
      titleHideTimersRef.current.clear();
    };
  }, []);

  const triggerEmergencySlate = useCallback(
    async (reason = 'Activación manual de cortinilla de emergencia') => {
      await clearAllTitleOverlays(true);
      // Clean up any orphaned dynamic ad or preloaded Preview input
      const orphanAdKey = activeAdManagedKeyRef.current;
      activeAdManagedKeyRef.current = null;
      const orphanPreload = preloadedBlockRef.current;
      preloadedBlockRef.current = null;

      const res = await triggerEmergencyInput(vmixConfig, vmixInputsRef.current, appendLog);
      appendLog('EMERGENCY_SLATE', { Input: res.targetInput }, res.ok, res.detail);

      if (vmixConfig.autoRemovePreviousInput) {
        if (orphanAdKey && orphanAdKey !== res.targetInput) {
          void removeVmixInput(vmixConfig, orphanAdKey);
        }
        if (orphanPreload?.isManaged && orphanPreload.key !== res.targetInput) {
          void removeVmixInput(vmixConfig, orphanPreload.key);
        }
      }

      setPlayout((prev) => ({
        ...prev,
        isRunning: true,
        emergencyActive: true,
        interruptedProgram: null,
        preloadedBlockId: null,
        lastError: res.ok ? null : res.detail,
      }));

      appendAsRun({
        eventType: 'EMERGENCY_FALLBACK',
        title: 'Cortinilla de Emergencia / Loop',
        subtitle: reason,
        category: 'bumper',
        durationSec: 0,
        filePath: vmixConfig.emergencyFilePath || `Input #${vmixConfig.emergencyInputNumber || 6}`,
        vmixInput: res.targetInput,
        notes: res.ok ? 'Señal protegida sin pantalla negra' : res.detail,
      });
    },
    [appendAsRun, appendLog, vmixConfig]
  );

  // Cue / Take specific block on air (reuses Preview-preloaded GUID if available, falls back to emergency slate on error)
  const takeBlockOnAir = useCallback(
    async (
      block: ScheduleBlock,
      startAtSec = 0,
      reason: 'MANUAL' | 'FIXED' | 'AUTO' = 'MANUAL',
      overrideDateKey?: string,
      ensureAutoFollow = false
    ) => {
      manualPauseRef.current = false;
      stoppedOffAirRef.current = false;
      eofTriggeredBlockRef.current = null;
      preloadAttemptedBlockIdRef.current = null;
      nowPlayingShownForBlockIdRef.current = null;
      nowPlayingLastElapsedRef.current = null;
      upNextShownForBlockIdRef.current = null;
      await clearAllTitleOverlays(true);
      const previousManagedKey = activeManagedKeyRef.current;
      const orphanAdKey = activeAdManagedKeyRef.current;
      activeAdManagedKeyRef.current = null;
      const isLive = block.sourceType === 'live';
      const prefs = loadLocalBroadcastPrefs();
      const v3 = loadV3Settings();
      const trim = isLive ? { trimStartSec: 0, trimEndSec: 0 } : getBlockTrim(block, v3);
      const effectiveStartSec =
        isLive
          ? 0
          : startAtSec > 0
          ? Math.max(trim.trimStartSec, startAtSec)
          : Math.min(Math.max(0, block.durationSec - 1), trim.trimStartSec);

      let loadRes: {
        ok: boolean;
        targetInput: string;
        inputNumber?: number;
        isManagedInput: boolean;
        detail: string;
      };

      const preloaded = preloadedBlockRef.current;
      if (isLive) {
        const liveRef = (block.liveInputRef || block.vmixInputName || '1').trim();
        let resolvedLive = liveRef;
        let matchedNum: number | undefined;
        if (vmixConfig.connectionMode !== 'simulator') {
          const found = vmixInputsRef.current.find(
            (i) =>
              String(i.number) === liveRef ||
              i.key.toLowerCase() === liveRef.toLowerCase() ||
              i.title.toLowerCase() === liveRef.toLowerCase()
          );
          if (found) {
            resolvedLive = found.key || String(found.number);
            matchedNum = found.number;
          }
        }
        // Clean up any preloaded file that will not be used because a live feed took over
        if (preloaded && preloaded.isManaged && vmixConfig.autoRemovePreviousInput) {
          void removeVmixInput(vmixConfig, preloaded.key);
        }
        preloadedBlockRef.current = null;
        loadRes = {
          ok: true,
          targetInput: resolvedLive,
          inputNumber: matchedNum,
          isManagedInput: false,
          detail: `Señal EN VIVO seleccionada (${liveRef})`,
        };
      } else if (preloaded && preloaded.blockId === block.id) {
        loadRes = {
          ok: true,
          targetInput: preloaded.key,
          isManagedInput: preloaded.isManaged,
          detail: `Reutilizando input pre-cargado en Preview (${preloaded.key})`,
        };
        preloadedBlockRef.current = null;
      } else {
        if (preloaded && preloaded.isManaged && vmixConfig.autoRemovePreviousInput) {
          void removeVmixInput(vmixConfig, preloaded.key);
        }
        preloadedBlockRef.current = null;
        loadRes = await ensureVmixInputLoaded(
          vmixConfig,
          block.vmixInputName || '1',
          block.filePath,
          vmixInputsRef.current
        );
      }

      const inputTarget = loadRes.targetInput;

      if (vmixConfig.autoLoadInputs || isLive) {
        appendLog(isLive ? 'LIVE / Resolve' : 'AddInput / Resolve', { Input: inputTarget }, loadRes.ok, loadRes.detail);
      }

      if (!loadRes.ok && vmixConfig.connectionMode !== 'simulator') {
        setPlayout((prev) => ({
          ...prev,
          lastError: loadRes.detail,
        }));
        if (vmixConfig.autoFallbackToEmergency !== false) {
          await triggerEmergencySlate(`Error cargando "${block.title}"`);
          return;
        }
      }

      activeManagedKeyRef.current = loadRes.isManagedInput ? inputTarget : null;

      const takeRes = await transitionAndEnsureOnAir(vmixConfig, inputTarget, {
        startAtSec: effectiveStartSec,
        restartIfZero: !isLive && effectiveStartSec <= 0,
        onCommand: appendLog,
      });

      // Apply target audio volume (for LIVE feeds, only send SetVolume if operator explicitly overrode it)
      const catVol = getCategoryVolumePreset(block.sourceType, block.category, v3);
      const targetVol =
        typeof block.audioVolume === 'number'
          ? block.audioVolume
          : Math.min(catVol, isLive ? prefs.liveAudioVolume : prefs.defaultAudioVolume);
      if (isLive) {
        if (typeof block.audioVolume === 'number') {
          void setVmixInputVolume(vmixConfig, inputTarget, targetVol);
        }
      } else if (targetVol < 100 || typeof block.audioVolume === 'number') {
        void setVmixInputVolume(vmixConfig, inputTarget, targetVol);
      }

      // Auto-remove previous dynamic program or interrupted dynamic ad input once transition finishes
      if (vmixConfig.autoRemovePreviousInput) {
        if (pendingCleanupTimerRef.current) {
          clearTimeout(pendingCleanupTimerRef.current);
        }
        const keysToClean = [previousManagedKey, orphanAdKey].filter(
          (k): k is string => Boolean(k) && k !== inputTarget
        );
        if (keysToClean.length > 0) {
          const removeDelayMs = Math.max(450, (vmixConfig.transitionMs || 500) + 350);
          pendingCleanupTimerRef.current = setTimeout(() => {
            keysToClean.forEach((key) => {
              void removeVmixInput(vmixConfig, key).then((rmRes) => {
                appendLog('RemoveInput', { Input: key }, rmRes.ok, rmRes.detail);
              });
            });
          }, removeDelayMs);
        }
      }

      const shouldShowOverlay =
        vmixConfig.enableOverlays &&
        (isLive
          ? !v3.overlayRules.hideOnLive
          : block.category === 'ad'
          ? !v3.overlayRules.hideOnAds
          : block.category === 'bumper'
          ? !v3.overlayRules.hideOnBumpers
          : v3.overlayRules.showOnPrograms);
      if (vmixConfig.enableOverlays) {
        if (isLive) {
          // On Live entry, only turn logo OFF if configured to hide on live; never send unnecessary ON commands
          if (v3.overlayRules.hideOnLive) {
            await setVmixOverlayState(vmixConfig, false);
          }
        } else {
          await setVmixOverlayState(vmixConfig, shouldShowOverlay);
        }
      }

      if (overrideDateKey) {
        triggeredFixedIdsRef.current.clear();
        savePersistedFixedIds(overrideDateKey, triggeredFixedIdsRef.current);
      }
      // Reset per-block ad break cues and pre-mark any cues that already passed before effectiveStartSec
      // so joining a program mid-way NEVER triggers an earlier ad break / cortinilla immediately!
      triggeredCueIdsRef.current.clear();
      let skippedPastCues = 0;
      if (!isLive && effectiveStartSec > 0 && Array.isArray(block.adBreaks)) {
        for (const cue of block.adBreaks) {
          if (cue.offsetSec < effectiveStartSec) {
            triggeredCueIdsRef.current.add(cue.id);
            skippedPastCues += 1;
          }
        }
      }
      if (skippedPastCues > 0) {
        appendLog(
          'CUE_SKIP',
          { Bloque: block.title, Omitidos: skippedPastCues, Inicio: secondsToTimecode(effectiveStartSec) },
          true,
          `Se omitieron ${skippedPastCues} corte(s)/cortinilla(s) anteriores al minuto de entrada.`
        );
      }
      adPreloadAttemptedCueIdRef.current = null;
      lastStallRef.current = { key: '', posMs: -1, count: 0 };

      const nowDate = new Date();
      const nowMs = nowDate.getTime();
      const wallSecNow =
        nowDate.getHours() * 3600 + nowDate.getMinutes() * 60 + nowDate.getSeconds();
      const startHour = v3.broadcastDayStartHour;
      const varianceSec =
        toBroadcastOffsetSec(wallSecNow, startHour) -
        toBroadcastOffsetSec(timecodeToSeconds(block.startTime), startHour);
      const confirmedOnAir = vmixConfig.connectionMode === 'simulator' || takeRes.activeConfirmed;

      setPlayout((prev) => ({
        ...prev,
        isRunning: true,
        autoFollow: ensureAutoFollow ? true : prev.autoFollow,
        dateKey: overrideDateKey || prev.dateKey,
        currentBlockId: block.id,
        elapsedSec: effectiveStartSec,
        anchorElapsedSec: effectiveStartSec,
        anchorTimestampMs: nowMs,
        overlayActive: vmixConfig.enableOverlays ? shouldShowOverlay : prev.overlayActive,
        interruptedProgram: null,
        emergencyActive: false,
        preloadedBlockId: null,
        preloadedAdBreakId: null,
        pendingFixedBlock: null,
        qcAlert: null,
        lastError: confirmedOnAir
          ? null
          : `Se envió "${block.title}" pero vMix no confirmó el cambio a Salida (PGM).`,
      }));

      appendAsRun({
        eventType: isLive ? 'LIVE_START' : reason === 'FIXED' ? 'FIXED_START' : 'PROGRAM_START',
        title: block.title,
        subtitle: block.subtitle,
        category: block.category,
        durationSec: block.durationSec,
        filePath: isLive ? `LIVE:${block.liveInputRef || block.vmixInputName}` : block.filePath,
        vmixInput: loadRes.inputNumber ? `#${loadRes.inputNumber}` : inputTarget,
        scheduledTime: block.startTime,
        varianceSec,
        confirmed: confirmedOnAir,
        notes: isLive
          ? `Señal EN VIVO al aire (${block.liveReturnMode === 'manual' ? 'retorno manual' : 'retorno programado'})`
          : reason === 'FIXED'
          ? `Disparo automático en horario fijo (${block.startTime})`
          : reason === 'AUTO'
          ? 'Continuación automática de escaleta'
          : 'Envío manual Al Aire',
      });
    },
    [appendAsRun, appendLog, clearAllTitleOverlays, triggerEmergencySlate, vmixConfig]
  );

  const takeBlockOnAirRef = useRef<typeof takeBlockOnAir | null>(null);
  takeBlockOnAirRef.current = takeBlockOnAir;
  const triggerEmergencySlateRef = useRef<typeof triggerEmergencySlate | null>(null);
  triggerEmergencySlateRef.current = triggerEmergencySlate;

  const cancelAutoStartWaiting = useCallback(() => {
    autoBootFiredRef.current = true;
    setAutoStartWaiting(false);
  }, []);

  // Auto-Start Broadcast on Boot: waits for vMix to respond, then goes live at the exact wall-clock block
  useEffect(() => {
    if (!vmixConfig.autoStartBroadcastOnBoot) {
      setAutoStartWaiting(false);
      return;
    }
    if (playout.isRunning || manualPauseRef.current || autoBootFiredRef.current) {
      setAutoStartWaiting(false);
      return;
    }

    const bStartHour = loadV3Settings().broadcastDayStartHour;
    const todayDateKey = getBroadcastDateKey(new Date(), bStartHour);
    const todaySchedule = scheduleDays.find((d) => d.dateKey === todayDateKey);
    if (!todaySchedule || todaySchedule.blocks.length === 0) {
      setAutoStartWaiting(false);
      return;
    }

    if (!vmixStatus.connected) {
      setAutoStartWaiting(true);
      return;
    }

    // vMix is ready -> pick exact block running right now (never restart block 0 after day has ended)
    autoBootFiredRef.current = true;
    autoBootHandledThisConnectRef.current = true;
    setAutoStartWaiting(false);

    const fresh = computeVirtualSchedule(new Date(), scheduleDays, bStartHour);
    if (fresh.block) {
      appendLog(
        'AUTO_BOOT',
        { block: fresh.block.title, offsetSec: fresh.elapsedSec },
        true,
        `vMix detectado listo -> iniciando emisión automática (${fresh.dateKey})`
      );
      void takeBlockOnAir(fresh.block, fresh.elapsedSec, 'AUTO', fresh.dateKey, true);
    } else if (fresh.isWaitingForFirst && fresh.nextBlock) {
      appendLog(
        'AUTO_BOOT',
        { next: fresh.nextBlock.title, startTime: fresh.nextBlock.startTime },
        true,
        `Esperando inicio de parrilla (${fresh.nextBlock.startTime})`
      );
      setPlayout((prev) => ({
        ...prev,
        isRunning: true,
        autoFollow: true,
        dateKey: fresh.dateKey,
        currentBlockId: null,
        elapsedSec: 0,
        anchorElapsedSec: 0,
        anchorTimestampMs: Date.now(),
        emergencyActive: vmixConfig.autoFallbackToEmergency !== false,
      }));
      if (vmixConfig.autoFallbackToEmergency !== false) {
        void triggerEmergencySlateRef.current?.(
          `Espera programada hasta ${fresh.nextBlock.startTime} (${fresh.nextBlock.title})`
        );
      }
    }
  }, [
    appendLog,
    playout.isRunning,
    scheduleDays,
    takeBlockOnAir,
    vmixConfig.autoFallbackToEmergency,
    vmixConfig.autoStartBroadcastOnBoot,
    vmixStatus.connected,
  ]);

  // One-click sync: jump vMix straight to the exact current wall-clock program & elapsed second
  const syncToWallClockNow = useCallback(async () => {
    const fresh = computeVirtualSchedule(
      new Date(),
      scheduleDays,
      loadV3Settings().broadcastDayStartHour
    );
    if (!fresh.block) {
      setPlayout((prev) => ({
        ...prev,
        dateKey: fresh.dateKey,
        lastError: fresh.isWaitingForFirst
          ? `La parrilla de hoy inicia a las ${fresh.nextBlock?.startTime || ''}.`
          : fresh.dayEnded
          ? 'La programación de hoy ya finalizó.'
          : 'No hay programación cargada para la fecha actual.',
      }));
      return false;
    }
    manualPauseRef.current = false;
    appendLog(
      'BG_CLOCK_SYNC',
      { block: fresh.block.title, offsetSec: fresh.elapsedSec },
      true,
      `Entrando en horario actual (${fresh.wallTimeStr} -> ${fresh.block.title} +${secondsToTimecode(fresh.elapsedSec)})`
    );
    await takeBlockOnAir(fresh.block, fresh.elapsedSec, 'AUTO', fresh.dateKey, true);
    return true;
  }, [appendLog, scheduleDays, takeBlockOnAir]);

  // Auto-join exact wall-clock schedule when vMix reconnects (false -> true) if background clock is active
  useEffect(() => {
    const wasConnected = prevVmixConnectedRef.current;
    const isNowConnected = vmixStatus.connected;
    prevVmixConnectedRef.current = isNowConnected;

    if (!isNowConnected) {
      autoBootHandledThisConnectRef.current = false;
      return;
    }

    if (
      wasConnected ||
      autoBootHandledThisConnectRef.current ||
      vmixConfig.connectionMode === 'simulator' ||
      !bgClockPrefs.enabled ||
      !bgClockPrefs.autoSyncOnReconnect ||
      manualPauseRef.current ||
      stoppedOffAirRef.current
    ) {
      return;
    }

    const fresh = computeVirtualSchedule(
      new Date(),
      scheduleDays,
      loadV3Settings().broadcastDayStartHour
    );
    if (!fresh.block) return;

    const cur = playoutRef.current;
    const alreadyAligned =
      cur.isRunning &&
      cur.dateKey === fresh.dateKey &&
      cur.currentBlockId === fresh.block.id &&
      Math.abs(cur.elapsedSec - fresh.elapsedSec) <= 5;
    if (alreadyAligned) return;

    appendLog(
      'BG_RECONNECT_SYNC',
      { block: fresh.block.title, offsetSec: fresh.elapsedSec },
      true,
      `vMix reconectado -> entrando en horario actual (${fresh.block.title} +${secondsToTimecode(fresh.elapsedSec)})`
    );
    void takeBlockOnAir(fresh.block, fresh.elapsedSec, 'AUTO', fresh.dateKey, true);
  }, [
    appendLog,
    bgClockPrefs.autoSyncOnReconnect,
    bgClockPrefs.enabled,
    scheduleDays,
    takeBlockOnAir,
    vmixConfig.connectionMode,
    vmixStatus.connected,
  ]);

  // Trigger Commercial Break Mid-Program: uses existing VideoList if present, otherwise AddInput per spot
  const triggerAdBreak = useCallback(
    async (
      podId: string,
      cueId?: string,
      maxSpotsOverride?: number,
      resolvedSpotIds?: string[]
    ) => {
      if (!currentBlock) return;
      if (playout.interruptedProgram || adTriggerLockRef.current || resumeLockRef.current) return;

      const pod = adPods.find((p) => p.id === podId) || adPods[0];
      if (!pod) return;

      const startCursor = spotRotationCursorRef.current[pod.id] || 0;
      const adQueue: InterruptedProgramState['adQueue'] = [];
      let trafficWarnings: string[] = [];

      if (trafficConfig) {
        // Build today's play count map by mediaId using As-Run history
        const pathToId = new Map<string, string>();
        mediaItems.forEach((m) => pathToId.set(m.filePath.trim().toLowerCase(), m.id));
        const spotPlaysByMediaId: Record<string, number> = {};
        for (const entry of asRunLogs) {
          if (entry.dateKey !== playout.dateKey || entry.eventType !== 'AD_SPOT_AIRED') continue;
          const mId = pathToId.get(entry.filePath.trim().toLowerCase());
          if (mId) spotPlaysByMediaId[mId] = (spotPlaysByMediaId[mId] || 0) + 1;
        }

        const selection = selectTrafficSpotsForBreak({
          pod,
          mediaItems,
          trafficConfig,
          dateKey: playout.dateKey,
          spotPlaysByMediaId,
          spotCursor: startCursor,
          maxSpotsOverride,
          forcedSpotIds: resolvedSpotIds,
          includeBumpers: true,
        });
        spotRotationCursorRef.current[pod.id] = selection.nextCursor;
        trafficWarnings = selection.warnings;
        selection.queue.forEach((item) => {
          adQueue.push({
            id: item.id,
            title: item.title,
            filePath: item.filePath,
            durationSec: item.durationSec,
            role: item.role,
          });
        });
      } else {
        const mediaMap = new Map(mediaItems.map((m) => [m.id, m]));
        const intro = mediaMap.get(pod.introMediaId);
        if (intro) {
          adQueue.push({
            id: intro.id,
            title: intro.title,
            filePath: intro.filePath,
            durationSec: intro.durationSec,
            role: 'intro',
          });
        }
        const validSpotIds =
          resolvedSpotIds && resolvedSpotIds.length > 0
            ? resolvedSpotIds.filter((sId) => mediaMap.has(sId))
            : pod.spotIds.filter((sId) => mediaMap.has(sId));
        const limit =
          maxSpotsOverride && maxSpotsOverride > 0
            ? Math.min(maxSpotsOverride, validSpotIds.length)
            : validSpotIds.length;
        const selectedSpotIds: string[] = [];
        if (validSpotIds.length > 0) {
          for (let i = 0; i < limit; i++) {
            selectedSpotIds.push(validSpotIds[(startCursor + i) % validSpotIds.length]);
          }
          spotRotationCursorRef.current[pod.id] = (startCursor + limit) % validSpotIds.length;
        }
        selectedSpotIds.forEach((sId) => {
          const spot = mediaMap.get(sId);
          if (spot) {
            adQueue.push({
              id: spot.id,
              title: spot.title,
              filePath: spot.filePath,
              durationSec: spot.durationSec,
              role: 'spot',
            });
          }
        });
        const outro = mediaMap.get(pod.outroMediaId);
        if (outro) {
          adQueue.push({
            id: outro.id,
            title: outro.title,
            filePath: outro.filePath,
            durationSec: outro.durationSec,
            role: 'outro',
          });
        }
      }

      if (trafficWarnings.length > 0) {
        appendLog('Tráfico TV', { Pod: pod.name }, true, trafficWarnings.join(' · '));
      }

      if (adQueue.length === 0) {
        setPlayout((prev) => ({
          ...prev,
          lastError: `La tanda "${pod.name}" no tiene spots elegibles hoy.`,
        }));
        return;
      }

      adTriggerLockRef.current = true;
      try {
        if (cueId) {
          triggeredCueIdsRef.current.add(cueId);
        }

        const pausedAtSec = playout.elapsedSec;
        let programInput = activeManagedKeyRef.current || currentBlock.vmixInputName || '1';

        if (vmixConfig.connectionMode !== 'simulator') {
          const liveSt = await fetchVmixStatus(vmixConfig);
          if (liveSt.connected) {
            const byKey = liveSt.inputs.find(
              (i) => i.key === programInput || String(i.number) === programInput
            );
            if (byKey) {
              programInput = byKey.key || String(byKey.number);
              activeManagedKeyRef.current = byKey.key || activeManagedKeyRef.current;
            } else if (currentBlock.filePath) {
              const fn = (currentBlock.filePath.split(/[/\\]/).pop() || '').toLowerCase();
              const byFile = liveSt.inputs.find(
                (i) => i.title.toLowerCase() === fn || i.number === liveSt.activeInput
              );
              if (byFile) {
                programInput = byFile.key || String(byFile.number);
                activeManagedKeyRef.current = byFile.key || activeManagedKeyRef.current;
              }
            }
          }
        }

        let adPlaybackMode: 'list' | 'dynamic' = 'list';
        let adTargetInput = String(vmixConfig.adInputNumber || 4);
        let adConfirmed = vmixConfig.connectionMode === 'simulator';

        const listRes = await loadAdPodIntoVmixList(
          vmixConfig,
          vmixConfig.adInputNumber || 4,
          adQueue.map((item) => item.filePath)
        );
        appendLog('Tanda List / Check', { Input: listRes.targetInput }, listRes.ok, listRes.detail);

        if (listRes.ok) {
          adPlaybackMode = 'list';
          adTargetInput = listRes.targetInput;
          await dispatchVmix('SelectIndex', { Input: adTargetInput, Value: 1 });
          const txAd = await transitionAndEnsureOnAir(vmixConfig, adTargetInput, {
            restartIfZero: false,
            onCommand: appendLog,
          });
          adConfirmed = vmixConfig.connectionMode === 'simulator' || txAd.activeConfirmed;
        } else {
          // Input #adInputNumber does not exist or is not a VideoList -> load Spot 1 directly with AddInput
          const firstSpotLoad = await ensureVmixInputLoaded(
            vmixConfig,
            'Publicidad',
            adQueue[0].filePath,
            vmixInputsRef.current
          );
          appendLog(
            'AddInput Publicidad',
            { Input: firstSpotLoad.targetInput },
            firstSpotLoad.ok,
            firstSpotLoad.detail
          );

          if (!firstSpotLoad.ok && vmixConfig.connectionMode !== 'simulator') {
            setPlayout((prev) => ({
              ...prev,
              lastError: `No se pudo cargar el anuncio en vMix: ${firstSpotLoad.detail}`,
            }));
            appendAsRun({
              eventType: 'AD_SPOT_AIRED',
              title: adQueue[0].title,
              subtitle: `${pod.name} (1/${adQueue.length})`,
              category: adQueue[0].role === 'spot' ? 'ad' : 'bumper',
              durationSec: 0,
              filePath: adQueue[0].filePath,
              vmixInput: String(vmixConfig.adInputNumber || 4),
              confirmed: false,
              notes: `FALLO al cargar en vMix: ${firstSpotLoad.detail}`,
            });
            return;
          }

          adPlaybackMode = 'dynamic';
          adTargetInput = firstSpotLoad.targetInput;
          activeAdManagedKeyRef.current = firstSpotLoad.isManagedInput ? adTargetInput : null;

          const txAd = await transitionAndEnsureOnAir(vmixConfig, adTargetInput, {
            restartIfZero: true,
            onCommand: appendLog,
          });
          adConfirmed = vmixConfig.connectionMode === 'simulator' || txAd.activeConfirmed;
        }

        const prefs = loadLocalBroadcastPrefs();
        const v3Ads = loadV3Settings();
        const adVol = Math.min(prefs.adAudioVolume, v3Ads.audioCategoryPresets.ad);
        if (adVol < 100) {
          void setVmixInputVolume(vmixConfig, adTargetInput, adVol);
        }

        await clearAllTitleOverlays(true);
        if (vmixConfig.enableOverlays && v3Ads.overlayRules.hideOnAds) {
          await setVmixOverlayState(vmixConfig, false);
        }

        // Pause the main program AFTER transitioning to the ad so vMix never freezes/blacks on screen
        await dispatchVmix('Pause', { Input: programInput });

        const nowMs = Date.now();
        setPlayout((prev) => ({
          ...prev,
          isRunning: true,
          overlayActive:
            vmixConfig.enableOverlays && v3Ads.overlayRules.hideOnAds ? false : prev.overlayActive,
          preloadedAdBreakId: null,
          lastError: adConfirmed ? null : 'vMix no confirmó la entrada de tanda publicitaria en PGM.',
          interruptedProgram: {
            blockId: currentBlock.id,
            title: currentBlock.title,
            subtitle: currentBlock.subtitle,
            filePath: currentBlock.filePath,
            vmixInputName: currentBlock.vmixInputName,
            resolvedVmixKey: programInput,
            pausedAtSec,
            totalDurationSec: currentBlock.durationSec,
            prerollOverlapSec: pod.prerollOverlapSec ?? vmixConfig.autoResumePrerollSec,
            adPodId: pod.id,
            adPodName: pod.name,
            adQueue,
            adPlaybackMode,
            activeAdInputKey: adTargetInput,
            adConfirmedOnAir: adConfirmed,
            currentAdIndex: 0,
            currentAdElapsedSec: 0,
            adAnchorTimestampMs: nowMs,
            adAnchorElapsedSec: 0,
          },
        }));

        appendAsRun({
          eventType: 'AD_BREAK_START',
          title: `Pausa Publicitaria: ${pod.name}`,
          subtitle: `Interrumpe: ${currentBlock.title}`,
          category: 'ad',
          durationSec: adQueue.reduce((acc, a) => acc + a.durationSec, 0),
          filePath: '-',
          vmixInput: adTargetInput,
          confirmed: adConfirmed,
          notes: `Posición guardada para retorno: ${secondsToTimecode(pausedAtSec)}`,
        });

        appendAsRun({
          eventType: 'AD_SPOT_AIRED',
          title: adQueue[0].title,
          subtitle: `${pod.name} (1/${adQueue.length})`,
          category: adQueue[0].role === 'spot' ? 'ad' : 'bumper',
          durationSec: adQueue[0].durationSec,
          filePath: adQueue[0].filePath,
          vmixInput: adTargetInput,
          confirmed: adConfirmed,
          notes: adConfirmed
            ? 'Confirmado en PGM (corte publicitario)'
            : 'Sin confirmación PGM de vMix',
        });
      } finally {
        adTriggerLockRef.current = false;
      }
    },
    [
      adPods,
      appendAsRun,
      appendLog,
      asRunLogs,
      currentBlock,
      dispatchVmix,
      mediaItems,
      playout.dateKey,
      playout.elapsedSec,
      playout.interruptedProgram,
      trafficConfig,
      vmixConfig,
    ]
  );

  // Advance to next spot within an active ad pod (List SelectIndex or Dynamic AddInput)
  const advanceToAdSpot = useCallback(
    async (inter: InterruptedProgramState, nextIdx: number) => {
      const nextAd = inter.adQueue[nextIdx];
      if (!nextAd) return;
      try {
        let nextTarget = inter.activeAdInputKey || String(vmixConfig.adInputNumber || 4);
        const prevDynamicAdKey = activeAdManagedKeyRef.current;
        let spotConfirmed = vmixConfig.connectionMode === 'simulator';

        if (inter.adPlaybackMode === 'dynamic') {
          const loadRes = await ensureVmixInputLoaded(
            vmixConfig,
            'Publicidad',
            nextAd.filePath,
            vmixInputsRef.current
          );
          appendLog('AddInput Publicidad', { Input: loadRes.targetInput }, loadRes.ok, loadRes.detail);
          if (loadRes.ok || vmixConfig.connectionMode === 'simulator') {
            nextTarget = loadRes.targetInput;
            activeAdManagedKeyRef.current = loadRes.isManagedInput ? nextTarget : null;
            const tx = await transitionAndEnsureOnAir(vmixConfig, nextTarget, {
              restartIfZero: true,
              onCommand: appendLog,
            });
            spotConfirmed = vmixConfig.connectionMode === 'simulator' || tx.activeConfirmed;
            if (
              vmixConfig.autoRemovePreviousInput &&
              prevDynamicAdKey &&
              prevDynamicAdKey !== nextTarget
            ) {
              setTimeout(() => {
                void removeVmixInput(vmixConfig, prevDynamicAdKey);
              }, Math.max(400, (vmixConfig.transitionMs || 400) + 250));
            }
          }
        } else {
          const selRes = await dispatchVmix('SelectIndex', {
            Input: nextTarget,
            Value: nextIdx + 1,
          });
          const playRes = await dispatchVmix('Play', { Input: nextTarget });
          spotConfirmed = vmixConfig.connectionMode === 'simulator' || (selRes.ok && playRes.ok);
        }

        const nowMs = Date.now();
        setPlayout((prev) =>
          prev.interruptedProgram
            ? {
                ...prev,
                interruptedProgram: {
                  ...prev.interruptedProgram,
                  activeAdInputKey: nextTarget,
                  adConfirmedOnAir: spotConfirmed,
                  currentAdIndex: nextIdx,
                  currentAdElapsedSec: 0,
                  adAnchorElapsedSec: 0,
                  adAnchorTimestampMs: nowMs,
                },
              }
            : prev
        );

        appendAsRun({
          eventType: 'AD_SPOT_AIRED',
          title: nextAd.title,
          subtitle: `${inter.adPodName} (${nextIdx + 1}/${inter.adQueue.length})`,
          category: nextAd.role === 'spot' ? 'ad' : 'bumper',
          durationSec: spotConfirmed ? nextAd.durationSec : 0,
          filePath: nextAd.filePath,
          vmixInput: nextTarget,
          confirmed: spotConfirmed,
          notes: spotConfirmed
            ? 'Confirmado en corte publicitario'
            : 'vMix no confirmó reproducción del spot',
        });
      } finally {
        adAdvanceLockRef.current = false;
      }
    },
    [appendAsRun, appendLog, dispatchVmix, vmixConfig]
  );
  advanceToAdSpotRef.current = advanceToAdSpot;

  // Resume interrupted program right where it left off (minus preroll overlap, clamped to trimStartSec)
  const resumeInterruptedProgram = useCallback(async () => {
    const interrupted = playout.interruptedProgram;
    if (!interrupted) {
      resumeLockRef.current = false;
      return;
    }

    resumeLockRef.current = true;
    try {
      const origBlk = activeDayRef.current?.blocks.find((b) => b.id === interrupted.blockId);
      const origTrim = origBlk ? getBlockTrim(origBlk) : { trimStartSec: 0, trimEndSec: 0 };
      const resumeSec = Math.max(
        origTrim.trimStartSec,
        interrupted.pausedAtSec - (interrupted.prerollOverlapSec || 0)
      );
      let programInput =
        interrupted.resolvedVmixKey ||
        activeManagedKeyRef.current ||
        interrupted.vmixInputName ||
        '1';

      // Verify programInput still exists in vMix; if not, locate by file or reload it
      if (vmixConfig.connectionMode !== 'simulator') {
        const liveSt = await fetchVmixStatus(vmixConfig);
        if (liveSt.connected) {
          const exists = liveSt.inputs.find(
            (i) => i.key === programInput || String(i.number) === programInput
          );
          if (exists) {
            programInput = exists.key || String(exists.number);
          } else {
            const fn = (interrupted.filePath.split(/[/\\]/).pop() || '').toLowerCase();
            const byFile = fn
              ? liveSt.inputs.find((i) => i.title.toLowerCase() === fn)
              : undefined;
            if (byFile) {
              programInput = byFile.key || String(byFile.number);
            } else if (interrupted.filePath) {
              const reloaded = await ensureVmixInputLoaded(
                vmixConfig,
                interrupted.vmixInputName || '1',
                interrupted.filePath,
                liveSt.inputs
              );
              appendLog('Reload Program', { Input: reloaded.targetInput }, reloaded.ok, reloaded.detail);
              programInput = reloaded.targetInput;
            }
          }
          activeManagedKeyRef.current = programInput;
        }
      }

      // Transition safely back to programInput (never double-toggles Fade if already active) and confirm On Air
      const res = await transitionAndEnsureOnAir(vmixConfig, programInput, {
        startAtSec: resumeSec,
        restartIfZero: false,
        onCommand: appendLog,
      });

      const adKey = interrupted.activeAdInputKey || activeAdManagedKeyRef.current;
      if (interrupted.adPlaybackMode === 'dynamic') {
        const keyToRemove = activeAdManagedKeyRef.current || adKey;
        activeAdManagedKeyRef.current = null;
        if (keyToRemove && keyToRemove !== programInput) {
          setTimeout(() => {
            void removeVmixInput(vmixConfig, keyToRemove);
          }, Math.max(400, (vmixConfig.transitionMs || 400) + 250));
        }
      } else {
        const listTarget = adKey || String(vmixConfig.adInputNumber || 4);
        await dispatchVmix('Pause', { Input: listTarget });
      }

      const v3Res = loadV3Settings();
      if (vmixConfig.enableOverlays && v3Res.overlayRules.showOnPrograms) {
        await setVmixOverlayState(vmixConfig, true);
      }

      const nowMs = Date.now();
      setPlayout((prev) => ({
        ...prev,
        currentBlockId: interrupted.blockId,
        elapsedSec: resumeSec,
        anchorElapsedSec: resumeSec,
        anchorTimestampMs: nowMs,
        overlayActive:
          vmixConfig.enableOverlays && v3Res.overlayRules.showOnPrograms ? true : prev.overlayActive,
        interruptedProgram: null,
        lastError:
          !res.activeConfirmed && vmixConfig.connectionMode !== 'simulator'
            ? 'El programa se reanudó pero vMix no confirmó el cambio a Salida (PGM). Verifica el input activo.'
            : null,
      }));

      appendAsRun({
        eventType: 'PROGRAM_RESUME',
        title: interrupted.title,
        subtitle: interrupted.subtitle,
        category: 'program',
        durationSec: Math.max(0, interrupted.totalDurationSec - resumeSec),
        filePath: interrupted.filePath,
        vmixInput: programInput,
        notes: `Retorno automático tras tanda en ${secondsToTimecode(resumeSec)}`,
      });
    } finally {
      resumeLockRef.current = false;
    }
  }, [appendAsRun, appendLog, dispatchVmix, playout.interruptedProgram, vmixConfig]);
  resumeInterruptedProgramRef.current = resumeInterruptedProgram;

  const startBroadcast = useCallback(async () => {
    manualPauseRef.current = false;
    stoppedOffAirRef.current = false;

    if (playout.interruptedProgram) {
      const adInput =
        playout.interruptedProgram.activeAdInputKey ||
        activeAdManagedKeyRef.current ||
        String(vmixConfig.adInputNumber || 4);
      const adPosSec = Math.max(0, Math.floor(playout.interruptedProgram.currentAdElapsedSec || 0));
      await dispatchVmix('SetPosition', { Input: adInput, Value: adPosSec * 1000 });
      await dispatchVmix('Play', { Input: adInput });
      const nowMs = Date.now();
      setPlayout((prev) => ({
        ...prev,
        isRunning: true,
        anchorTimestampMs: nowMs,
        anchorElapsedSec: prev.elapsedSec,
        interruptedProgram: prev.interruptedProgram
          ? {
              ...prev.interruptedProgram,
              adAnchorTimestampMs: nowMs,
              adAnchorElapsedSec: adPosSec,
            }
          : null,
      }));
      return;
    }

    if (bgClockPrefs.enabled) {
      const fresh = computeVirtualSchedule(
        new Date(),
        scheduleDays,
        loadV3Settings().broadcastDayStartHour
      );
      if (fresh.block) {
        // Always jump into vMix at the exact current wall-clock block & minute/second (never restart at 0:00)
        await syncToWallClockNow();
        return;
      }
    }

    if (currentBlock) {
      const startSec = currentBlock.sourceType === 'live' ? 0 : Math.max(0, Math.floor(playout.elapsedSec || 0));
      await takeBlockOnAir(currentBlock, startSec, 'MANUAL');
      return;
    }

    if (activeDay?.blocks[0]) {
      await takeBlockOnAir(activeDay.blocks[0], 0, 'MANUAL');
    }
  }, [
    activeDay,
    bgClockPrefs.enabled,
    currentBlock,
    dispatchVmix,
    playout.dateKey,
    playout.elapsedSec,
    playout.interruptedProgram,
    scheduleDays,
    syncToWallClockNow,
    takeBlockOnAir,
    vmixConfig.adInputNumber,
  ]);

  const stopBroadcast = useCallback(async () => {
    manualPauseRef.current = true;
    stoppedOffAirRef.current = true;
    if (pendingCleanupTimerRef.current) {
      clearTimeout(pendingCleanupTimerRef.current);
      pendingCleanupTimerRef.current = null;
    }
    preloadedBlockRef.current = null;
    preloadAttemptedBlockIdRef.current = null;

    const progKey = activeManagedKeyRef.current;
    const adKey = activeAdManagedKeyRef.current || playout.interruptedProgram?.activeAdInputKey || null;
    const fallbackTarget =
      progKey || currentBlock?.liveInputRef || currentBlock?.vmixInputName || '';

    // Hide logo + both title overlays when stopping broadcast off air
    await clearAllTitleOverlays(true);
    if (playout.overlayActive) {
      await setVmixOverlayState(vmixConfig, false);
    }

    // Pause active ad/program input first so audio stops instantly
    if (adKey) {
      await dispatchVmix('Pause', { Input: adKey });
      await dispatchVmix('SetPosition', { Input: adKey, Value: 0 });
    }
    if (fallbackTarget) {
      await dispatchVmix('Pause', { Input: fallbackTarget });
      if (currentBlock?.sourceType !== 'live') {
        await dispatchVmix('SetPosition', { Input: fallbackTarget, Value: 0 });
      }
    }

    // Remove managed dynamic inputs from vMix so the video completely exits On-Air
    if (activeAdManagedKeyRef.current) {
      const remAd = await removeVmixInput(vmixConfig, activeAdManagedKeyRef.current);
      appendLog('RemoveInput (Ad)', { Input: activeAdManagedKeyRef.current }, remAd.ok, remAd.detail);
      activeAdManagedKeyRef.current = null;
    }
    if (progKey) {
      const remProg = await removeVmixInput(vmixConfig, progKey);
      appendLog('RemoveInput (PGM)', { Input: progKey }, remProg.ok, remProg.detail);
      activeManagedKeyRef.current = null;
    } else if (fallbackTarget) {
      // Static/named input: send to Preview out if it isn't deleted
      appendLog(
        'Detener Emisión',
        { Input: fallbackTarget },
        true,
        'Input fijo pausado y reiniciado en 00:00 (no eliminado).'
      );
    }

    const nowMs = Date.now();
    setPlayout((prev) => ({
      ...prev,
      isRunning: false,
      overlayActive: false,
      elapsedSec: 0,
      anchorElapsedSec: 0,
      anchorTimestampMs: nowMs,
      interruptedProgram: null,
      emergencyActive: false,
      preloadedBlockId: null,
      lastError: null,
    }));
  }, [
    appendLog,
    clearAllTitleOverlays,
    currentBlock,
    dispatchVmix,
    playout.interruptedProgram,
    playout.overlayActive,
    vmixConfig,
  ]);

  const togglePlayPause = useCallback(async () => {
    // If currently stopped completely off air, resume via full take on air
    if (!playout.isRunning && (stoppedOffAirRef.current || (!currentBlock && !playout.interruptedProgram))) {
      await startBroadcast();
      return;
    }

    const nextRunning = !playout.isRunning;
    manualPauseRef.current = !nextRunning;
    const isAd = Boolean(playout.interruptedProgram);
    const targetInput = isAd
      ? playout.interruptedProgram!.activeAdInputKey ||
        activeAdManagedKeyRef.current ||
        String(vmixConfig.adInputNumber || 4)
      : activeManagedKeyRef.current ||
        currentBlock?.liveInputRef ||
        currentBlock?.vmixInputName ||
        '1';

    if (nextRunning) {
      // Resume at the EXACT timecode stored in playout without removing/reloading the video
      const resumeSec = isAd
        ? Math.max(0, Math.floor(playout.interruptedProgram!.currentAdElapsedSec || 0))
        : Math.max(0, Math.floor(playout.elapsedSec || 0));
      if (isAd || currentBlock?.sourceType !== 'live') {
        await dispatchVmix('SetPosition', {
          Input: targetInput,
          Value: resumeSec * 1000,
        });
      }
      await dispatchVmix('Play', { Input: targetInput });
    } else {
      // Pause ONLY in vMix — keeps the video loaded and on screen
      await dispatchVmix('Pause', { Input: targetInput });
    }

    const nowMs = Date.now();
    setPlayout((prev) => ({
      ...prev,
      isRunning: nextRunning,
      currentBlockId: prev.currentBlockId || currentBlock?.id || null,
      anchorTimestampMs: nowMs,
      anchorElapsedSec: prev.elapsedSec,
      interruptedProgram: prev.interruptedProgram
        ? {
            ...prev.interruptedProgram,
            adAnchorTimestampMs: nowMs,
            adAnchorElapsedSec: prev.interruptedProgram.currentAdElapsedSec,
          }
        : null,
    }));
  }, [
    currentBlock,
    dispatchVmix,
    playout.elapsedSec,
    playout.interruptedProgram,
    playout.isRunning,
    startBroadcast,
    vmixConfig.adInputNumber,
  ]);

  const setActiveDateKey = useCallback((dateKey: string) => {
    triggeredFixedIdsRef.current.clear();
    triggeredCueIdsRef.current.clear();
    preloadAttemptedBlockIdRef.current = null;
    preloadedBlockRef.current = null;
    setPlayout((prev) => ({
      ...prev,
      dateKey,
      currentBlockId: null,
      elapsedSec: 0,
      anchorElapsedSec: 0,
      anchorTimestampMs: Date.now(),
      interruptedProgram: null,
    }));
  }, []);

  const stopAndClearPlayoutIfDateInRange = useCallback((dateKeys: string[]) => {
    if (dateKeys.length === 0) return;
    const keySet = new Set(dateKeys);
    setPlayout((prev) => {
      if (!keySet.has(prev.dateKey)) return prev;
      manualPauseRef.current = true;
      preloadedBlockRef.current = null;
      eofTriggeredBlockRef.current = null;
      triggeredFixedIdsRef.current.clear();
      triggeredCueIdsRef.current.clear();
      return {
        ...prev,
        isRunning: false,
        currentBlockId: null,
        elapsedSec: 0,
        anchorElapsedSec: 0,
        anchorTimestampMs: Date.now(),
        interruptedProgram: null,
        preloadedBlockId: null,
        emergencyActive: false,
      };
    });
  }, []);

  const toggleAutoFollow = useCallback(() => {
    setPlayout((prev) => ({ ...prev, autoFollow: !prev.autoFollow }));
  }, []);

  const toggleLiveHold = useCallback(() => {
    setPlayout((prev) => ({
      ...prev,
      liveHoldActive: !prev.liveHoldActive,
      pendingFixedBlock: !prev.liveHoldActive ? prev.pendingFixedBlock : null,
    }));
  }, []);

  const confirmPendingFixedBlock = useCallback(async () => {
    const pending = playoutRef.current.pendingFixedBlock;
    if (!pending) return;
    const targetBlk = activeDayRef.current?.blocks.find((b) => b.id === pending.blockId);
    setPlayout((prev) => ({ ...prev, pendingFixedBlock: null, liveHoldActive: false }));
    if (targetBlk) {
      await takeBlockOnAir(targetBlk, 0, 'FIXED');
    }
  }, [takeBlockOnAir]);

  const dismissPendingFixedBlock = useCallback(() => {
    setPlayout((prev) => ({ ...prev, pendingFixedBlock: null }));
  }, []);

  const scrubCurrentPosition = useCallback(
    async (sec: number) => {
      if (!currentBlock || playout.interruptedProgram || currentBlock.sourceType === 'live') return;
      const clamped = Math.max(0, Math.min(currentBlock.durationSec - 1, sec));
      await dispatchVmix('SetPosition', {
        Input: activeManagedKeyRef.current || currentBlock.vmixInputName || '1',
        Value: Math.floor(clamped * 1000),
      });
      // Mark cues before the scrubbed target so jumping forward never triggers an earlier cortinilla/break
      for (const cue of currentBlock.adBreaks) {
        if (cue.offsetSec < clamped) {
          triggeredCueIdsRef.current.add(cue.id);
        }
      }
      setPlayout((prev) => ({
        ...prev,
        elapsedSec: clamped,
        anchorElapsedSec: clamped,
        anchorTimestampMs: Date.now(),
      }));
    },
    [currentBlock, dispatchVmix, playout.interruptedProgram]
  );

  // Drift-free 24/7 Playout Automation Loop (anchored to Date.now() + midnight rollover + 5s hard-start window)
  useEffect(() => {
    const timer = setInterval(() => {
      const currentWall = new Date();
      const nowMs = currentWall.getTime();
      setNow(currentWall);
      onDailyRefreshCheck?.(currentWall);

      const prev = playoutRef.current;
      if (!prev.isRunning) return;

      // 0. 24/7 Broadcast Day Rollover (configurable start hour, default 05:00)
      const bStartHour = loadV3Settings().broadcastDayStartHour;
      const currentWallDateKey = getBroadcastDateKey(currentWall, bStartHour);
      let workingDay = activeDayRef.current;
      const wallSecOfDay =
        currentWall.getHours() * 3600 +
        currentWall.getMinutes() * 60 +
        currentWall.getSeconds();
      const wallOffsetSec = toBroadcastOffsetSec(wallSecOfDay, bStartHour);

      if (currentWallDateKey !== prev.dateKey) {
        const tomorrow = scheduleDays.find((d) => d.dateKey === currentWallDateKey);
        if (tomorrow) {
          workingDay = tomorrow;
          triggeredFixedIdsRef.current.clear();
          savePersistedFixedIds(currentWallDateKey, triggeredFixedIdsRef.current);
          triggeredCueIdsRef.current.clear();
          adPreloadAttemptedCueIdRef.current = null;
          const fresh = computeVirtualSchedule(currentWall, scheduleDays, bStartHour);
          const firstBlk = fresh.block || (fresh.isWaitingForFirst ? fresh.nextBlock : tomorrow.blocks[0]);
          const startNow = Boolean(fresh.block);
          const startOffsetSec = fresh.block ? fresh.elapsedSec : 0;

          setPlayout((curr) => ({
            ...curr,
            dateKey: currentWallDateKey,
            currentBlockId: startNow && firstBlk ? firstBlk.id : null,
            elapsedSec: startOffsetSec,
            anchorElapsedSec: startOffsetSec,
            anchorTimestampMs: nowMs,
            interruptedProgram: null,
            pendingFixedBlock: null,
            emergencyActive: !startNow && vmixConfig.autoFallbackToEmergency !== false,
          }));

          if (startNow && firstBlk) {
            void takeBlockOnAir(firstBlk, startOffsetSec, 'AUTO', currentWallDateKey);
          } else if (vmixConfig.autoFallbackToEmergency !== false) {
            void triggerEmergencySlateRef.current?.(
              firstBlk && fresh.isWaitingForFirst
                ? `Espera programada hasta ${firstBlk.startTime} (${firstBlk.title})`
                : 'Cambio de jornada sin emisión activa'
            );
          }
          return;
        }
      }

      if (!workingDay) return;

      const curActiveBlkForGuard = prev.currentBlockId
        ? workingDay.blocks.find((b) => b.id === prev.currentBlockId)
        : undefined;

      // 1. Check Horarios Fijos (Hard-Start with 180s grace window, persisted across reloads, protecting Live Hold!)
      const fixedMatch = workingDay.blocks.find((b) => {
        if (!b.isFixedTime) return false;
        if (triggeredFixedIdsRef.current.has(b.id) || b.id === prev.currentBlockId) {
          return false;
        }
        const targetOffset = toBroadcastOffsetSec(timecodeToSeconds(b.startTime), bStartHour);
        return wallOffsetSec >= targetOffset && wallOffsetSec - targetOffset <= 180;
      });

      if (fixedMatch) {
        triggeredFixedIdsRef.current.add(fixedMatch.id);
        savePersistedFixedIds(prev.dateKey, triggeredFixedIdsRef.current);

        // Protect Live feeds from abrupt automatic cuts when Live Hold or manual return is active
        const protectLive =
          curActiveBlkForGuard?.sourceType === 'live' &&
          (prev.liveHoldActive || curActiveBlkForGuard.liveReturnMode === 'manual');

        if (protectLive) {
          appendLog(
            'HOLD_LIVE',
            { Bloque: fixedMatch.title, Hora: fixedMatch.startTime },
            true,
            `En Vivo protegido: "${fixedMatch.title}" espera confirmación del operador.`
          );
          setPlayout((curr) => ({
            ...curr,
            pendingFixedBlock: {
              blockId: fixedMatch.id,
              title: fixedMatch.title,
              startTime: fixedMatch.startTime,
              detectedAtMs: nowMs,
              reason: curr.liveHoldActive ? 'live_hold' : 'live_manual',
            },
          }));
        } else {
          setPlayout((curr) => ({
            ...curr,
            currentBlockId: fixedMatch.id,
            elapsedSec: 0,
            anchorElapsedSec: 0,
            anchorTimestampMs: nowMs,
            interruptedProgram: null,
            pendingFixedBlock: null,
            emergencyActive: false,
          }));
          void takeBlockOnAir(fixedMatch, 0, 'FIXED');
          return;
        }
      }

      // 2. If inside a Commercial Break (Ad Pod), advance using Date.now() anchor & auto-resume
      if (prev.interruptedProgram) {
        const inter = prev.interruptedProgram;
        const activeAd = inter.adQueue[inter.currentAdIndex];
        if (!activeAd) {
          setPlayout((curr) => ({ ...curr, interruptedProgram: null }));
          return;
        }

        if (adAdvanceLockRef.current || resumeLockRef.current) {
          return;
        }

        const nextAdElapsed = Math.max(
          0,
          inter.adAnchorElapsedSec + Math.floor((nowMs - inter.adAnchorTimestampMs) / 1000)
        );

        if (nextAdElapsed < activeAd.durationSec) {
          setPlayout((curr) =>
            curr.interruptedProgram && curr.interruptedProgram.currentAdElapsedSec !== nextAdElapsed
              ? {
                  ...curr,
                  interruptedProgram: {
                    ...curr.interruptedProgram,
                    currentAdElapsedSec: nextAdElapsed,
                  },
                }
              : curr
          );
          return;
        }

        const nextIdx = inter.currentAdIndex + 1;
        if (nextIdx < inter.adQueue.length) {
          adAdvanceLockRef.current = true;
          void advanceToAdSpot(inter, nextIdx);
          return;
        }

        resumeLockRef.current = true;
        void resumeInterruptedProgram();
        return;
      }

      // 3. If waiting overnight (currentBlockId === null) and emergency slate is holding, wait for fixedMatch above
      if (!prev.currentBlockId) {
        return;
      }

      const activeBlk = workingDay.blocks.find((b) => b.id === prev.currentBlockId);
      if (!activeBlk) return;

      const nextElapsed = Math.max(
        0,
        prev.anchorElapsedSec + Math.floor((nowMs - prev.anchorTimestampMs) / 1000)
      );

      // Check mid-program commercial break cue (never interrupt live feeds; 15s grace window avoids firing stale past breaks)
      const dueCue =
        activeBlk.sourceType !== 'live'
          ? activeBlk.adBreaks.find(
              (cue) =>
                nextElapsed >= cue.offsetSec &&
                nextElapsed - cue.offsetSec <= 15 &&
                !cue.triggered &&
                !triggeredCueIdsRef.current.has(cue.id)
            )
          : undefined;

      if (dueCue && activeBlk.allowAdInterrupt && !adTriggerLockRef.current) {
        triggeredCueIdsRef.current.add(dueCue.id);
        setPlayout((curr) => ({ ...curr, elapsedSec: nextElapsed }));
        void triggerAdBreak(
          dueCue.adPodId,
          dueCue.id,
          dueCue.maxSpots,
          dueCue.resolvedSpotIds
        );
        return;
      }

      // Preload upcoming Ad Break into vMix VideoList ~20s before cue hits
      if (
        activeBlk.sourceType !== 'live' &&
        activeBlk.allowAdInterrupt &&
        vmixStatusRef.current.connected &&
        vmixConfig.connectionMode !== 'simulator'
      ) {
        const soonCue = activeBlk.adBreaks.find(
          (cue) =>
            !cue.triggered &&
            !triggeredCueIdsRef.current.has(cue.id) &&
            cue.offsetSec - nextElapsed > 2 &&
            cue.offsetSec - nextElapsed <= 22
        );
        if (soonCue && adPreloadAttemptedCueIdRef.current !== soonCue.id) {
          adPreloadAttemptedCueIdRef.current = soonCue.id;
          const pod = adPods.find((p) => p.id === soonCue.adPodId);
          if (pod) {
            const mediaMap = new Map(mediaItems.map((m) => [m.id, m]));
            const paths: string[] = [];
            if (pod.introMediaId && mediaMap.get(pod.introMediaId)?.filePath) {
              paths.push(mediaMap.get(pod.introMediaId)!.filePath);
            }
            const spotIds =
              soonCue.resolvedSpotIds && soonCue.resolvedSpotIds.length > 0
                ? soonCue.resolvedSpotIds
                : pod.spotIds.slice(0, soonCue.maxSpots || pod.spotIds.length);
            spotIds.forEach((sId) => {
              const p = mediaMap.get(sId)?.filePath;
              if (p) paths.push(p);
            });
            if (pod.outroMediaId && mediaMap.get(pod.outroMediaId)?.filePath) {
              paths.push(mediaMap.get(pod.outroMediaId)!.filePath);
            }
            if (paths.length > 0) {
              void loadAdPodIntoVmixList(vmixConfig, vmixConfig.adInputNumber || 4, paths).then(
                (r) => {
                  if (r.ok) {
                    appendLog(
                      'PRELOAD_AD',
                      { Input: r.targetInput, Pod: pod.name },
                      true,
                      `Tanda precargada en VideoList (${paths.length} clips)`
                    );
                    setPlayout((curr) => ({ ...curr, preloadedAdBreakId: soonCue.id }));
                  }
                }
              );
            }
          }
        }
      }

      // Preload upcoming file block into vMix Preview ONCE (NEVER during Live broadcast!)
      const activeTrim =
        activeBlk.sourceType !== 'live'
          ? getBlockTrim(activeBlk)
          : { trimStartSec: 0, trimEndSec: 0 };
      const effectiveBlockEndSec = Math.max(
        activeTrim.trimStartSec + 1,
        activeBlk.durationSec - activeTrim.trimEndSec
      );
      const preloadLeadSec = Math.max(5, Math.min(60, vmixConfig.preloadLeadSec ?? 12));
      const remainingBlockSec = effectiveBlockEndSec - nextElapsed;
      const curIdx = workingDay.blocks.findIndex((b) => b.id === activeBlk.id);
      const following = workingDay.blocks[curIdx + 1];

      // Automatic Lower-Third Titles / Browser Banner — NEVER during Live or Ads
      if (activeBlk.sourceType !== 'live' && !prev.emergencyActive) {
        const v3Titles = loadV3Settings().titleTemplates;
        const isBrowserMode = v3Titles.mode === 'browser';
        const activeIsMusic = isMusicBlock(activeBlk, mediaItemsRef.current);
        const blockedByCategory =
          (activeBlk.category === 'ad' && v3Titles.hideOnAds) ||
          (activeBlk.category === 'bumper' &&
            v3Titles.hideOnBumpers &&
            !(v3Titles.showMusicFiller && activeIsMusic));

        if (nowPlayingShownForBlockIdRef.current !== activeBlk.id) {
          nowPlayingShownForBlockIdRef.current = activeBlk.id;
          nowPlayingLastElapsedRef.current = null;
        }

        if (!blockedByCategory) {
          const graphicsCfg = loadGraphicsSettings();
          const graphicsAuto = Boolean(graphicsCfg.autoSyncLowerThird);
          const bannerDur = isBrowserMode
            ? v3Titles.browserBanner.durationSec
            : v3Titles.nowPlaying.durationSec;
          const upNextEnabled = isBrowserMode
            ? v3Titles.browserBanner.enabled
            : v3Titles.upNext.enabled;
          const nowEnabled = isBrowserMode
            ? v3Titles.browserBanner.enabled
            : v3Titles.nowPlaying.enabled;
          const upNextDur = isBrowserMode
            ? v3Titles.browserBanner.durationSec
            : v3Titles.upNext.durationSec;

          const effectiveNowEnabled = nowEnabled || graphicsAuto;
          const effectiveUpNextEnabled = upNextEnabled || graphicsAuto;
          const effectiveBannerDur = nowEnabled ? bannerDur : graphicsCfg.autoDurationSec;
          const effectiveUpNextDur = upNextEnabled ? upNextDur : graphicsCfg.autoDurationSec;

          const upNextReservedSec = effectiveUpNextEnabled && following ? v3Titles.upNextLeadSec : 0;
          const hasRoomBeforeUpNext = remainingBlockSec > upNextReservedSec + effectiveBannerDur + 4;

          const lastShownAt = nowPlayingLastElapsedRef.current;
          const activeDelaySec =
            graphicsAuto && !nowEnabled ? graphicsCfg.autoDelaySec : v3Titles.nowPlayingDelaySec;
          const activeRepeatMin =
            graphicsAuto && !nowEnabled ? graphicsCfg.autoRepeatMin : v3Titles.nowPlayingRepeatMin;
          const repeatSec = Math.max(0, activeRepeatMin || 0) * 60;
          const shouldShowInitial = lastShownAt === null && nextElapsed >= activeDelaySec;
          const shouldShowRepeat =
            lastShownAt !== null && repeatSec > 0 && nextElapsed - lastShownAt >= repeatSec;

          const pushGraphicsLt = (
            mode: 'now' | 'music' | 'next',
            label: string,
            title: string,
            sub: string,
            durationSec: number
          ) => {
            if (!graphicsAuto) return;
            const latest = loadGraphicsSettings();
            if (!latest.autoSyncLowerThird) return;
            const pub = toPublicGraphicsState(latest);
            pub.lowerThird = { ...pub.lowerThird, visible: true, mode, label, title, sub };
            void pushGraphicsEngineState(vmixConfigRef.current, pub);
            if (graphicsHideTimerRef.current) clearTimeout(graphicsHideTimerRef.current);
            graphicsHideTimerRef.current = setTimeout(() => {
              graphicsHideTimerRef.current = null;
              const hideLatest = loadGraphicsSettings();
              const hidePub = toPublicGraphicsState(hideLatest);
              hidePub.lowerThird = {
                ...hidePub.lowerThird,
                visible: false,
                mode,
                label,
                title,
                sub,
              };
              void pushGraphicsEngineState(vmixConfigRef.current, hidePub);
            }, Math.max(3, durationSec) * 1000);
          };

          // 1. "Estás viendo" (or "Espacio Musical") at entry AND repeating every X minutes
          if (effectiveNowEnabled && hasRoomBeforeUpNext && (shouldShowInitial || shouldShowRepeat)) {
            nowPlayingLastElapsedRef.current = nextElapsed;
            const cleanedTitle = cleanDisplayTitle(activeBlk.title) || activeBlk.title;
            const useMusicLabel = v3Titles.showMusicFiller && activeIsMusic;
            const headline = useMusicLabel
              ? v3Titles.musicFillerLabel || 'Espacio Musical'
              : cleanedTitle;
            const subtitle = useMusicLabel
              ? cleanedTitle
              : cleanBroadcastSubtitle(activeBlk, mediaItemsRef.current);
            if (nowEnabled) {
              if (isBrowserMode) {
                void showBrowserBanner(
                  v3Titles.browserBanner,
                  useMusicLabel ? 'music' : 'now',
                  'ESTÁS VIENDO',
                  headline,
                  subtitle,
                  bannerDur
                );
              } else {
                void showTitleTemplate(
                  'nowPlaying',
                  v3Titles.nowPlaying,
                  headline,
                  subtitle,
                  bannerDur
                );
              }
            }
            pushGraphicsLt(
              useMusicLabel ? 'music' : 'now',
              'ESTÁS VIENDO',
              headline,
              subtitle,
              effectiveBannerDur
            );
          }

          // 2. "A continuación" once before the end of the program when there is a following block
          if (
            effectiveUpNextEnabled &&
            following &&
            upNextShownForBlockIdRef.current !== activeBlk.id &&
            remainingBlockSec <= v3Titles.upNextLeadSec &&
            remainingBlockSec > 2
          ) {
            upNextShownForBlockIdRef.current = activeBlk.id;
            const nextIsMusic = isMusicBlock(following, mediaItemsRef.current);
            const nextHeadline =
              v3Titles.showMusicFiller && nextIsMusic
                ? v3Titles.musicFillerLabel || 'Espacio Musical'
                : cleanDisplayTitle(following.title) || following.title;
            const safeDur = Math.max(2, Math.min(effectiveUpNextDur, remainingBlockSec - 1));
            if (upNextEnabled) {
              if (isBrowserMode) {
                void showBrowserBanner(
                  v3Titles.browserBanner,
                  'next',
                  'A CONTINUACIÓN',
                  nextHeadline,
                  following.startTime.slice(0, 5),
                  safeDur
                );
              } else {
                void showTitleTemplate(
                  'upNext',
                  v3Titles.upNext,
                  nextHeadline,
                  following.startTime.slice(0, 5),
                  safeDur
                );
              }
            }
            pushGraphicsLt(
              'next',
              'A CONTINUACIÓN',
              nextHeadline,
              following.startTime.slice(0, 5),
              safeDur
            );
          }
        }
      }

      if (
        activeBlk.sourceType !== 'live' &&
        vmixConfig.enablePreloadPreview !== false &&
        vmixStatusRef.current.connected &&
        prev.autoFollow &&
        remainingBlockSec <= preloadLeadSec &&
        remainingBlockSec > 1 &&
        !preloadLockRef.current
      ) {
        if (
          following &&
          following.sourceType !== 'live' &&
          preloadedBlockRef.current?.blockId !== following.id &&
          preloadAttemptedBlockIdRef.current !== following.id
        ) {
          preloadAttemptedBlockIdRef.current = following.id;
          preloadLockRef.current = true;
          void preloadVmixInputToPreview(
            vmixConfig,
            following.vmixInputName || '1',
            following.filePath,
            vmixInputsRef.current,
            appendLog
          )
            .then((res) => {
              if (res.ok) {
                preloadedBlockRef.current = {
                  blockId: following.id,
                  key: res.targetInput,
                  isManaged: res.isManagedInput,
                };
                setPlayout((curr) => ({ ...curr, preloadedBlockId: following.id }));
              }
            })
            .finally(() => {
              preloadLockRef.current = false;
            });
        }
      }

      // Check end of current block (respect In/Out trim, Live manual return mode, and Live Hold)
      const shouldEndBlock =
        nextElapsed >= effectiveBlockEndSec &&
        !(
          activeBlk.sourceType === 'live' &&
          (activeBlk.liveReturnMode === 'manual' || prev.liveHoldActive)
        );

      if (shouldEndBlock) {
        if (activeBlk.sourceType === 'series_episode' && activeBlk.seriesId) {
          const ser = seriesList.find((s) => s.id === activeBlk.seriesId);
          if (ser && ser.episodes.length > 0) {
            const nextEp =
              ((activeBlk.episodeIndex ?? ser.nextEpisodeIndex) + 1) %
              ser.episodes.length;
            onAdvanceSeriesEpisode(ser.id, nextEp);
          }
        }

        if (prev.autoFollow) {
          const curIdx = workingDay.blocks.findIndex((b) => b.id === activeBlk.id);
          const following = workingDay.blocks[curIdx + 1];
          if (following) {
            setPlayout((curr) => ({
              ...curr,
              currentBlockId: following.id,
              elapsedSec: 0,
              anchorElapsedSec: 0,
              anchorTimestampMs: nowMs,
            }));
            void takeBlockOnAir(following, 0, 'AUTO');
            return;
          }

          if (vmixConfig.autoFallbackToEmergency !== false && !prev.emergencyActive) {
            setPlayout((curr) => ({
              ...curr,
              emergencyActive: true,
              elapsedSec: activeBlk.durationSec,
            }));
            void triggerEmergencySlateRef.current?.('Fin de escaleta sin siguiente bloque');
            return;
          }
        }

        setPlayout((curr) => ({
          ...curr,
          isRunning: false,
          elapsedSec: activeBlk.durationSec,
        }));
        return;
      }

      setPlayout((curr) => {
        if (curr.currentBlockId === activeBlk.id && curr.elapsedSec === nextElapsed) {
          return curr;
        }
        return {
          ...curr,
          currentBlockId: activeBlk.id,
          elapsedSec: nextElapsed,
        };
      });
    }, 1000);

    return () => clearInterval(timer);
  }, [
    activeDay,
    advanceToAdSpot,
    onAdvanceSeriesEpisode,
    onDailyRefreshCheck,
    resumeInterruptedProgram,
    scheduleDays,
    seriesList,
    showBrowserBanner,
    showTitleTemplate,
    takeBlockOnAir,
    triggerAdBreak,
    vmixConfig,
    appendLog,
  ]);

  return {
    now,
    playout,
    activeDay,
    currentBlock,
    nextBlock,
    virtualNow,
    bgClockPrefs,
    updateBackgroundClockPrefs,
    syncToWallClockNow,
    vmixStatus,
    commandLogs,
    asRunLogs,
    autoStartWaiting,
    cancelAutoStartWaiting,
    clearAsRunLogs,
    appendLog,
    testVmixConnection,
    toggleOverlay,
    takeBlockOnAir,
    triggerAdBreak,
    triggerEmergencySlate,
    resumeInterruptedProgram,
    startBroadcast,
    stopBroadcast,
    togglePlayPause,
    setActiveDateKey,
    stopAndClearPlayoutIfDateInRange,
    toggleAutoFollow,
    toggleLiveHold,
    confirmPendingFixedBlock,
    dismissPendingFixedBlock,
    scrubCurrentPosition,
  };
}
