import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  AdPod,
  RemoteCommand,
  RemoteCommandAction,
  RemoteLiveStatus,
  ScheduleDay,
} from '../types/broadcast';
import { generateId, getDateKey } from '../utils/timecode';

const REMOTE_HOST_PREF_KEY = 'canalflow_remote_host_enabled_v1';
const STATUS_DOC_ID = 'live';
const COMMAND_MAX_AGE_MS = 60_000;
const HEARTBEAT_INTERVAL_MS = 60_000;

export function loadRemoteHostEnabled(): boolean {
  try {
    const raw = localStorage.getItem(REMOTE_HOST_PREF_KEY);
    if (raw === 'false') return false;
  } catch {
    // Ignore
  }
  return true;
}

export function saveRemoteHostEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(REMOTE_HOST_PREF_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore
  }
}

function clampStr(value: string | null | undefined, maxLen: number): string {
  return String(value ?? '').slice(0, maxLen);
}

function clampInt(value: number | null | undefined, min = 0, max = 172800): number {
  const n = Math.floor(Number(value) || 0);
  return Math.max(min, Math.min(max, n));
}

export interface RemoteHostLogEntry {
  id: string;
  time: string;
  label: string;
  action: RemoteCommandAction;
  status: 'executed' | 'failed' | 'expired';
  message: string;
}

interface UseRemoteHostOptions {
  uid: string | null;
  isCloudActive: boolean;
  enabled: boolean;
  snapshot: Omit<RemoteLiveStatus, 'ownerId' | 'lastAckCommandId' | 'lastAckMessage' | 'updatedAtMs'>;
  onExecuteCommand: (cmd: RemoteCommand) => Promise<{ ok: boolean; message: string }>;
}

/**
 * Runs on the Playout PC:
 * - Publishes compact live status ONLY on meaningful state changes (+ 60s heartbeat)
 * - Listens to pending commands under /users/{uid}/remoteCommands (bounded, owner-scoped)
 * - Executes each fresh command (<60s old) exactly once and updates its status atomically
 */
