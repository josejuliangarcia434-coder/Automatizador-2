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
import { generateId, getDateKey, pad2, secondsToTimecode, timecodeToSeconds } from '../utils/timecode';
import {
  ensureVmixInputLoaded,
  fetchVmixStatus,
  loadAdPodIntoVmixList,
  preloadVmixInputToPreview,
  removeVmixInput,
  sendVmixCommand,
  setVmixOverlayState,
  transitionAndEnsureOnAir,
  triggerEmergencyInput,
  VmixStatusResponse,
} from '../utils/vmixApi';

const PLAYOUT_STORAGE_KEY = 'canalflow_playout_live_v2';
const ASRUN_STORAGE_KEY = 'canalflow_asrun_logs_v1';

interface UsePlayoutEngineProps {
  scheduleDays: ScheduleDay[];
  mediaItems: MediaItem[];
  adPods: AdPod[];
  seriesList: Series[];
  vmixConfig: VmixConfig;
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
  onAdvanceSeriesEpisode,
  onDailyRefreshCheck,
}: UsePlayoutEngineProps) {
  const todayKey = getDateKey(new Date());

  const [now, setNow] = useState<Date>(() => new Date());
  const [vmixStatus, setVmixStatus] = useState<VmixStatusResponse>({
    connected: vmixConfig.connectionMode === 'simulator',
    version: vmixConfig.connectionMode === 'simulator' ? 'vMix 27 (Simulador)' : undefined,
    inputs: [],
  });
  const [commandLogs, setCommandLogs] = useState<VmixCommandLog[]>([]);
  const [asRunLogs, setAsRunLogs] = useState<AsRunLogEntry[]>(loadAsRunLogs);
  const [playout, setPlayout] = useState<PlayoutState>(() => loadInitialPlayout(todayKey));

  const triggeredFixedIdsRef = useRef<Set<string>>(new Set());
  const triggeredCueIdsRef = useRef<Set<string>>(new Set());
  const activeManagedKeyRef = useRef<string | null>(null);
  const activeAdManagedKeyRef = useRef<string | null>(null);
  const pendingCleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const adTriggerLockRef = useRef(false);
  const spotRotationCursorRef = useRef<Record<string, number>>({});
  const adAdvanceLockRef = useRef(false);
  const resumeLockRef = useRef(false);
  const preloadLockRef = useRef(false);
  const preloadedBlockRef = useRef<{ blockId: string; key: string; isManaged: boolean } | null>(null);
  const eofTriggeredBlockRef = useRef<string | null>(null);
  const autoBootFiredRef = useRef(false);
  const manualPauseRef = useRef(false);
  const [autoStartWaiting, setAutoStartWaiting] = useState(false);
  const vmixInputsRef = useRef(vmixStatus.inputs);
  vmixInputsRef.current = vmixStatus.inputs;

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

  const currentBlock: ScheduleBlock | null = useMemo(() => {
    if (!activeDay) return null;
    if (playout.currentBlockId) {
      const found = activeDay.blocks.find((b) => b.id === playout.currentBlockId);
      if (found) return found;
    }
    return activeDay.blocks[0] || null;
  }, [activeDay, playout.currentBlockId]);

  const nextBlock: ScheduleBlock | null = useMemo(() => {
    if (!activeDay || !currentBlock) return null;
    const idx = activeDay.blocks.findIndex((b) => b.id === currentBlock.id);
    if (idx >= 0 && idx + 1 < activeDay.blocks.length) {
      return activeDay.blocks[idx + 1];
    }
    return null;
  }, [activeDay, currentBlock]);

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
      const dateKey = getDateKey(d);
      const timestamp = `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
      setAsRunLogs((prev) =>
        [
          {
            id: generateId('ar'),
            dateKey,
            timestamp,
            ...entry,
          },
          ...prev,
        ].slice(0, 1000)
      );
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

  // Continuous Bidirectional XML Polling when connected to real vMix
  useEffect(() => {
    if (vmixConfig.connectionMode === 'simulator') {
      setVmixStatus((prev) => ({
        ...prev,
        connected: true,
        version: 'vMix 27 (Simulador)',
      }));
      return;
    }

    const intervalMs = Math.max(500, Math.min(10000, vmixConfig.pollIntervalMs || 1000));
    const timer = setInterval(() => {
      void (async () => {
        const status = await fetchVmixStatus(vmixConfig);
        setVmixStatus(status);
        if (
          status.connected &&
          status.activeInput &&
          playout.isRunning &&
          !playout.interruptedProgram &&
          !playout.emergencyActive
        ) {
          const activeInp = status.inputs.find((i) => i.number === status.activeInput);
          if (activeInp && activeInp.positionMs > 0) {
            // Real vMix End-of-File trigger: switch cleanly on the actual last frame
            if (
              vmixConfig.useVmixEndOfFileTrigger !== false &&
              playout.autoFollow &&
              activeInp.durationMs > 2000 &&
              activeInp.positionMs > 1000 &&
              activeInp.durationMs - activeInp.positionMs <= 650 &&
              currentBlock &&
              eofTriggeredBlockRef.current !== currentBlock.id
            ) {
              eofTriggeredBlockRef.current = currentBlock.id;
              if (nextBlock) {
                appendLog(
                  'EOF_SYNC',
                  { Input: `#${activeInp.number}`, restanteMs: Math.max(0, activeInp.durationMs - activeInp.positionMs) },
                  true,
                  `Fin real en vMix -> cambiando a ${nextBlock.title}`
                );
                void takeBlockOnAirRef.current?.(nextBlock, 0, 'AUTO');
                return;
              } else if (vmixConfig.autoFallbackToEmergency !== false) {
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
      })();
    }, intervalMs);

    return () => clearInterval(timer);
  }, [
    appendLog,
    currentBlock,
    nextBlock,
    playout.autoFollow,
    playout.emergencyActive,
    playout.interruptedProgram,
    playout.isRunning,
    vmixConfig,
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

  const triggerEmergencySlate = useCallback(
    async (reason = 'Activación manual de cortinilla de emergencia') => {
      const res = await triggerEmergencyInput(vmixConfig, vmixInputsRef.current, appendLog);
      appendLog('EMERGENCY_SLATE', { Input: res.targetInput }, res.ok, res.detail);

      setPlayout((prev) => ({
        ...prev,
        isRunning: true,
        emergencyActive: true,
        interruptedProgram: null,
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
      eofTriggeredBlockRef.current = null;
      const previousManagedKey = activeManagedKeyRef.current;

      let loadRes: {
        ok: boolean;
        targetInput: string;
        inputNumber?: number;
        isManagedInput: boolean;
        detail: string;
      };

      const preloaded = preloadedBlockRef.current;
      if (preloaded && preloaded.blockId === block.id) {
        loadRes = {
          ok: true,
          targetInput: preloaded.key,
          isManagedInput: preloaded.isManaged,
          detail: `Reutilizando input pre-cargado en Preview (${preloaded.key})`,
        };
        preloadedBlockRef.current = null;
      } else {
        loadRes = await ensureVmixInputLoaded(
          vmixConfig,
          block.vmixInputName || '1',
          block.filePath,
          vmixInputsRef.current
        );
      }

      const inputTarget = loadRes.targetInput;

      if (vmixConfig.autoLoadInputs) {
        appendLog('AddInput / Resolve', { Input: inputTarget }, loadRes.ok, loadRes.detail);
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

      if (loadRes.isManagedInput) {
        activeManagedKeyRef.current = inputTarget;
      } else {
        activeManagedKeyRef.current = null;
      }

      await transitionAndEnsureOnAir(vmixConfig, inputTarget, {
        startAtSec,
        restartIfZero: startAtSec <= 0,
        onCommand: appendLog,
      });

      // Auto-remove the previous dynamically loaded video input once transition completes
      if (
        vmixConfig.autoRemovePreviousInput &&
        previousManagedKey &&
        previousManagedKey !== inputTarget
      ) {
        if (pendingCleanupTimerRef.current) {
          clearTimeout(pendingCleanupTimerRef.current);
        }
        const removeDelayMs = Math.max(450, (vmixConfig.transitionMs || 500) + 350);
        pendingCleanupTimerRef.current = setTimeout(() => {
          void (async () => {
            const rmRes = await removeVmixInput(vmixConfig, previousManagedKey);
            appendLog('RemoveInput', { Input: previousManagedKey }, rmRes.ok, rmRes.detail);
          })();
        }, removeDelayMs);
      }

      if (vmixConfig.enableOverlays) {
        await setVmixOverlayState(vmixConfig, true);
      }

      if (overrideDateKey) {
        triggeredFixedIdsRef.current.clear();
        triggeredCueIdsRef.current.clear();
      }

      const nowMs = Date.now();
      setPlayout((prev) => ({
        ...prev,
        isRunning: true,
        autoFollow: ensureAutoFollow ? true : prev.autoFollow,
        dateKey: overrideDateKey || prev.dateKey,
        currentBlockId: block.id,
        elapsedSec: startAtSec,
        anchorElapsedSec: startAtSec,
        anchorTimestampMs: nowMs,
        overlayActive: vmixConfig.enableOverlays ? true : prev.overlayActive,
        interruptedProgram: null,
        emergencyActive: false,
        preloadedBlockId: null,
        lastError: null,
      }));

      appendAsRun({
        eventType: reason === 'FIXED' ? 'FIXED_START' : 'PROGRAM_START',
        title: block.title,
        subtitle: block.subtitle,
        category: block.category,
        durationSec: block.durationSec,
        filePath: block.filePath,
        vmixInput: loadRes.inputNumber ? `#${loadRes.inputNumber}` : inputTarget,
        notes:
          reason === 'FIXED'
            ? `Disparo automático en horario fijo (${block.startTime})`
            : reason === 'AUTO'
            ? 'Continuación automática de escaleta'
            : 'Envío manual Al Aire',
      });
    },
    [appendAsRun, appendLog, triggerEmergencySlate, vmixConfig]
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

    const todayDateKey = getDateKey(new Date());
    const todaySchedule = scheduleDays.find((d) => d.dateKey === todayDateKey);
    if (!todaySchedule || todaySchedule.blocks.length === 0) {
      setAutoStartWaiting(false);
      return;
    }

    if (!vmixStatus.connected) {
      setAutoStartWaiting(true);
      return;
    }

    // vMix is ready -> pick exact block running right now (or next upcoming block today)
    autoBootFiredRef.current = true;
    setAutoStartWaiting(false);

    const wallNow = new Date();
    const nowSec =
      wallNow.getHours() * 3600 + wallNow.getMinutes() * 60 + wallNow.getSeconds();

    let targetBlock = todaySchedule.blocks.find((b) => {
      const startSec = timecodeToSeconds(b.startTime);
      return nowSec >= startSec && nowSec < startSec + b.durationSec;
    });
    let offsetSec = 0;

    if (targetBlock) {
      offsetSec = Math.max(0, nowSec - timecodeToSeconds(targetBlock.startTime));
    } else {
      targetBlock =
        todaySchedule.blocks.find((b) => timecodeToSeconds(b.startTime) >= nowSec) ||
        todaySchedule.blocks[0];
      offsetSec = 0;
    }

    if (targetBlock) {
      appendLog(
        'AUTO_BOOT',
        { block: targetBlock.title, offsetSec },
        true,
        `vMix detectado listo -> iniciando emisión automática (${todayDateKey})`
      );
      void takeBlockOnAir(targetBlock, offsetSec, 'AUTO', todayDateKey, true);
    }
  }, [
    appendLog,
    playout.isRunning,
    scheduleDays,
    takeBlockOnAir,
    vmixConfig.autoStartBroadcastOnBoot,
    vmixStatus.connected,
  ]);

  // Trigger Commercial Break Mid-Program: uses existing VideoList if present, otherwise AddInput per spot
  const triggerAdBreak = useCallback(
    async (podId: string, cueId?: string, maxSpotsOverride?: number) => {
      if (!currentBlock) return;
      if (playout.interruptedProgram || adTriggerLockRef.current || resumeLockRef.current) return;

      const pod = adPods.find((p) => p.id === podId) || adPods[0];
      if (!pod) return;

      const mediaMap = new Map(mediaItems.map((m) => [m.id, m]));
      const adQueue: InterruptedProgramState['adQueue'] = [];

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

      const validSpotIds = pod.spotIds.filter((sId) => mediaMap.has(sId));
      const limit =
        maxSpotsOverride && maxSpotsOverride > 0
          ? Math.min(maxSpotsOverride, validSpotIds.length)
          : validSpotIds.length;
      const startCursor = spotRotationCursorRef.current[pod.id] || 0;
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

      if (adQueue.length === 0) {
        setPlayout((prev) => ({
          ...prev,
          lastError: `La tanda "${pod.name}" no tiene spots asignados.`,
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
          await transitionAndEnsureOnAir(vmixConfig, adTargetInput, {
            restartIfZero: false,
            onCommand: appendLog,
          });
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
            return;
          }

          adPlaybackMode = 'dynamic';
          adTargetInput = firstSpotLoad.targetInput;
          activeAdManagedKeyRef.current = firstSpotLoad.isManagedInput ? adTargetInput : null;

          await transitionAndEnsureOnAir(vmixConfig, adTargetInput, {
            restartIfZero: true,
            onCommand: appendLog,
          });
        }

        if (vmixConfig.enableOverlays) {
          await setVmixOverlayState(vmixConfig, false);
        }

        // Pause the main program AFTER transitioning to the ad so vMix never freezes/blacks on screen
        await dispatchVmix('Pause', { Input: programInput });

        const nowMs = Date.now();
        setPlayout((prev) => ({
          ...prev,
          isRunning: true,
          overlayActive: vmixConfig.enableOverlays ? false : prev.overlayActive,
          lastError: null,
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
          notes: 'Emitido en corte publicitario',
        });
      } finally {
        adTriggerLockRef.current = false;
      }
    },
    [
      adPods,
      appendAsRun,
      appendLog,
      currentBlock,
      dispatchVmix,
      mediaItems,
      playout.elapsedSec,
      playout.interruptedProgram,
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
            await transitionAndEnsureOnAir(vmixConfig, nextTarget, {
              restartIfZero: true,
              onCommand: appendLog,
            });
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
          await dispatchVmix('SelectIndex', {
            Input: nextTarget,
            Value: nextIdx + 1,
          });
          await dispatchVmix('Play', { Input: nextTarget });
        }

        const nowMs = Date.now();
        setPlayout((prev) =>
          prev.interruptedProgram
            ? {
                ...prev,
                interruptedProgram: {
                  ...prev.interruptedProgram,
                  activeAdInputKey: nextTarget,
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
          durationSec: nextAd.durationSec,
          filePath: nextAd.filePath,
          vmixInput: nextTarget,
          notes: 'Emitido en corte publicitario',
        });
      } finally {
        adAdvanceLockRef.current = false;
      }
    },
    [appendAsRun, appendLog, dispatchVmix, vmixConfig]
  );

  // Resume interrupted program right where it left off (minus preroll overlap)
  const resumeInterruptedProgram = useCallback(async () => {
    const interrupted = playout.interruptedProgram;
    if (!interrupted) {
      resumeLockRef.current = false;
      return;
    }

    resumeLockRef.current = true;
    try {
      const resumeSec = Math.max(
        0,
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

      if (vmixConfig.enableOverlays) {
        await setVmixOverlayState(vmixConfig, true);
      }

      const nowMs = Date.now();
      setPlayout((prev) => ({
        ...prev,
        currentBlockId: interrupted.blockId,
        elapsedSec: resumeSec,
        anchorElapsedSec: resumeSec,
        anchorTimestampMs: nowMs,
        overlayActive: vmixConfig.enableOverlays ? true : prev.overlayActive,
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

  const togglePlayPause = useCallback(async () => {
    if (!currentBlock && activeDay?.blocks[0]) {
      await takeBlockOnAir(activeDay.blocks[0], 0, 'MANUAL');
      return;
    }

    const nextRunning = !playout.isRunning;
    manualPauseRef.current = !nextRunning;
    const targetInput = playout.interruptedProgram
      ? String(vmixConfig.adInputNumber || 4)
      : activeManagedKeyRef.current || currentBlock?.vmixInputName || '1';

    await dispatchVmix(nextRunning ? 'Play' : 'Pause', { Input: targetInput });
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
    activeDay,
    currentBlock,
    dispatchVmix,
    playout.interruptedProgram,
    playout.isRunning,
    takeBlockOnAir,
    vmixConfig.adInputNumber,
  ]);

  const setActiveDateKey = useCallback((dateKey: string) => {
    triggeredFixedIdsRef.current.clear();
    triggeredCueIdsRef.current.clear();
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

  const scrubCurrentPosition = useCallback(
    async (sec: number) => {
      if (!currentBlock || playout.interruptedProgram) return;
      const clamped = Math.max(0, Math.min(currentBlock.durationSec - 1, sec));
      await dispatchVmix('SetPosition', {
        Input: activeManagedKeyRef.current || currentBlock.vmixInputName || '1',
        Value: Math.floor(clamped * 1000),
      });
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

      setPlayout((prev) => {
        if (!prev.isRunning) return prev;

        // 0. 24/7 Midnight Day Rollover
        const currentWallDateKey = getDateKey(currentWall);
        let workingDay = activeDay;
        if (currentWallDateKey !== prev.dateKey) {
          const tomorrow = scheduleDays.find((d) => d.dateKey === currentWallDateKey);
          if (tomorrow) {
            workingDay = tomorrow;
            triggeredFixedIdsRef.current.clear();
            triggeredCueIdsRef.current.clear();
            if (tomorrow.blocks[0]) {
              setTimeout(() => {
                void takeBlockOnAir(tomorrow.blocks[0], 0, 'AUTO');
              }, 0);
            }
            return {
              ...prev,
              dateKey: currentWallDateKey,
              currentBlockId: tomorrow.blocks[0]?.id || null,
              elapsedSec: 0,
              anchorElapsedSec: 0,
              anchorTimestampMs: nowMs,
              interruptedProgram: null,
            };
          }
        }

        if (!workingDay) return prev;

        const wallSecOfDay =
          currentWall.getHours() * 3600 +
          currentWall.getMinutes() * 60 +
          currentWall.getSeconds();

        // 1. Check Horarios Fijos (Hard-Start with 5-second grace window against background tab throttling)
        const fixedMatch = workingDay.blocks.find((b) => {
          if (!b.isFixedTime) return false;
          if (triggeredFixedIdsRef.current.has(b.id) || b.id === prev.currentBlockId) {
            return false;
          }
          const targetSec = timecodeToSeconds(b.startTime);
          return wallSecOfDay >= targetSec && wallSecOfDay - targetSec <= 5;
        });

        if (fixedMatch) {
          triggeredFixedIdsRef.current.add(fixedMatch.id);
          setTimeout(() => {
            void takeBlockOnAir(fixedMatch, 0, 'FIXED');
          }, 0);
          return {
            ...prev,
            currentBlockId: fixedMatch.id,
            elapsedSec: 0,
            anchorElapsedSec: 0,
            anchorTimestampMs: nowMs,
            interruptedProgram: null,
          };
        }

        // 2. If inside a Commercial Break (Ad Pod), advance using Date.now() anchor & auto-resume!
        if (prev.interruptedProgram) {
          const inter = prev.interruptedProgram;
          const activeAd = inter.adQueue[inter.currentAdIndex];
          if (!activeAd) {
            return { ...prev, interruptedProgram: null };
          }

          if (adAdvanceLockRef.current || resumeLockRef.current) {
            return prev;
          }

          const nextAdElapsed = Math.max(
            0,
            inter.adAnchorElapsedSec + Math.floor((nowMs - inter.adAnchorTimestampMs) / 1000)
          );

          if (nextAdElapsed < activeAd.durationSec) {
            return {
              ...prev,
              interruptedProgram: {
                ...inter,
                currentAdElapsedSec: nextAdElapsed,
              },
            };
          }

          // Move to next spot in Ad Pod
          const nextIdx = inter.currentAdIndex + 1;
          if (nextIdx < inter.adQueue.length) {
            adAdvanceLockRef.current = true;
            setTimeout(() => {
              void advanceToAdSpot(inter, nextIdx);
            }, 0);
            return prev;
          }

          // Ad Pod Finished -> Auto-Resume interrupted program once!
          resumeLockRef.current = true;
          setTimeout(() => {
            void resumeInterruptedProgram();
          }, 0);
          return prev;
        }

        // 3. Normal drift-free program playback tick
        const activeBlk =
          workingDay.blocks.find((b) => b.id === prev.currentBlockId) || workingDay.blocks[0];
        if (!activeBlk) return prev;

        const nextElapsed = Math.max(
          0,
          prev.anchorElapsedSec + Math.floor((nowMs - prev.anchorTimestampMs) / 1000)
        );

        // Check mid-program commercial break cue
        const dueCue = activeBlk.adBreaks.find(
          (cue) =>
            nextElapsed >= cue.offsetSec &&
            !cue.triggered &&
            !triggeredCueIdsRef.current.has(cue.id)
        );

        if (dueCue && activeBlk.allowAdInterrupt && !adTriggerLockRef.current) {
          triggeredCueIdsRef.current.add(dueCue.id);
          setTimeout(() => {
            void triggerAdBreak(dueCue.adPodId, dueCue.id, dueCue.maxSpots);
          }, 0);
          return {
            ...prev,
            elapsedSec: nextElapsed,
          };
        }

        // Preload upcoming block into vMix Preview X seconds before end for 0 ms seamless cut
        const preloadLeadSec = Math.max(5, Math.min(60, vmixConfig.preloadLeadSec ?? 12));
        const remainingBlockSec = activeBlk.durationSec - nextElapsed;
        if (
          vmixConfig.enablePreloadPreview !== false &&
          prev.autoFollow &&
          remainingBlockSec <= preloadLeadSec &&
          remainingBlockSec > 1 &&
          !preloadLockRef.current
        ) {
          const curIdx = workingDay.blocks.findIndex((b) => b.id === activeBlk.id);
          const following = workingDay.blocks[curIdx + 1];
          if (following && preloadedBlockRef.current?.blockId !== following.id) {
            preloadLockRef.current = true;
            setTimeout(() => {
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
            }, 0);
          }
        }

        // Check end of current block
        if (nextElapsed >= activeBlk.durationSec) {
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
              setTimeout(() => {
                void takeBlockOnAir(following, 0, 'AUTO');
              }, 0);
              return {
                ...prev,
                currentBlockId: following.id,
                elapsedSec: 0,
                anchorElapsedSec: 0,
                anchorTimestampMs: nowMs,
              };
            }

            if (vmixConfig.autoFallbackToEmergency !== false && !prev.emergencyActive) {
              setTimeout(() => {
                void triggerEmergencySlateRef.current?.('Fin de escaleta sin siguiente bloque');
              }, 0);
              return {
                ...prev,
                emergencyActive: true,
                elapsedSec: activeBlk.durationSec,
              };
            }
          }

          return {
            ...prev,
            isRunning: false,
            elapsedSec: activeBlk.durationSec,
          };
        }

        return {
          ...prev,
          currentBlockId: activeBlk.id,
          elapsedSec: nextElapsed,
        };
      });
    }, 500);

    return () => clearInterval(timer);
  }, [
    activeDay,
    advanceToAdSpot,
    onAdvanceSeriesEpisode,
    onDailyRefreshCheck,
    resumeInterruptedProgram,
    scheduleDays,
    seriesList,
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
    togglePlayPause,
    setActiveDateKey,
    stopAndClearPlayoutIfDateInRange,
    toggleAutoFollow,
    scrubCurrentPosition,
  };
}