export function useRemoteControlHost({
  uid,
  isCloudActive,
  enabled,
  snapshot,
  onExecuteCommand,
}: UseRemoteHostOptions) {
  const [recentLogs, setRecentLogs] = useState<RemoteHostLogEntry[]>([]);
  const [lastPublishedAt, setLastPublishedAt] = useState<number | null>(null);
  const [hostError, setHostError] = useState<string | null>(null);

  const hasCreatedStatusRef = useRef(false);
  const lastSignatureRef = useRef('');
  const lastAckRef = useRef<{ id: string; message: string }>({ id: '', message: '' });
  const processingIdsRef = useRef<Set<string>>(new Set());
  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const onExecuteRef = useRef(onExecuteCommand);
  onExecuteRef.current = onExecuteCommand;

  const pushStatus = useCallback(
    async (force = false) => {
      if (!uid || !isCloudActive) return;
      const s = snapshotRef.current;
      const ack = lastAckRef.current;

      const sig = JSON.stringify([
        enabled,
        s.stationName,
        s.vmixConnected,
        s.isRunning,
        s.autoFollow,
        s.overlayActive,
        s.emergencyActive,
        s.isAdBreak,
        s.dateKey,
        s.currentBlockId,
        s.currentTitle,
        s.currentDurationSec,
        s.nextBlockId,
        s.nextTitle,
        s.adSpotLabel,
        s.lastError,
        ack.id,
        ack.message,
        s.bgClockEnabled,
        s.virtualNowTitle,
      ]);

      if (!force && sig === lastSignatureRef.current) {
        return;
      }
      lastSignatureRef.current = sig;

      const docPath = `users/${uid}/remoteStatus/${STATUS_DOC_ID}`;
      const statusRef = doc(db, 'users', uid, 'remoteStatus', STATUS_DOC_ID);
      const nowMs = Date.now();
      const basePayload = {
        stationName: clampStr(s.stationName || 'Canal TV', 80) || 'Canal TV',
        hostActive: Boolean(enabled),
        vmixConnected: Boolean(s.vmixConnected),
        isRunning: Boolean(s.isRunning),
        autoFollow: Boolean(s.autoFollow),
        overlayActive: Boolean(s.overlayActive),
        emergencyActive: Boolean(s.emergencyActive),
        isAdBreak: Boolean(s.isAdBreak),
        dateKey: /^\d{4}-\d{2}-\d{2}$/.test(s.dateKey) ? s.dateKey : getDateKey(new Date()),
        currentBlockId: clampStr(s.currentBlockId, 128),
        currentTitle: clampStr(s.currentTitle, 120),
        currentSubtitle: clampStr(s.currentSubtitle, 160),
        currentDurationSec: clampInt(s.currentDurationSec),
        currentElapsedSec: clampInt(s.currentElapsedSec),
        elapsedAnchorMs: clampInt(s.elapsedAnchorMs || nowMs, 0, 9999999999999),
        nextBlockId: clampStr(s.nextBlockId, 128),
        nextTitle: clampStr(s.nextTitle, 120),
        nextStartTime: clampStr(s.nextStartTime, 8),
        adPodName: clampStr(s.adPodName, 100),
        adSpotLabel: clampStr(s.adSpotLabel, 120),
        lastError: clampStr(s.lastError, 240),
        lastAckCommandId: clampStr(ack.id, 128),
        lastAckMessage: clampStr(ack.message, 200),
        bgClockEnabled: Boolean(s.bgClockEnabled),
        virtualNowTitle: clampStr(s.virtualNowTitle, 120),
        virtualNowElapsedSec: clampInt(s.virtualNowElapsedSec),
      };

      try {
        if (!hasCreatedStatusRef.current) {
          const existingSnap = await getDoc(statusRef);
          if (existingSnap.exists()) {
            hasCreatedStatusRef.current = true;
            await updateDoc(statusRef, {
              ...basePayload,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(statusRef, {
              ownerId: uid,
              ...basePayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            hasCreatedStatusRef.current = true;
          }
        } else {
          await updateDoc(statusRef, {
            ...basePayload,
            updatedAt: serverTimestamp(),
          });
        }
        setLastPublishedAt(nowMs);
        setHostError(null);
      } catch (err) {
        // If doc didn't exist yet or first write hit race, fall back once to setDoc
        if (hasCreatedStatusRef.current) {
          try {
            await setDoc(statusRef, {
              ownerId: uid,
              ...basePayload,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            setLastPublishedAt(nowMs);
            setHostError(null);
            return;
          } catch (retryErr) {
            setHostError(retryErr instanceof Error ? retryErr.message : 'Error sincronizando estado remoto');
            handleFirestoreError(retryErr, OperationType.WRITE, docPath);
          }
        } else {
          setHostError(err instanceof Error ? err.message : 'Error sincronizando estado remoto');
          handleFirestoreError(err, OperationType.WRITE, docPath);
        }
      }
    },
    [enabled, isCloudActive, uid]
  );

  // Reset status doc flag when user changes
  useEffect(() => {
    hasCreatedStatusRef.current = false;
    lastSignatureRef.current = '';
    processingIdsRef.current.clear();
  }, [uid]);

  // Publish on meaningful state changes (never on every 1s elapsedSec tick!)
  const changeKey = [
    enabled,
    snapshot.stationName,
    snapshot.vmixConnected,
    snapshot.isRunning,
    snapshot.autoFollow,
    snapshot.overlayActive,
    snapshot.emergencyActive,
    snapshot.isAdBreak,
    snapshot.dateKey,
    snapshot.currentBlockId,
    snapshot.currentTitle,
    snapshot.nextBlockId,
    snapshot.adSpotLabel,
    snapshot.lastError,
    snapshot.bgClockEnabled,
    snapshot.virtualNowTitle,
  ].join('|');

  useEffect(() => {
    if (!uid || !isCloudActive) return;
    const t = window.setTimeout(() => {
      void pushStatus(false).catch(() => {});
    }, 350);
    return () => window.clearTimeout(t);
  }, [changeKey, isCloudActive, pushStatus, uid]);

  // Gentle 60s heartbeat while remote host listener is active
  useEffect(() => {
    if (!uid || !isCloudActive || !enabled) return;
    const timer = window.setInterval(() => {
      void pushStatus(true).catch(() => {});
    }, HEARTBEAT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [enabled, isCloudActive, pushStatus, uid]);

  // Subscribe to pending remote commands (bounded & owner-scoped)
  useEffect(() => {
    if (!uid || !isCloudActive || !enabled) return;
    const colPath = `users/${uid}/remoteCommands`;
    const q = query(
      collection(db, 'users', uid, 'remoteCommands'),
      where('ownerId', '==', uid),
      where('status', '==', 'pending'),
      limit(10)
    );

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const cmdId = change.doc.id;
          if (processingIdsRef.current.has(cmdId)) return;
          processingIdsRef.current.add(cmdId);

          const raw = change.doc.data() as Partial<RemoteCommand>;
          const cmd: RemoteCommand = {
            id: cmdId,
            ownerId: uid,
            action: raw.action as RemoteCommandAction,
            targetId: String(raw.targetId || ''),
            label: String(raw.label || raw.action || ''),
            status: 'pending',
            resultMessage: '',
            createdAtClientMs: Number(raw.createdAtClientMs || 0),
          };

          const cmdRef = doc(db, 'users', uid, 'remoteCommands', cmdId);
          const nowDate = new Date();
          const timeStr = `${String(nowDate.getHours()).padStart(2, '0')}:${String(
            nowDate.getMinutes()
          ).padStart(2, '0')}:${String(nowDate.getSeconds()).padStart(2, '0')}`;

          // Reject stale commands older than 60s so they never hijack live TV
          if (
            !cmd.createdAtClientMs ||
            Date.now() - cmd.createdAtClientMs > COMMAND_MAX_AGE_MS
          ) {
            const msg = 'Orden expirada (>60s) para proteger la emisión.';
            void updateDoc(cmdRef, {
              status: 'expired',
              resultMessage: clampStr(msg, 200),
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            setRecentLogs((prev) =>
              [
                { id: cmdId, time: timeStr, label: cmd.label, action: cmd.action, status: 'expired' as const, message: msg },
                ...prev,
              ].slice(0, 15)
            );
            return;
          }

          void onExecuteRef
            .current(cmd)
            .then(async (res) => {
              const status: 'executed' | 'failed' = res.ok ? 'executed' : 'failed';
              const msg = clampStr(res.message || (res.ok ? 'Ejecutado' : 'Falló'), 200);
              lastAckRef.current = { id: cmdId, message: msg };
              try {
                await updateDoc(cmdRef, {
                  status,
                  resultMessage: msg,
                  updatedAt: serverTimestamp(),
                });
              } catch (updErr) {
                handleFirestoreError(updErr, OperationType.UPDATE, `${colPath}/${cmdId}`);
              }
              setRecentLogs((prev) =>
                [
                  { id: cmdId, time: timeStr, label: cmd.label, action: cmd.action, status, message: msg },
                  ...prev,
                ].slice(0, 15)
              );
              await pushStatus(true);
            })
            .catch(async (execErr) => {
              const msg = clampStr(
                execErr instanceof Error ? execErr.message : 'Error ejecutando orden remota',
                200
              );
              lastAckRef.current = { id: cmdId, message: msg };
              void updateDoc(cmdRef, {
                status: 'failed',
                resultMessage: msg,
                updatedAt: serverTimestamp(),
              }).catch(() => {});
              setRecentLogs((prev) =>
                [
                  { id: cmdId, time: timeStr, label: cmd.label, action: cmd.action, status: 'failed' as const, message: msg },
                  ...prev,
                ].slice(0, 15)
              );
              void pushStatus(true).catch(() => {});
            });
        });
      },
      (err) => {
        setHostError(err.message);
        handleFirestoreError(err, OperationType.LIST, colPath);
      }
    );

    return unsubscribe;
  }, [enabled, isCloudActive, pushStatus, uid]);

  return {
    recentLogs,
    lastPublishedAt,
    hostError,
    pushStatusNow: () => pushStatus(true),
  };
}

/**
 * Lightweight Mobile Remote Client:
 * Subscribes only to remoteStatus/live (1 doc), today's scheduleDay (1 doc), and adPods (<=30).
 */
export function useRemoteControlClient(uid: string | null, isCloudActive: boolean) {
  const [status, setStatus] = useState<RemoteLiveStatus | null>(null);
  const [todayDay, setTodayDay] = useState<ScheduleDay | null>(null);
  const [adPods, setAdPods] = useState<AdPod[]>([]);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'info' | 'ok' | 'error'; text: string } | null>(
    null
  );
  const todayKey = getDateKey(new Date());

  // Subscribe to live status document (single doc!)
  useEffect(() => {
    if (!uid || !isCloudActive) {
      setStatus(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    const statusPath = `users/${uid}/remoteStatus/${STATUS_DOC_ID}`;
    const unsubscribe = onSnapshot(
      doc(db, 'users', uid, 'remoteStatus', STATUS_DOC_ID),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data() as Record<string, unknown>;
          const updTs = d.updatedAt as { toMillis?: () => number } | undefined;
          setStatus({
            ownerId: String(d.ownerId || uid),
            stationName: String(d.stationName || 'Canal TV'),
            hostActive: Boolean(d.hostActive),
            vmixConnected: Boolean(d.vmixConnected),
            isRunning: Boolean(d.isRunning),
            autoFollow: Boolean(d.autoFollow),
            overlayActive: Boolean(d.overlayActive),
            emergencyActive: Boolean(d.emergencyActive),
            isAdBreak: Boolean(d.isAdBreak),
            dateKey: String(d.dateKey || todayKey),
            currentBlockId: String(d.currentBlockId || ''),
            currentTitle: String(d.currentTitle || ''),
            currentSubtitle: String(d.currentSubtitle || ''),
            currentDurationSec: Number(d.currentDurationSec || 0),
            currentElapsedSec: Number(d.currentElapsedSec || 0),
            elapsedAnchorMs: Number(d.elapsedAnchorMs || Date.now()),
            nextBlockId: String(d.nextBlockId || ''),
            nextTitle: String(d.nextTitle || ''),
            nextStartTime: String(d.nextStartTime || ''),
            adPodName: String(d.adPodName || ''),
            adSpotLabel: String(d.adSpotLabel || ''),
            lastError: String(d.lastError || ''),
            lastAckCommandId: String(d.lastAckCommandId || ''),
            lastAckMessage: String(d.lastAckMessage || ''),
            bgClockEnabled: Boolean(d.bgClockEnabled),
            virtualNowTitle: String(d.virtualNowTitle || ''),
            virtualNowElapsedSec: Number(d.virtualNowElapsedSec || 0),
            updatedAtMs: updTs?.toMillis ? updTs.toMillis() : Date.now(),
          });
        } else {
          setStatus(null);
        }
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        setFeedback({ kind: 'error', text: 'Sin permiso o enlace con la cabina.' });
        handleFirestoreError(err, OperationType.GET, statusPath);
      }
    );
    return unsubscribe;
  }, [isCloudActive, todayKey, uid]);

  // Subscribe to active dateKey scheduleDay (single doc!)
  const activeDateKey = status?.dateKey || todayKey;
  useEffect(() => {
    if (!uid || !isCloudActive) {
      setTodayDay(null);
      return;
    }
    const dayPath = `users/${uid}/scheduleDays/${activeDateKey}`;
    const unsubscribe = onSnapshot(
      doc(db, 'users', uid, 'scheduleDays', activeDateKey),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data() as Record<string, unknown>;
          setTodayDay({
            id: snap.id,
            ownerId: String(d.ownerId || uid),
            dateKey: String(d.dateKey || activeDateKey),
            blocks: Array.isArray(d.blocks) ? (d.blocks as ScheduleDay['blocks']) : [],
            totalDurationSec: Number(d.totalDurationSec || 0),
          });
        } else {
          setTodayDay(null);
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, dayPath);
      }
    );
    return unsubscribe;
  }, [activeDateKey, isCloudActive, uid]);

  // Subscribe to ad pods (bounded)
  useEffect(() => {
    if (!uid || !isCloudActive) {
      setAdPods([]);
      return;
    }
    const colPath = `users/${uid}/adPods`;
    const q = query(
      collection(db, 'users', uid, 'adPods'),
      where('ownerId', '==', uid),
      limit(30)
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list: AdPod[] = snap.docs.map((docSnap) => {
          const d = docSnap.data() as Record<string, unknown>;
          return {
            id: docSnap.id,
            ownerId: String(d.ownerId || uid),
            name: String(d.name || 'Tanda'),
            introMediaId: String(d.introMediaId || ''),
            outroMediaId: String(d.outroMediaId || ''),
            spotIds: Array.isArray(d.spotIds) ? (d.spotIds as string[]) : [],
            prerollOverlapSec: Number(d.prerollOverlapSec || 0),
          };
        });
        setAdPods(list);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, colPath);
      }
    );
    return unsubscribe;
  }, [isCloudActive, uid]);

  const sendCommand = useCallback(
    async (action: RemoteCommandAction, label: string, targetId = '') => {
      if (!uid || !isCloudActive) {
        setFeedback({ kind: 'error', text: 'Inicia sesión con Google primero.' });
        return false;
      }
      setSending(true);
      setFeedback({ kind: 'info', text: `Enviando: ${label}...` });
      const cmdId = generateId('cmd');
      const cmdPath = `users/${uid}/remoteCommands/${cmdId}`;
      try {
        await setDoc(doc(db, 'users', uid, 'remoteCommands', cmdId), {
          ownerId: uid,
          action,
          targetId: clampStr(targetId, 128),
          label: clampStr(label, 120),
          status: 'pending',
          resultMessage: '',
          createdAtClientMs: Date.now(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        setFeedback({ kind: 'ok', text: `Orden enviada: ${label}` });
        return true;
      } catch (err) {
        setFeedback({
          kind: 'error',
          text: err instanceof Error ? err.message : 'No se pudo enviar la orden.',
        });
        handleFirestoreError(err, OperationType.CREATE, cmdPath);
      } finally {
        setSending(false);
      }
    },
    [isCloudActive, uid]
  );

  return {
    status,
    todayDay,
    adPods,
    loading,
    sending,
    feedback,
    clearFeedback: () => setFeedback(null),
    sendCommand,
  };
}
