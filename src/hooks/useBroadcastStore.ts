import { useCallback, useEffect, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
} from '../firebase';
import { createSeedWorkspaceData } from '../data/seedData';
import {
  AdPod,
  DayTemplate,
  DEFAULT_MEDIA_CATEGORIES,
  MediaItem,
  Playlist,
  ScheduleBlock,
  ScheduleDay,
  Series,
  VmixConfig,
} from '../types/broadcast';
import { generateScheduleRange } from '../utils/autoScheduler';
import { buildUnifiedCatholicTemplate } from '../utils/catholicSchedulePreset';
import { inspectAndMeasureDailyMedia } from '../utils/localMediaScanner';
import { getItemCategoryLabel } from '../utils/mediaCategories';
import { loadLocalBroadcastPrefs } from '../utils/operatorPrefs';
import {
  addDaysToDateKey,
  getBroadcastDateKey,
  getDateKey,
  listDateKeysInRange,
  timecodeToSeconds,
} from '../utils/timecode';
import {
  appendActivityLog,
  extractSyncablePrefs,
  loadV3Settings,
  mergeSyncablePrefs,
  pushTrashEntry,
  SyncableOperationalPrefs,
} from '../utils/v3WorkspacePrefs';

const LOCAL_STORAGE_KEY = 'canalflow_vmix_local_workspace_v1';
const VMIX_CONFIG_LOCAL_CACHE_KEY = 'canalflow_vmix_config_local_v1';
const BASE_CATEGORY_NAMES = DEFAULT_MEDIA_CATEGORIES.map((c) => c.name);

function safeClampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function normalizeDailyRefreshTime(raw: unknown): string {
  const cleaned = String(raw ?? '21:05').trim().slice(0, 8);
  return /^\d{1,2}:\d{2}(:\d{2})?$/.test(cleaned) ? cleaned : '21:05';
}

function normalizeConnectionMode(raw: unknown): VmixConfig['connectionMode'] {
  return raw === 'bridge' || raw === 'direct' || raw === 'simulator' ? raw : 'simulator';
}

function normalizeTransitionType(raw: unknown): VmixConfig['defaultTransition'] {
  return raw === 'Cut' || raw === 'Fade' || raw === 'Merge' || raw === 'Wipe' ? raw : 'Fade';
}

export function normalizeVmixConfig(cfg: Partial<VmixConfig>, ownerId: string): VmixConfig {
  return {
    id: 'default',
    ownerId,
    host: String(cfg.host ?? '127.0.0.1').trim().slice(0, 120) || '127.0.0.1',
    port: safeClampInt(cfg.port, 1, 65535, 8088),
    bridgeUrl: String(cfg.bridgeUrl ?? 'http://127.0.0.1:8090').trim().slice(0, 200),
    connectionMode: normalizeConnectionMode(cfg.connectionMode),
    defaultTransition: normalizeTransitionType(cfg.defaultTransition),
    transitionMs: safeClampInt(cfg.transitionMs, 0, 5000, 500),
    adInputNumber: safeClampInt(cfg.adInputNumber, 1, 200, 4),
    overlayChannel: safeClampInt(cfg.overlayChannel, 1, 8, 1),
    overlayInputNumber: safeClampInt(cfg.overlayInputNumber, 1, 200, 5),
    enableOverlays: Boolean(cfg.enableOverlays),
    autoLoadInputs: cfg.autoLoadInputs !== false,
    autoRemovePreviousInput: cfg.autoRemovePreviousInput ?? true,
    autoRefreshDailyVideos: cfg.autoRefreshDailyVideos ?? true,
    dailyRefreshTime: normalizeDailyRefreshTime(cfg.dailyRefreshTime),
    pollIntervalMs: safeClampInt(cfg.pollIntervalMs, 500, 10000, 1000),
    autoResumePrerollSec: safeClampInt(cfg.autoResumePrerollSec, 0, 15, 2),
    enablePreloadPreview: cfg.enablePreloadPreview ?? true,
    preloadLeadSec: safeClampInt(cfg.preloadLeadSec, 5, 60, 12),
    useVmixEndOfFileTrigger: cfg.useVmixEndOfFileTrigger ?? true,
    emergencyInputNumber: safeClampInt(cfg.emergencyInputNumber, 1, 200, 6),
    emergencyFilePath: String(cfg.emergencyFilePath ?? '').trim().slice(0, 300),
    autoFallbackToEmergency: cfg.autoFallbackToEmergency ?? true,
    forceAudioOn: cfg.forceAudioOn ?? true,
    autoStartWithWindows: Boolean(cfg.autoStartWithWindows),
    autoStartBroadcastOnBoot: Boolean(cfg.autoStartBroadcastOnBoot),
  };
}

function saveLocalVmixConfigCache(cfg: VmixConfig): void {
  try {
    localStorage.setItem(VMIX_CONFIG_LOCAL_CACHE_KEY, JSON.stringify(cfg));
  } catch {
    // Ignore quota errors
  }
}

function loadLocalVmixConfigCache(): Partial<VmixConfig> | null {
  try {
    const raw = localStorage.getItem(VMIX_CONFIG_LOCAL_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VmixConfig>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export interface SaveVmixConfigResult {
  ok: boolean;
  savedLocally: boolean;
  cloudSynced: boolean;
  error?: string;
}

function formatFriendlySaveError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed?.error) {
      if (parsed.error.includes('permission-denied') || parsed.error.includes('Missing or insufficient permissions')) {
        return 'Permisos insuficientes en Firestore al guardar la configuración (verifica que las reglas de seguridad publicadas coincidan con esta versión).';
      }
      return parsed.error;
    }
  } catch {
    // Raw message
  }
  if (raw.includes('permission-denied') || raw.includes('Missing or insufficient permissions')) {
    return 'Permisos insuficientes en Firestore al guardar la configuración (verifica que las reglas de seguridad publicadas coincidan con esta versión).';
  }
  return raw;
}

function cleanCategories(raw: unknown): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  if (Array.isArray(raw)) {
    raw.forEach((v) => {
      if (typeof v !== 'string') return;
      const trimmed = v.trim().slice(0, 60);
      if (!trimmed) return;
      const key = trimmed.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(trimmed);
    });
  }
  return out.slice(0, 40);
}

function mergeCategories(custom?: unknown, items?: MediaItem[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (val: string) => {
    const trimmed = val.trim().slice(0, 60);
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };
  BASE_CATEGORY_NAMES.forEach(push);
  if (Array.isArray(custom)) {
    custom.forEach((v) => {
      if (typeof v === 'string') push(v);
    });
  }
  if (Array.isArray(items)) {
    items.forEach((m) => {
      if (m.categoryLabel) push(m.categoryLabel);
    });
  }
  return out.slice(0, 40);
}

interface LocalWorkspaceSnapshot {
  stationName: string;
  mediaCategories?: string[];
  mediaItems: MediaItem[];
  seriesList: Series[];
  playlists: Playlist[];
  adPods: AdPod[];
  dayTemplates: DayTemplate[];
  scheduleDays: ScheduleDay[];
  vmixConfig: VmixConfig;
}

const LOCAL_ONLY_KEY = 'canalflow_local_only_mode_v1';

function loadLocalOnlyMode(): boolean {
  try {
    const raw = localStorage.getItem(LOCAL_ONLY_KEY);
    if (raw === 'false') return false;
  } catch {
    // Ignore
  }
  return true;
}

function saveLocalOnlyMode(localOnly: boolean): void {
  try {
    localStorage.setItem(LOCAL_ONLY_KEY, localOnly ? 'true' : 'false');
  } catch {
    // Ignore
  }
}

function createEmptyVmixConfig(): VmixConfig {
  const seed = createSeedWorkspaceData('local_operator');
  return seed.vmixConfig;
}

function loadLocalSnapshot(): LocalWorkspaceSnapshot {
  const cachedVmix = loadLocalVmixConfigCache();
  const autoPrune = loadLocalBroadcastPrefs().autoPrunePastDays;
  const todayKey = getBroadcastDateKey(new Date(), loadV3Settings().broadcastDayStartHour);
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalWorkspaceSnapshot;
      if (parsed && Array.isArray(parsed.mediaItems) && parsed.vmixConfig) {
        const scheduleDays = Array.isArray(parsed.scheduleDays)
          ? autoPrune
            ? parsed.scheduleDays.filter((d) => d.dateKey >= todayKey)
            : parsed.scheduleDays
          : [];
        return {
          ...parsed,
          mediaCategories: Array.isArray(parsed.mediaCategories)
            ? cleanCategories(parsed.mediaCategories)
            : [...BASE_CATEGORY_NAMES],
          scheduleDays,
          vmixConfig: normalizeVmixConfig(
            cachedVmix ? { ...parsed.vmixConfig, ...cachedVmix } : parsed.vmixConfig,
            parsed.vmixConfig.ownerId || 'local_operator'
          ),
        };
      }
    }
  } catch {
    // Fallback to clean empty local workspace
  }
  const baseVmix = createEmptyVmixConfig();
  return {
    stationName: 'Mi Canal TV · Señal Principal',
    mediaCategories: [...BASE_CATEGORY_NAMES],
    mediaItems: [],
    seriesList: [],
    playlists: [],
    adPods: [],
    dayTemplates: [],
    scheduleDays: [],
    vmixConfig: cachedVmix
      ? normalizeVmixConfig({ ...baseVmix, ...cachedVmix }, 'local_operator')
      : baseVmix,
  };
}

export function useBroadcastStore(options?: { forceCloudMode?: boolean }) {
  const forceCloudMode = Boolean(options?.forceCloudMode);
  const [localOnlyMode, setLocalOnlyMode] = useState<boolean>(() =>
    forceCloudMode ? false : loadLocalOnlyMode()
  );
  const effectiveLocalOnly = forceCloudMode ? false : localOnlyMode;
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loadingCloud, setLoadingCloud] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [cloudPendingPush, setCloudPendingPush] = useState(false);

  const initialLocal = useRef<LocalWorkspaceSnapshot>(loadLocalSnapshot());

  const [stationName, setStationName] = useState<string>(initialLocal.current.stationName);
  const [mediaCategories, setMediaCategories] = useState<string[]>(
    Array.isArray(initialLocal.current.mediaCategories)
      ? cleanCategories(initialLocal.current.mediaCategories)
      : [...BASE_CATEGORY_NAMES]
  );
  const [mediaItems, setMediaItems] = useState<MediaItem[]>(initialLocal.current.mediaItems);
  const [seriesList, setSeriesList] = useState<Series[]>(initialLocal.current.seriesList);
  const [playlists, setPlaylists] = useState<Playlist[]>(initialLocal.current.playlists);
  const [adPods, setAdPods] = useState<AdPod[]>(initialLocal.current.adPods);
  const [dayTemplates, setDayTemplates] = useState<DayTemplate[]>(
    initialLocal.current.dayTemplates
  );
  const [scheduleDays, setScheduleDays] = useState<ScheduleDay[]>(
    initialLocal.current.scheduleDays
  );
  const [vmixConfig, setVmixConfig] = useState<VmixConfig>(initialLocal.current.vmixConfig);

  const cloudExistingScheduleIds = useRef<Set<string>>(new Set());
  const hasSeededCloud = useRef<boolean>(false);
  const preferLocalOnConnectRef = useRef<boolean>(false);

  const isCloudActive = Boolean(!effectiveLocalOnly && authReady && user && user.emailVerified);
  const activeOwnerId = isCloudActive && user ? user.uid : 'local_operator';

  // Persist local snapshot whenever in local mode
  useEffect(() => {
    if (isCloudActive) return;
    try {
      const payload: LocalWorkspaceSnapshot = {
        stationName,
        mediaCategories,
        mediaItems,
        seriesList,
        playlists,
        adPods,
        dayTemplates,
        scheduleDays,
        vmixConfig,
      };
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors in localStorage
    }
  }, [
    isCloudActive,
    stationName,
    mediaCategories,
    mediaItems,
    seriesList,
    playlists,
    adPods,
    dayTemplates,
    scheduleDays,
    vmixConfig,
  ]);

  const loadCloudWorkspace = useCallback(async (uid: string, displayName: string, skipAutoSeed = false) => {
    setLoadingCloud(true);
    setSyncError(null);

    try {
      const userDocRef = doc(db, 'users', uid);
      let userSnap;
      try {
        userSnap = await getDoc(userDocRef);
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `users/${uid}`);
      }

      let cloudCustomCategories: string[] = [...BASE_CATEGORY_NAMES];
      if (!userSnap.exists()) {
        try {
          await setDoc(userDocRef, {
            uid,
            displayName: (displayName || 'Operador').slice(0, 100),
            stationName: 'Mi Canal TV · Señal Principal',
            mediaCategories: BASE_CATEGORY_NAMES,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          setStationName('Mi Canal TV · Señal Principal');
        } catch (err) {
          handleFirestoreError(err, OperationType.CREATE, `users/${uid}`);
        }
      } else {
        const data = userSnap.data();
        if (data?.stationName) {
          setStationName(String(data.stationName));
        }
        if (Array.isArray(data?.mediaCategories)) {
          cloudCustomCategories = cleanCategories(data.mediaCategories);
        }
      }

      const loadCol = async <T,>(colName: string, maxRows = 120): Promise<T[]> => {
        const path = `users/${uid}/${colName}`;
        try {
          const q = query(
            collection(db, 'users', uid, colName),
            where('ownerId', '==', uid),
            limit(maxRows)
          );
          const snap = await getDocs(q);
          return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) } as T));
        } catch (err) {
          handleFirestoreError(err, OperationType.LIST, path);
        }
      };

      const [cloudMedia, cloudSeries, cloudPlaylists, cloudPods, cloudTemplates, cloudDays] =
        await Promise.all([
          loadCol<MediaItem>('mediaItems', 500),
          loadCol<Series>('series', 60),
          loadCol<Playlist>('playlists', 100),
          loadCol<AdPod>('adPods', 40),
          loadCol<DayTemplate>('dayTemplates', 20),
          loadCol<ScheduleDay>('scheduleDays', 100),
        ]);

      let cloudVmix: VmixConfig | null = null;
      try {
        const vmixSnap = await getDoc(doc(db, 'users', uid, 'vmixConfig', 'default'));
        if (vmixSnap.exists()) {
          const vmixData = vmixSnap.data() as Partial<Omit<VmixConfig, 'id'>>;
          cloudVmix = normalizeVmixConfig(vmixData, uid);
          saveLocalVmixConfigCache(cloudVmix);
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.GET, `users/${uid}/vmixConfig/default`);
      }

      // First-time cloud workspace seeding — only run when the ENTIRE workspace is empty
      // so existing docs (e.g., vmixConfig/default, templates, schedules) are never overwritten
      // via batch.set with a new createdAt timestamp (which Firestore update rules reject).
      const isWorkspaceEmpty =
        cloudMedia.length === 0 &&
        cloudSeries.length === 0 &&
        cloudPlaylists.length === 0 &&
        cloudPods.length === 0 &&
        cloudTemplates.length === 0 &&
        cloudDays.length === 0 &&
        !cloudVmix;

      if (!skipAutoSeed && isWorkspaceEmpty && !hasSeededCloud.current) {
        hasSeededCloud.current = true;
        const seed = createSeedWorkspaceData(uid);
        const batch = writeBatch(db);

        seed.mediaItems.forEach((item) => {
          const ref = doc(db, 'users', uid, 'mediaItems', item.id);
          batch.set(ref, {
            ownerId: uid,
            title: item.title.slice(0, 120),
            category: item.category,
            categoryLabel: (item.categoryLabel || '').slice(0, 60),
            filePath: item.filePath.slice(0, 300),
            durationSec: Math.max(1, Math.min(86400, Math.round(item.durationSec))),
            vmixInputName: item.vmixInputName.slice(0, 100),
            allowAdInterrupt: item.allowAdInterrupt,
            isDailyReplaceable: Boolean(item.isDailyReplaceable),
            dailyWatchFolder: (item.dailyWatchFolder || '').slice(0, 300),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });

        seed.seriesList.forEach((s) => {
          const ref = doc(db, 'users', uid, 'series', s.id);
          batch.set(ref, {
            ownerId: uid,
            title: s.title.slice(0, 120),
            synopsis: s.synopsis.slice(0, 400),
            airDays: s.airDays,
            nextEpisodeIndex: s.nextEpisodeIndex,
            episodes: s.episodes,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });

        seed.playlists.forEach((p) => {
          const ref = doc(db, 'users', uid, 'playlists', p.id);
          batch.set(ref, {
            ownerId: uid,
            name: p.name.slice(0, 100),
            mode: p.mode,
            mediaIds: p.mediaIds,
            targetSlotStart: p.targetSlotStart,
            targetSlotEnd: p.targetSlotEnd,
            cutMode: p.cutMode,
            isFillerOnly: Boolean(p.isFillerOnly),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });

        seed.adPods.forEach((pod) => {
          const ref = doc(db, 'users', uid, 'adPods', pod.id);
          batch.set(ref, {
            ownerId: uid,
            name: pod.name.slice(0, 100),
            introMediaId: pod.introMediaId,
            outroMediaId: pod.outroMediaId,
            spotIds: pod.spotIds,
            prerollOverlapSec: pod.prerollOverlapSec,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });

        seed.dayTemplates.forEach((tpl) => {
          const ref = doc(db, 'users', uid, 'dayTemplates', tpl.id);
          batch.set(ref, {
            ownerId: uid,
            name: tpl.name.slice(0, 100),
            daysOfWeek: tpl.daysOfWeek,
            slots: tpl.slots,
            adWindows: tpl.adWindows || [],
            autoFillPlaylistId: tpl.autoFillPlaylistId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });

        seed.scheduleDays.forEach((day) => {
          const ref = doc(db, 'users', uid, 'scheduleDays', day.dateKey);
          batch.set(ref, {
            ownerId: uid,
            dateKey: day.dateKey,
            blocks: day.blocks,
            totalDurationSec: day.totalDurationSec,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          cloudExistingScheduleIds.current.add(day.dateKey);
        });

        batch.set(doc(db, 'users', uid, 'vmixConfig', 'default'), {
          ownerId: uid,
          host: seed.vmixConfig.host,
          port: seed.vmixConfig.port,
          bridgeUrl: seed.vmixConfig.bridgeUrl,
          connectionMode: seed.vmixConfig.connectionMode,
          defaultTransition: seed.vmixConfig.defaultTransition,
          transitionMs: seed.vmixConfig.transitionMs,
          adInputNumber: seed.vmixConfig.adInputNumber,
          overlayChannel: seed.vmixConfig.overlayChannel,
          overlayInputNumber: seed.vmixConfig.overlayInputNumber,
          enableOverlays: seed.vmixConfig.enableOverlays,
          autoLoadInputs: seed.vmixConfig.autoLoadInputs,
          autoRemovePreviousInput: seed.vmixConfig.autoRemovePreviousInput,
          autoRefreshDailyVideos: seed.vmixConfig.autoRefreshDailyVideos,
          dailyRefreshTime: seed.vmixConfig.dailyRefreshTime,
          pollIntervalMs: seed.vmixConfig.pollIntervalMs,
          autoResumePrerollSec: seed.vmixConfig.autoResumePrerollSec,
          enablePreloadPreview: seed.vmixConfig.enablePreloadPreview ?? true,
          preloadLeadSec: seed.vmixConfig.preloadLeadSec ?? 12,
          useVmixEndOfFileTrigger: seed.vmixConfig.useVmixEndOfFileTrigger ?? true,
          emergencyInputNumber: seed.vmixConfig.emergencyInputNumber ?? 6,
          emergencyFilePath: seed.vmixConfig.emergencyFilePath ?? '',
          autoFallbackToEmergency: seed.vmixConfig.autoFallbackToEmergency ?? true,
          forceAudioOn: seed.vmixConfig.forceAudioOn ?? true,
          autoStartWithWindows: seed.vmixConfig.autoStartWithWindows ?? false,
          autoStartBroadcastOnBoot: seed.vmixConfig.autoStartBroadcastOnBoot ?? false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        try {
          await batch.commit();
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isPermErr = msg.includes('Missing or insufficient permissions') || msg.includes('permission-denied');
          if (isPermErr) {
            try {
              const existingVmix = await getDoc(doc(db, 'users', uid, 'vmixConfig', 'default'));
              if (existingVmix.exists()) {
                await loadCloudWorkspace(uid, displayName, true);
                return;
              }
            } catch {
              // Fall through to structured error handler below
            }
          }
          handleFirestoreError(err, OperationType.WRITE, `users/${uid}/seedBatch`);
        }

        setMediaCategories(cleanCategories(cloudCustomCategories));
        setMediaItems(seed.mediaItems);
        setSeriesList(seed.seriesList);
        setPlaylists(seed.playlists);
        setAdPods(seed.adPods);
        setDayTemplates(seed.dayTemplates);
        setScheduleDays(seed.scheduleDays);
        setVmixConfig(seed.vmixConfig);
      } else {
        setMediaCategories(cleanCategories(cloudCustomCategories));
        setMediaItems(cloudMedia);
        setSeriesList(cloudSeries);
        setPlaylists(cloudPlaylists);
        setAdPods(cloudPods);
        setDayTemplates(cloudTemplates);

        let activeStartHour = loadV3Settings().broadcastDayStartHour;
        try {
          const prefsSnap = await getDoc(doc(db, 'users', uid, 'workspacePrefs', 'default'));
          if (prefsSnap.exists()) {
            const p = prefsSnap.data() as Partial<SyncableOperationalPrefs> & {
              trafficConfig?: Record<string, unknown>;
            };
            const merged = mergeSyncablePrefs({
              mediaTrims: p.mediaTrims,
              overlayRules: p.overlayRules,
              broadcastDayStartHour: p.broadcastDayStartHour,
              audioCategoryPresets: p.audioCategoryPresets,
            });
            activeStartHour = merged.broadcastDayStartHour;
            if (p.trafficConfig && typeof p.trafficConfig === 'object') {
              try {
                localStorage.setItem('canalflow_traffic_config_v1', JSON.stringify(p.trafficConfig));
              } catch {
                // Ignore
              }
            }
          }
        } catch {
          // Graceful fallback if rules/doc not initialized yet
        }

        const todayKey = getBroadcastDateKey(new Date(), activeStartHour);
        const autoPrune = loadLocalBroadcastPrefs().autoPrunePastDays;
        let activeDays = cloudDays;
        if (autoPrune) {
          const pastDays = cloudDays.filter((d) => d.dateKey < todayKey);
          if (pastDays.length > 0) {
            activeDays = cloudDays.filter((d) => d.dateKey >= todayKey);
            const chunkSize = 400;
            for (let i = 0; i < pastDays.length; i += chunkSize) {
              const slice = pastDays.slice(i, i + chunkSize);
              const pruneBatch = writeBatch(db);
              slice.forEach((d) => {
                pruneBatch.delete(doc(db, 'users', uid, 'scheduleDays', d.dateKey));
              });
              try {
                await pruneBatch.commit();
              } catch (err) {
                console.warn('No se pudieron auto-eliminar algunos días pasados:', err);
              }
            }
          }
        }
        cloudExistingScheduleIds.current = new Set(activeDays.map((d) => d.dateKey));
        setScheduleDays(activeDays.sort((a, b) => a.dateKey.localeCompare(b.dateKey)));
        if (cloudVmix) {
          setVmixConfig(cloudVmix);
        }
      }
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Error sincronizando con la nube.');
    } finally {
      setLoadingCloud(false);
    }
  }, []);

  useEffect(() => {
    if (effectiveLocalOnly) {
      setAuthReady(true);
      setLoadingCloud(false);
      return;
    }
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser && firebaseUser.emailVerified) {
        if (preferLocalOnConnectRef.current && !forceCloudMode) {
          // Keep the PC's real local state instead of overwriting it with stale cloud docs!
          preferLocalOnConnectRef.current = false;
          setCloudPendingPush(true);
          setLoadingCloud(false);
          return;
        }
        void loadCloudWorkspace(firebaseUser.uid, firebaseUser.displayName || 'Operador');
      }
    });
    return unsub;
  }, [effectiveLocalOnly, forceCloudMode, loadCloudWorkspace]);

  const reloadCloudWorkspace = useCallback(async () => {
    if (effectiveLocalOnly || !user || !user.emailVerified) return false;
    setCloudPendingPush(false);
    await loadCloudWorkspace(user.uid, user.displayName || 'Operador', true);
    return true;
  }, [effectiveLocalOnly, loadCloudWorkspace, user]);

  const pushLocalWorkspaceToCloud = useCallback(async (): Promise<{
    ok: boolean;
    uploadedDocs: number;
    deletedStaleDocs: number;
    error?: string;
  }> => {
    if (effectiveLocalOnly || !user || !user.emailVerified) {
      return {
        ok: false,
        uploadedDocs: 0,
        deletedStaleDocs: 0,
        error: 'Conecta tu cuenta Google en esta PC para sincronizar con el móvil.',
      };
    }
    const uid = user.uid;
    setLoadingCloud(true);
    setSyncError(null);
    try {
      const colNames = [
        'mediaItems',
        'series',
        'playlists',
        'adPods',
        'dayTemplates',
        'scheduleDays',
      ] as const;

      const existingIdsByCol: Record<(typeof colNames)[number], Set<string>> = {
        mediaItems: new Set(),
        series: new Set(),
        playlists: new Set(),
        adPods: new Set(),
        dayTemplates: new Set(),
        scheduleDays: new Set(),
      };

      await Promise.all(
        colNames.map(async (colName) => {
          const snap = await getDocs(
            query(collection(db, 'users', uid, colName), where('ownerId', '==', uid))
          );
          snap.docs.forEach((d) => existingIdsByCol[colName].add(d.id));
        })
      );

      // Helper to commit queued batch operations safely under Firestore's 500-op limit
      type BatchOp = (batch: ReturnType<typeof writeBatch>) => void;
      const ops: BatchOp[] = [];
      let uploadedDocs = 0;
      let deletedStaleDocs = 0;

      // Profile doc
      const profileRef = doc(db, 'users', uid);
      const profileSnap = await getDoc(profileRef);
      const cleanStation = stationName.trim().slice(0, 80) || 'Mi Canal TV';
      const cleanCats = cleanCategories(mediaCategories).slice(0, 40);
      if (profileSnap.exists()) {
        ops.push((b) =>
          b.update(profileRef, {
            displayName: (user.displayName || 'Operador').slice(0, 100),
            stationName: cleanStation,
            mediaCategories: cleanCats,
            updatedAt: serverTimestamp(),
          })
        );
      } else {
        ops.push((b) =>
          b.set(profileRef, {
            uid,
            displayName: (user.displayName || 'Operador').slice(0, 100),
            stationName: cleanStation,
            mediaCategories: cleanCats,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          })
        );
      }

      // vMix config doc
      const vmixRef = doc(db, 'users', uid, 'vmixConfig', 'default');
      const vmixSnap = await getDoc(vmixRef);
      const vmixFields = {
        host: vmixConfig.host.slice(0, 100),
        port: safeClampInt(vmixConfig.port, 1, 65535, 8088),
        bridgeUrl: vmixConfig.bridgeUrl.slice(0, 200),
        connectionMode: vmixConfig.connectionMode,
        defaultTransition: vmixConfig.defaultTransition,
        transitionMs: safeClampInt(vmixConfig.transitionMs, 0, 5000, 500),
        adInputNumber: safeClampInt(vmixConfig.adInputNumber, 1, 200, 2),
        overlayChannel: safeClampInt(vmixConfig.overlayChannel, 1, 4, 1),
        overlayInputNumber: safeClampInt(vmixConfig.overlayInputNumber, 1, 200, 3),
        enableOverlays: Boolean(vmixConfig.enableOverlays),
        autoLoadInputs: Boolean(vmixConfig.autoLoadInputs),
        autoRemovePreviousInput: Boolean(vmixConfig.autoRemovePreviousInput),
        autoRefreshDailyVideos: Boolean(vmixConfig.autoRefreshDailyVideos),
        dailyRefreshTime: (vmixConfig.dailyRefreshTime || '21:05').slice(0, 8),
        pollIntervalMs: safeClampInt(vmixConfig.pollIntervalMs, 250, 10000, 1000),
        autoResumePrerollSec: safeClampInt(vmixConfig.autoResumePrerollSec, 0, 120, 3),
        enablePreloadPreview: Boolean(vmixConfig.enablePreloadPreview),
        preloadLeadSec: safeClampInt(vmixConfig.preloadLeadSec ?? 15, 3, 120, 15),
        useVmixEndOfFileTrigger: Boolean(vmixConfig.useVmixEndOfFileTrigger),
        emergencyInputNumber: safeClampInt(vmixConfig.emergencyInputNumber ?? 0, 0, 200, 0),
        emergencyFilePath: (vmixConfig.emergencyFilePath || '').slice(0, 300),
        autoFallbackToEmergency: Boolean(vmixConfig.autoFallbackToEmergency),
        forceAudioOn: Boolean(vmixConfig.forceAudioOn),
        autoStartWithWindows: Boolean(vmixConfig.autoStartWithWindows),
        autoStartBroadcastOnBoot: Boolean(vmixConfig.autoStartBroadcastOnBoot),
        updatedAt: serverTimestamp(),
      };
      if (vmixSnap.exists()) {
        ops.push((b) => b.update(vmixRef, vmixFields));
      } else {
        ops.push((b) =>
          b.set(vmixRef, { ownerId: uid, ...vmixFields, createdAt: serverTimestamp() })
        );
      }

      const queueCollectionMirror = <T extends { id: string }>(
        colName: (typeof colNames)[number],
        localItems: T[],
        toFields: (item: T) => Record<string, unknown>
      ) => {
        const localIds = new Set(localItems.map((i) => i.id));
        existingIdsByCol[colName].forEach((existingId) => {
          if (!localIds.has(existingId)) {
            const ref = doc(db, 'users', uid, colName, existingId);
            ops.push((b) => b.delete(ref));
            deletedStaleDocs++;
          }
        });
        localItems.forEach((item) => {
          const ref = doc(db, 'users', uid, colName, item.id);
          const fields = { ...toFields(item), updatedAt: serverTimestamp() };
          if (existingIdsByCol[colName].has(item.id)) {
            ops.push((b) => b.update(ref, fields));
          } else {
            ops.push((b) =>
              b.set(ref, { ownerId: uid, ...fields, createdAt: serverTimestamp() })
            );
          }
          uploadedDocs++;
        });
      };

      queueCollectionMirror('mediaItems', mediaItems, (item) => ({
        title: item.title.slice(0, 120),
        category: item.category,
        categoryLabel: (item.categoryLabel || '').slice(0, 60),
        filePath: item.filePath.slice(0, 300),
        durationSec: safeClampInt(item.durationSec, 1, 86400, 60),
        vmixInputName: item.vmixInputName.slice(0, 100),
        allowAdInterrupt: Boolean(item.allowAdInterrupt),
        isDailyReplaceable: Boolean(item.isDailyReplaceable),
        dailyWatchFolder: (item.dailyWatchFolder || '').slice(0, 300),
      }));

      queueCollectionMirror('series', seriesList, (s) => ({
        title: s.title.slice(0, 120),
        synopsis: s.synopsis.slice(0, 400),
        airDays: s.airDays,
        nextEpisodeIndex: safeClampInt(s.nextEpisodeIndex, 0, 1000, 0),
        episodes: s.episodes.slice(0, 400),
      }));

      queueCollectionMirror('playlists', playlists, (p) => ({
        name: p.name.slice(0, 100),
        mode: p.mode,
        mediaIds: p.mediaIds.slice(0, 200),
        targetSlotStart: p.targetSlotStart,
        targetSlotEnd: p.targetSlotEnd,
        cutMode: p.cutMode,
        isFillerOnly: Boolean(p.isFillerOnly),
      }));

      queueCollectionMirror('adPods', adPods, (pod) => ({
        name: pod.name.slice(0, 100),
        introMediaId: pod.introMediaId,
        outroMediaId: pod.outroMediaId,
        spotIds: pod.spotIds.slice(0, 100),
        prerollOverlapSec: safeClampInt(pod.prerollOverlapSec, 0, 120, 3),
      }));

      queueCollectionMirror('dayTemplates', dayTemplates, (tpl) => ({
        name: tpl.name.slice(0, 100),
        daysOfWeek: tpl.daysOfWeek,
        slots: tpl.slots.slice(0, 40),
        adWindows: (tpl.adWindows || []).slice(0, 20),
        autoFillPlaylistId: tpl.autoFillPlaylistId,
      }));

      queueCollectionMirror('scheduleDays', scheduleDays, (day) => ({
        dateKey: day.dateKey,
        blocks: day.blocks.slice(0, 250),
        totalDurationSec: safeClampInt(
          day.blocks.slice(0, 250).reduce((acc, blk) => acc + Math.round(blk.durationSec), 0),
          0,
          172800,
          0
        ),
      }));

      const CHUNK_SIZE = 300;
      for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        ops.slice(i, i + CHUNK_SIZE).forEach((fn) => fn(batch));
        await batch.commit();
      }

      cloudExistingScheduleIds.current = new Set(scheduleDays.map((d) => d.dateKey));
      setCloudPendingPush(false);
      return { ok: true, uploadedDocs, deletedStaleDocs };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo subir la versión de PC a la nube.';
      setSyncError(msg);
      return { ok: false, uploadedDocs: 0, deletedStaleDocs: 0, error: msg };
    } finally {
      setLoadingCloud(false);
    }
  }, [
    adPods,
    dayTemplates,
    effectiveLocalOnly,
    mediaCategories,
    mediaItems,
    playlists,
    scheduleDays,
    seriesList,
    stationName,
    user,
    vmixConfig,
  ]);

  const enableCloudMode = useCallback(() => {
    if (!forceCloudMode && localOnlyMode) {
      preferLocalOnConnectRef.current = true;
    }
    saveLocalOnlyMode(false);
    setLocalOnlyMode(false);
    setSyncError(null);
  }, [forceCloudMode, localOnlyMode]);

  const disableCloudMode = useCallback(async () => {
    preferLocalOnConnectRef.current = false;
    setCloudPendingPush(false);
    saveLocalOnlyMode(true);
    setLocalOnlyMode(true);
    setSyncError(null);
    setLoadingCloud(false);
    cloudExistingScheduleIds.current.clear();
    try {
      await signOut(auth);
    } catch {
      // Ignore if already signed out
    }
    setUser(null);
    const local = loadLocalSnapshot();
    setStationName(local.stationName);
    setMediaCategories(
      Array.isArray(local.mediaCategories)
        ? cleanCategories(local.mediaCategories)
        : [...BASE_CATEGORY_NAMES]
    );
    setMediaItems(local.mediaItems);
    setSeriesList(local.seriesList);
    setPlaylists(local.playlists);
    setAdPods(local.adPods);
    setDayTemplates(local.dayTemplates);
    setScheduleDays(local.scheduleDays);
    setVmixConfig(local.vmixConfig);
  }, []);

  const resetLocalWorkspace = useCallback(async (): Promise<string[]> => {
    const removedKeys = scheduleDays.map((d) => d.dateKey);
    setMediaItems([]);
    setSeriesList([]);
    setPlaylists([]);
    setAdPods([]);
    setDayTemplates([]);
    setScheduleDays([]);
    setMediaCategories([...BASE_CATEGORY_NAMES]);
    try {
      const emptyPayload: LocalWorkspaceSnapshot = {
        stationName,
        mediaCategories: [...BASE_CATEGORY_NAMES],
        mediaItems: [],
        seriesList: [],
        playlists: [],
        adPods: [],
        dayTemplates: [],
        scheduleDays: [],
        vmixConfig,
      };
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(emptyPayload));
    } catch {
      // Ignore quota errors
    }
    appendActivityLog('Reinicio local', 'Espacio de trabajo vaciado para empezar desde cero', 'PC');
    return removedKeys;
  }, [scheduleDays, stationName, vmixConfig]);

  const signInWithGoogle = useCallback(async () => {
    try {
      setSyncError(null);
      if (!forceCloudMode && localOnlyMode) {
        preferLocalOnConnectRef.current = true;
      }
      saveLocalOnlyMode(false);
      setLocalOnlyMode(false);
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo iniciar sesión con Google.';
      if (msg.includes('auth/unauthorized-domain')) {
        const host = typeof window !== 'undefined' ? window.location.hostname : 'tu dominio';
        setSyncError(
          `Dominio no autorizado en Firebase (${host}). Agrégalo en Firebase Console → Authentication → Configuración → Dominios autorizados.`
        );
      } else {
        setSyncError(msg);
      }
    }
  }, []);

  const signOutUser = useCallback(async () => {
    await disableCloudMode();
  }, [disableCloudMode]);

  const updateStationName = useCallback(
    async (newName: string) => {
      const cleaned = newName.trim().slice(0, 80) || 'Mi Canal TV';
      setStationName(cleaned);
      if (isCloudActive && user) {
        try {
          await updateDoc(doc(db, 'users', user.uid), {
            displayName: (user.displayName || 'Operador').slice(0, 100),
            stationName: cleaned,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
        }
      }
    },
    [isCloudActive, user]
  );

  const saveMediaCategoriesList = useCallback(
    async (nextCategories: string[]) => {
      const cleaned = Array.from(
        new Set(nextCategories.map((c) => c.trim().slice(0, 60)).filter(Boolean))
      ).slice(0, 40);
      setMediaCategories(cleaned);
      if (isCloudActive && user) {
        try {
          await updateDoc(doc(db, 'users', user.uid), {
            mediaCategories: cleaned,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
        }
      }
    },
    [isCloudActive, user]
  );

  const addMediaCategory = useCallback(
    async (categoryName: string) => {
      const trimmed = categoryName.trim().slice(0, 60);
      if (!trimmed) return;
      if (mediaCategories.some((c) => c.toLowerCase() === trimmed.toLowerCase())) return;
      await saveMediaCategoriesList([...mediaCategories, trimmed]);
    },
    [mediaCategories, saveMediaCategoriesList]
  );

  const cascadeRemoveMediaIds = useCallback(
    async (idsToRemove: string[]) => {
      if (idsToRemove.length === 0) return;
      const deadSet = new Set(idsToRemove);

      // Clean playlists
      const nextPlaylists: Playlist[] = [];
      const changedPlaylists: Playlist[] = [];
      playlists.forEach((p) => {
        const filtered = p.mediaIds.filter((id) => !deadSet.has(id));
        if (filtered.length !== p.mediaIds.length) {
          const upd = { ...p, mediaIds: filtered };
          nextPlaylists.push(upd);
          changedPlaylists.push(upd);
        } else {
          nextPlaylists.push(p);
        }
      });
      if (changedPlaylists.length > 0) setPlaylists(nextPlaylists);

      // Clean ad pods
      const nextPods: AdPod[] = [];
      const changedPods: AdPod[] = [];
      adPods.forEach((pod) => {
        const nextIntro = deadSet.has(pod.introMediaId) ? '' : pod.introMediaId;
        const nextOutro = deadSet.has(pod.outroMediaId) ? '' : pod.outroMediaId;
        const nextSpots = pod.spotIds.filter((id) => !deadSet.has(id));
        if (
          nextIntro !== pod.introMediaId ||
          nextOutro !== pod.outroMediaId ||
          nextSpots.length !== pod.spotIds.length
        ) {
          const upd = { ...pod, introMediaId: nextIntro, outroMediaId: nextOutro, spotIds: nextSpots };
          nextPods.push(upd);
          changedPods.push(upd);
        } else {
          nextPods.push(pod);
        }
      });
      if (changedPods.length > 0) setAdPods(nextPods);

      // Clean day templates
      const nextTemplates: DayTemplate[] = [];
      const changedTemplates: DayTemplate[] = [];
      dayTemplates.forEach((tpl) => {
        const filteredSlots = tpl.slots.filter(
          (sl) => !(sl.type === 'fixed_media' && deadSet.has(sl.refId))
        );
        if (filteredSlots.length !== tpl.slots.length) {
          const upd = { ...tpl, slots: filteredSlots };
          nextTemplates.push(upd);
          changedTemplates.push(upd);
        } else {
          nextTemplates.push(tpl);
        }
      });
      if (changedTemplates.length > 0) setDayTemplates(nextTemplates);

      if (isCloudActive && user && (changedPlaylists.length > 0 || changedPods.length > 0 || changedTemplates.length > 0)) {
        const batch = writeBatch(db);
        changedPlaylists.forEach((p) => {
          batch.update(doc(db, 'users', user.uid, 'playlists', p.id), {
            mediaIds: p.mediaIds,
            updatedAt: serverTimestamp(),
          });
        });
        changedPods.forEach((pod) => {
          batch.update(doc(db, 'users', user.uid, 'adPods', pod.id), {
            introMediaId: pod.introMediaId,
            outroMediaId: pod.outroMediaId,
            spotIds: pod.spotIds,
            updatedAt: serverTimestamp(),
          });
        });
        changedTemplates.forEach((tpl) => {
          batch.update(doc(db, 'users', user.uid, 'dayTemplates', tpl.id), {
            slots: tpl.slots,
            updatedAt: serverTimestamp(),
          });
        });
        try {
          await batch.commit();
        } catch (err) {
          console.warn('No se pudieron limpiar referencias de media eliminada:', err);
        }
      }
    },
    [adPods, dayTemplates, isCloudActive, playlists, user]
  );

  const deleteMediaItemsBatch = useCallback(
    async (itemIds: string[]) => {
      const uniqueIds = Array.from(new Set(itemIds.filter(Boolean)));
      if (uniqueIds.length === 0) return 0;
      const deadSet = new Set(uniqueIds);
      const removed = mediaItems.filter((m) => deadSet.has(m.id));
      removed.slice(0, 25).forEach((m) => {
        pushTrashEntry('media', m.id, m.title, m);
      });
      if (removed.length > 0) {
        appendActivityLog('Eliminar videos', `${removed.length} archivo(s) movidos a papelera`);
      }
      setMediaItems((prev) => prev.filter((m) => !deadSet.has(m.id)));
      if (isCloudActive && user) {
        const chunkSize = 400;
        for (let i = 0; i < uniqueIds.length; i += chunkSize) {
          const slice = uniqueIds.slice(i, i + chunkSize);
          const batch = writeBatch(db);
          slice.forEach((id) => {
            batch.delete(doc(db, 'users', user.uid, 'mediaItems', id));
          });
          try {
            await batch.commit();
          } catch (err) {
            handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/mediaItemsBatch`);
          }
        }
      }
      await cascadeRemoveMediaIds(uniqueIds);
      return uniqueIds.length;
    },
    [cascadeRemoveMediaIds, isCloudActive, mediaItems, user]
  );

  const deleteMediaCategory = useCallback(
    async (
      categoryName: string,
      options?: { mode?: 'reassign' | 'delete_items'; targetCategory?: string }
    ) => {
      const targetLower = categoryName.trim().toLowerCase();
      const remainingCats = mediaCategories.filter((c) => c.trim().toLowerCase() !== targetLower);
      const affectedItems = mediaItems.filter(
        (m) => getItemCategoryLabel(m).trim().toLowerCase() === targetLower
      );

      await saveMediaCategoriesList(remainingCats);

      if (affectedItems.length === 0) return;

      const mode = options?.mode || 'reassign';
      if (mode === 'delete_items') {
        await deleteMediaItemsBatch(affectedItems.map((m) => m.id));
        return;
      }

      const fallbackLabel = (options?.targetCategory || remainingCats[0] || '').trim().slice(0, 60);
      const affectedIds = new Set(affectedItems.map((m) => m.id));
      setMediaItems((prev) =>
        prev.map((m) => (affectedIds.has(m.id) ? { ...m, categoryLabel: fallbackLabel } : m))
      );

      if (isCloudActive && user) {
        const chunkSize = 400;
        for (let i = 0; i < affectedItems.length; i += chunkSize) {
          const slice = affectedItems.slice(i, i + chunkSize);
          const batch = writeBatch(db);
          slice.forEach((m) => {
            batch.update(doc(db, 'users', user.uid, 'mediaItems', m.id), {
              categoryLabel: fallbackLabel,
              updatedAt: serverTimestamp(),
            });
          });
          try {
            await batch.commit();
          } catch (err) {
            console.warn('Error reasignando categoría de videos:', err);
          }
        }
      }
    },
    [deleteMediaItemsBatch, isCloudActive, mediaCategories, mediaItems, saveMediaCategoriesList, user]
  );

  // Media CRUD
  const saveMediaItem = useCallback(
    async (item: MediaItem, isNew: boolean) => {
      const cleanLabel = (item.categoryLabel || '').trim().slice(0, 60);
      const normalized: MediaItem = {
        ...item,
        ownerId: activeOwnerId,
        title: item.title.trim().slice(0, 120),
        categoryLabel: cleanLabel,
        filePath: item.filePath.trim().slice(0, 300),
        vmixInputName: item.vmixInputName.trim().slice(0, 100),
        durationSec: Math.max(1, Math.min(86400, Math.round(item.durationSec))),
        isDailyReplaceable: Boolean(item.isDailyReplaceable),
        dailyWatchFolder: (item.dailyWatchFolder || '').trim().slice(0, 300),
      };

      setMediaItems((prev) =>
        isNew ? [normalized, ...prev] : prev.map((m) => (m.id === normalized.id ? normalized : m))
      );

      if (cleanLabel && !mediaCategories.some((c) => c.toLowerCase() === cleanLabel.toLowerCase())) {
        void addMediaCategory(cleanLabel);
      }

      if (isCloudActive && user) {
        const ref = doc(db, 'users', user.uid, 'mediaItems', normalized.id);
        try {
          if (isNew) {
            await setDoc(ref, {
              ownerId: user.uid,
              title: normalized.title,
              category: normalized.category,
              categoryLabel: normalized.categoryLabel || '',
              filePath: normalized.filePath,
              durationSec: normalized.durationSec,
              vmixInputName: normalized.vmixInputName,
              allowAdInterrupt: normalized.allowAdInterrupt,
              isDailyReplaceable: normalized.isDailyReplaceable,
              dailyWatchFolder: normalized.dailyWatchFolder,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(ref, {
              title: normalized.title,
              category: normalized.category,
              categoryLabel: normalized.categoryLabel || '',
              filePath: normalized.filePath,
              durationSec: normalized.durationSec,
              vmixInputName: normalized.vmixInputName,
              allowAdInterrupt: normalized.allowAdInterrupt,
              isDailyReplaceable: normalized.isDailyReplaceable,
              dailyWatchFolder: normalized.dailyWatchFolder,
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          handleFirestoreError(
            err,
            isNew ? OperationType.CREATE : OperationType.UPDATE,
            `users/${user.uid}/mediaItems/${normalized.id}`
          );
        }
      }
    },
    [activeOwnerId, addMediaCategory, isCloudActive, mediaCategories, user]
  );

  const deleteMediaItem = useCallback(
    async (itemId: string) => {
      const target = mediaItems.find((m) => m.id === itemId);
      if (target) {
        pushTrashEntry('media', target.id, target.title, target);
        appendActivityLog('Eliminar media', target.title);
      }
      setMediaItems((prev) => prev.filter((m) => m.id !== itemId));
      if (isCloudActive && user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'mediaItems', itemId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/mediaItems/${itemId}`);
        }
      }
      await cascadeRemoveMediaIds([itemId]);
    },
    [cascadeRemoveMediaIds, isCloudActive, mediaItems, user]
  );

  // Series CRUD & Episode Pointer Advance
  const saveSeries = useCallback(
    async (series: Series, isNew: boolean) => {
      const normalized: Series = {
        ...series,
        ownerId: activeOwnerId,
        title: series.title.trim().slice(0, 120),
        synopsis: series.synopsis.trim().slice(0, 400),
        episodes: series.episodes.slice(0, 400),
        airDays: series.airDays.slice(0, 7),
        nextEpisodeIndex: Math.max(0, Math.min(1000, Math.round(series.nextEpisodeIndex))),
      };

      setSeriesList((prev) =>
        isNew ? [normalized, ...prev] : prev.map((s) => (s.id === normalized.id ? normalized : s))
      );

      if (isCloudActive && user) {
        const ref = doc(db, 'users', user.uid, 'series', normalized.id);
        try {
          if (isNew) {
            await setDoc(ref, {
              ownerId: user.uid,
              title: normalized.title,
              synopsis: normalized.synopsis,
              airDays: normalized.airDays,
              nextEpisodeIndex: normalized.nextEpisodeIndex,
              episodes: normalized.episodes,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(ref, {
              title: normalized.title,
              synopsis: normalized.synopsis,
              airDays: normalized.airDays,
              nextEpisodeIndex: normalized.nextEpisodeIndex,
              episodes: normalized.episodes,
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          handleFirestoreError(
            err,
            isNew ? OperationType.CREATE : OperationType.UPDATE,
            `users/${user.uid}/series/${normalized.id}`
          );
        }
      }
    },
    [activeOwnerId, isCloudActive, user]
  );

  const advanceSeriesEpisodeCursor = useCallback(
    async (seriesId: string, nextIdx: number) => {
      const safeIdx = Math.max(0, Math.min(1000, Math.round(nextIdx)));
      setSeriesList((prev) =>
        prev.map((s) => (s.id === seriesId ? { ...s, nextEpisodeIndex: safeIdx } : s))
      );
      if (isCloudActive && user) {
        try {
          await updateDoc(doc(db, 'users', user.uid, 'series', seriesId), {
            nextEpisodeIndex: safeIdx,
            updatedAt: serverTimestamp(),
          });
        } catch (err) {
          handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/series/${seriesId}`);
        }
      }
    },
    [isCloudActive, user]
  );

  const deleteSeries = useCallback(
    async (seriesId: string) => {
      const target = seriesList.find((s) => s.id === seriesId);
      if (target) {
        pushTrashEntry('series', target.id, target.title, target);
        appendActivityLog('Eliminar serie', target.title);
      }
      setSeriesList((prev) => prev.filter((s) => s.id !== seriesId));
      const changedTemplates: DayTemplate[] = [];
      setDayTemplates((prev) =>
        prev.map((tpl) => {
          const nextSlots = tpl.slots.filter((sl) => !(sl.type === 'series' && sl.refId === seriesId));
          if (nextSlots.length !== tpl.slots.length) {
            const upd = { ...tpl, slots: nextSlots };
            changedTemplates.push(upd);
            return upd;
          }
          return tpl;
        })
      );
      if (isCloudActive && user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'series', seriesId));
          if (changedTemplates.length > 0) {
            const batch = writeBatch(db);
            changedTemplates.forEach((tpl) => {
              batch.update(doc(db, 'users', user.uid, 'dayTemplates', tpl.id), {
                slots: tpl.slots,
                updatedAt: serverTimestamp(),
              });
            });
            await batch.commit();
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/series/${seriesId}`);
        }
      }
    },
    [isCloudActive, seriesList, user]
  );

  // Playlists CRUD
  const savePlaylist = useCallback(
    async (playlist: Playlist, isNew: boolean) => {
      const normalized: Playlist = {
        ...playlist,
        ownerId: activeOwnerId,
        name: playlist.name.trim().slice(0, 100),
        mediaIds: playlist.mediaIds.slice(0, 200),
        targetSlotStart: playlist.targetSlotStart.slice(0, 8),
        targetSlotEnd: playlist.targetSlotEnd.slice(0, 8),
        isFillerOnly: Boolean(playlist.isFillerOnly),
      };

      setPlaylists((prev) =>
        isNew ? [normalized, ...prev] : prev.map((p) => (p.id === normalized.id ? normalized : p))
      );

      if (isCloudActive && user) {
        const ref = doc(db, 'users', user.uid, 'playlists', normalized.id);
        try {
          if (isNew) {
            await setDoc(ref, {
              ownerId: user.uid,
              name: normalized.name,
              mode: normalized.mode,
              mediaIds: normalized.mediaIds,
              targetSlotStart: normalized.targetSlotStart,
              targetSlotEnd: normalized.targetSlotEnd,
              cutMode: normalized.cutMode,
              isFillerOnly: Boolean(normalized.isFillerOnly),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(ref, {
              name: normalized.name,
              mode: normalized.mode,
              mediaIds: normalized.mediaIds,
              targetSlotStart: normalized.targetSlotStart,
              targetSlotEnd: normalized.targetSlotEnd,
              cutMode: normalized.cutMode,
              isFillerOnly: Boolean(normalized.isFillerOnly),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          handleFirestoreError(
            err,
            isNew ? OperationType.CREATE : OperationType.UPDATE,
            `users/${user.uid}/playlists/${normalized.id}`
          );
        }
      }
    },
    [activeOwnerId, isCloudActive, user]
  );

  const deletePlaylist = useCallback(
    async (playlistId: string, options?: { deleteExclusiveMedia?: boolean }) => {
      const target = playlists.find((p) => p.id === playlistId);
      if (target) {
        pushTrashEntry('playlist', target.id, target.name, target);
        appendActivityLog('Eliminar playlist', target.name);
      }
      const otherPlaylists = playlists.filter((p) => p.id !== playlistId);
      setPlaylists(otherPlaylists);

      const changedTemplates: DayTemplate[] = [];
      const nextTemplates = dayTemplates.map((tpl) => {
        const nextAuto = tpl.autoFillPlaylistId === playlistId ? '' : tpl.autoFillPlaylistId;
        const nextSlots = tpl.slots.filter(
          (sl) =>
            !((sl.type === 'playlist' || sl.type === 'playlist_rotate') && sl.refId === playlistId)
        );
        if (nextAuto !== tpl.autoFillPlaylistId || nextSlots.length !== tpl.slots.length) {
          const upd = { ...tpl, autoFillPlaylistId: nextAuto, slots: nextSlots };
          changedTemplates.push(upd);
          return upd;
        }
        return tpl;
      });
      if (changedTemplates.length > 0) setDayTemplates(nextTemplates);

      if (isCloudActive && user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'playlists', playlistId));
          if (changedTemplates.length > 0) {
            const batch = writeBatch(db);
            changedTemplates.forEach((tpl) => {
              batch.update(doc(db, 'users', user.uid, 'dayTemplates', tpl.id), {
                autoFillPlaylistId: tpl.autoFillPlaylistId,
                slots: tpl.slots,
                updatedAt: serverTimestamp(),
              });
            });
            await batch.commit();
          }
        } catch (err) {
          handleFirestoreError(
            err,
            OperationType.DELETE,
            `users/${user.uid}/playlists/${playlistId}`
          );
        }
      }

      if (options?.deleteExclusiveMedia && target && target.mediaIds.length > 0) {
        const stillReferenced = new Set<string>();
        otherPlaylists.forEach((p) => p.mediaIds.forEach((id) => stillReferenced.add(id)));
        adPods.forEach((pod) => {
          if (pod.introMediaId) stillReferenced.add(pod.introMediaId);
          if (pod.outroMediaId) stillReferenced.add(pod.outroMediaId);
          pod.spotIds.forEach((id) => stillReferenced.add(id));
        });
        nextTemplates.forEach((tpl) =>
          tpl.slots.forEach((sl) => {
            if (sl.type === 'fixed_media' && sl.refId) stillReferenced.add(sl.refId);
          })
        );
        const todayKey = getDateKey(new Date());
        scheduleDays
          .filter((d) => d.dateKey >= todayKey)
          .forEach((d) =>
            d.blocks.forEach((b) => {
              if (b.mediaId) stillReferenced.add(b.mediaId);
            })
          );
        const exclusiveIds = target.mediaIds.filter((id) => !stillReferenced.has(id));
        if (exclusiveIds.length > 0) {
          await deleteMediaItemsBatch(exclusiveIds);
        }
      }
    },
    [adPods, dayTemplates, deleteMediaItemsBatch, isCloudActive, playlists, scheduleDays, user]
  );

  // Ad Pods CRUD
  const saveAdPod = useCallback(
    async (pod: AdPod, isNew: boolean) => {
      const normalized: AdPod = {
        ...pod,
        ownerId: activeOwnerId,
        name: pod.name.trim().slice(0, 100),
        spotIds: pod.spotIds.slice(0, 50),
        prerollOverlapSec: Math.max(0, Math.min(15, Math.round(pod.prerollOverlapSec))),
      };

      setAdPods((prev) =>
        isNew ? [normalized, ...prev] : prev.map((a) => (a.id === normalized.id ? normalized : a))
      );

      if (isCloudActive && user) {
        const ref = doc(db, 'users', user.uid, 'adPods', normalized.id);
        try {
          if (isNew) {
            await setDoc(ref, {
              ownerId: user.uid,
              name: normalized.name,
              introMediaId: normalized.introMediaId,
              outroMediaId: normalized.outroMediaId,
              spotIds: normalized.spotIds,
              prerollOverlapSec: normalized.prerollOverlapSec,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(ref, {
              name: normalized.name,
              introMediaId: normalized.introMediaId,
              outroMediaId: normalized.outroMediaId,
              spotIds: normalized.spotIds,
              prerollOverlapSec: normalized.prerollOverlapSec,
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          handleFirestoreError(
            err,
            isNew ? OperationType.CREATE : OperationType.UPDATE,
            `users/${user.uid}/adPods/${normalized.id}`
          );
        }
      }
    },
    [activeOwnerId, isCloudActive, user]
  );

  const deleteAdPod = useCallback(
    async (podId: string) => {
      const target = adPods.find((a) => a.id === podId);
      if (target) {
        pushTrashEntry('adPod', target.id, target.name, target);
        appendActivityLog('Eliminar tanda', target.name);
      }
      setAdPods((prev) => prev.filter((a) => a.id !== podId));

      const changedTemplates: DayTemplate[] = [];
      setDayTemplates((prev) =>
        prev.map((tpl) => {
          let changed = false;
          const nextSlots = tpl.slots.map((sl) => {
            if (sl.adPodId === podId) {
              changed = true;
              return { ...sl, adPodId: '', adBreakIntervalMin: 0 };
            }
            return sl;
          });
          const nextWindows = (tpl.adWindows || []).filter((w) => w.adPodId !== podId);
          if (nextWindows.length !== (tpl.adWindows || []).length) changed = true;
          if (changed) {
            const upd = { ...tpl, slots: nextSlots, adWindows: nextWindows };
            changedTemplates.push(upd);
            return upd;
          }
          return tpl;
        })
      );

      const changedDays: ScheduleDay[] = [];
      setScheduleDays((prev) =>
        prev.map((day) => {
          let dayChanged = false;
          const nextBlocks = day.blocks.map((blk) => {
            const filtered = (blk.adBreaks || []).filter((cue) => cue.adPodId !== podId);
            if (filtered.length !== (blk.adBreaks || []).length) {
              dayChanged = true;
              return { ...blk, adBreaks: filtered };
            }
            return blk;
          });
          if (dayChanged) {
            const upd = { ...day, blocks: nextBlocks };
            changedDays.push(upd);
            return upd;
          }
          return day;
        })
      );

      if (isCloudActive && user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'adPods', podId));
          if (changedTemplates.length > 0 || changedDays.length > 0) {
            const batch = writeBatch(db);
            changedTemplates.forEach((tpl) => {
              batch.update(doc(db, 'users', user.uid, 'dayTemplates', tpl.id), {
                slots: tpl.slots,
                adWindows: tpl.adWindows || [],
                updatedAt: serverTimestamp(),
              });
            });
            changedDays.forEach((day) => {
              batch.update(doc(db, 'users', user.uid, 'scheduleDays', day.dateKey), {
                blocks: day.blocks,
                totalDurationSec: day.totalDurationSec,
                updatedAt: serverTimestamp(),
              });
            });
            await batch.commit();
          }
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/adPods/${podId}`);
        }
      }
    },
    [isCloudActive, user]
  );

  // Day Templates CRUD
  const saveDayTemplate = useCallback(
    async (tpl: DayTemplate, isNew: boolean) => {
      const normalized: DayTemplate = {
        ...tpl,
        ownerId: activeOwnerId,
        name: tpl.name.trim().slice(0, 100),
        daysOfWeek: tpl.daysOfWeek.slice(0, 7),
        slots: tpl.slots.slice(0, 40),
        adWindows: (tpl.adWindows || []).slice(0, 20),
      };

      setDayTemplates((prev) =>
        isNew ? [normalized, ...prev] : prev.map((t) => (t.id === normalized.id ? normalized : t))
      );

      if (isCloudActive && user) {
        const ref = doc(db, 'users', user.uid, 'dayTemplates', normalized.id);
        try {
          if (isNew) {
            await setDoc(ref, {
              ownerId: user.uid,
              name: normalized.name,
              daysOfWeek: normalized.daysOfWeek,
              slots: normalized.slots,
              adWindows: normalized.adWindows || [],
              autoFillPlaylistId: normalized.autoFillPlaylistId,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await updateDoc(ref, {
              name: normalized.name,
              daysOfWeek: normalized.daysOfWeek,
              slots: normalized.slots,
              adWindows: normalized.adWindows || [],
              autoFillPlaylistId: normalized.autoFillPlaylistId,
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          handleFirestoreError(
            err,
            isNew ? OperationType.CREATE : OperationType.UPDATE,
            `users/${user.uid}/dayTemplates/${normalized.id}`
          );
        }
      }
    },
    [activeOwnerId, isCloudActive, user]
  );

  const deleteDayTemplate = useCallback(
    async (templateId: string) => {
      const target = dayTemplates.find((t) => t.id === templateId);
      if (target) {
        pushTrashEntry('dayTemplate', target.id, target.name, target);
        appendActivityLog('Eliminar plantilla', target.name);
      }
      setDayTemplates((prev) => prev.filter((t) => t.id !== templateId));
      if (isCloudActive && user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'dayTemplates', templateId));
        } catch (err) {
          handleFirestoreError(
            err,
            OperationType.DELETE,
            `users/${user.uid}/dayTemplates/${templateId}`
          );
        }
      }
    },
    [dayTemplates, isCloudActive, user]
  );

  // Schedule Day single save + batch multi-week/month save
  const saveScheduleDay = useCallback(
    async (day: ScheduleDay) => {
      const normalized: ScheduleDay = {
        ...day,
        id: day.dateKey,
        ownerId: activeOwnerId,
        blocks: day.blocks.slice(0, 250),
        totalDurationSec: Math.max(
          0,
          Math.min(
            172800,
            day.blocks.slice(0, 250).reduce((acc, b) => acc + Math.round(b.durationSec), 0)
          )
        ),
      };

      setScheduleDays((prev) => {
        const exists = prev.some((d) => d.dateKey === normalized.dateKey);
        const next = exists
          ? prev.map((d) => (d.dateKey === normalized.dateKey ? normalized : d))
          : [...prev, normalized];
        return next.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
      });

      if (isCloudActive && user) {
        const ref = doc(db, 'users', user.uid, 'scheduleDays', normalized.dateKey);
        const existsInCloud = cloudExistingScheduleIds.current.has(normalized.dateKey);
        try {
          if (existsInCloud) {
            await updateDoc(ref, {
              blocks: normalized.blocks,
              totalDurationSec: normalized.totalDurationSec,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(ref, {
              ownerId: user.uid,
              dateKey: normalized.dateKey,
              blocks: normalized.blocks,
              totalDurationSec: normalized.totalDurationSec,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            cloudExistingScheduleIds.current.add(normalized.dateKey);
          }
        } catch (err) {
          handleFirestoreError(
            err,
            existsInCloud ? OperationType.UPDATE : OperationType.CREATE,
            `users/${user.uid}/scheduleDays/${normalized.dateKey}`
          );
        }
      }
    },
    [activeOwnerId, isCloudActive, user]
  );

  const deleteScheduleDaysRange = useCallback(
    async (startDateKey: string, endDateKey: string): Promise<string[]> => {
      const targetKeys = listDateKeysInRange(startDateKey, endDateKey, 90);
      if (targetKeys.length === 0) return [];
      const keySet = new Set(targetKeys);

      const removedDays = scheduleDays.filter((d) => keySet.has(d.dateKey));
      removedDays.slice(0, 14).forEach((d) => {
        if (d.blocks.length > 0) {
          pushTrashEntry('scheduleDay', d.dateKey, `Parrilla ${d.dateKey} (${d.blocks.length} blq)`, d);
        }
      });
      if (removedDays.length > 0) {
        appendActivityLog('Eliminar parrillas', `${removedDays.length} día(s) (${startDateKey} → ${endDateKey})`);
      }

      setScheduleDays((prev) => prev.filter((d) => !keySet.has(d.dateKey)));

      if (isCloudActive && user) {
        const toDelete = targetKeys.filter((k) => cloudExistingScheduleIds.current.has(k));
        if (toDelete.length > 0) {
          const chunkSize = 400;
          for (let i = 0; i < toDelete.length; i += chunkSize) {
            const slice = toDelete.slice(i, i + chunkSize);
            const batch = writeBatch(db);
            slice.forEach((dateKey) => {
              batch.delete(doc(db, 'users', user.uid, 'scheduleDays', dateKey));
            });
            try {
              await batch.commit();
              slice.forEach((dateKey) => cloudExistingScheduleIds.current.delete(dateKey));
            } catch (err) {
              handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/scheduleDays`);
            }
          }
        }
      }

      return targetKeys;
    },
    [isCloudActive, scheduleDays, user]
  );

  const prunePastScheduleDays = useCallback(
    async (referenceTodayKey?: string): Promise<string[]> => {
      const todayKey =
        referenceTodayKey || getBroadcastDateKey(new Date(), loadV3Settings().broadcastDayStartHour);
      const pastKeys = scheduleDays
        .filter((d) => d.dateKey < todayKey)
        .map((d) => d.dateKey);
      if (pastKeys.length === 0) return [];
      const keySet = new Set(pastKeys);

      setScheduleDays((prev) => prev.filter((d) => !keySet.has(d.dateKey)));

      if (isCloudActive && user) {
        const toDelete = pastKeys.filter((k) => cloudExistingScheduleIds.current.has(k));
        if (toDelete.length > 0) {
          const chunkSize = 400;
          for (let i = 0; i < toDelete.length; i += chunkSize) {
            const slice = toDelete.slice(i, i + chunkSize);
            const batch = writeBatch(db);
            slice.forEach((dateKey) => {
              batch.delete(doc(db, 'users', user.uid, 'scheduleDays', dateKey));
            });
            try {
              await batch.commit();
              slice.forEach((dateKey) => cloudExistingScheduleIds.current.delete(dateKey));
            } catch (err) {
              handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/scheduleDays`);
            }
          }
        }
      }

      return pastKeys;
    },
    [isCloudActive, scheduleDays, user]
  );

  const deleteAllScheduleDays = useCallback(async (): Promise<string[]> => {
    const localKeys = scheduleDays.map((d) => d.dateKey);
    const allKeySet = new Set<string>(localKeys);

    if (scheduleDays.length > 0) {
      scheduleDays.slice(0, 14).forEach((d) => {
        if (d.blocks.length > 0) {
          pushTrashEntry('scheduleDay', d.dateKey, `Parrilla ${d.dateKey} (${d.blocks.length} blq)`, d);
        }
      });
    }

    setScheduleDays([]);

    if (isCloudActive && user) {
      let cloudKeys: string[] = [];
      try {
        const snap = await getDocs(
          query(
            collection(db, 'users', user.uid, 'scheduleDays'),
            where('ownerId', '==', user.uid),
            limit(500)
          )
        );
        cloudKeys = snap.docs.map((d) => d.id);
        cloudKeys.forEach((k) => allKeySet.add(k));
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/scheduleDays`);
      }

      const toDelete = Array.from(allKeySet);
      const chunkSize = 400;
      for (let i = 0; i < toDelete.length; i += chunkSize) {
        const slice = toDelete.slice(i, i + chunkSize);
        const batch = writeBatch(db);
        slice.forEach((dateKey) => {
          batch.delete(doc(db, 'users', user.uid, 'scheduleDays', dateKey));
        });
        try {
          await batch.commit();
          slice.forEach((dateKey) => cloudExistingScheduleIds.current.delete(dateKey));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/scheduleDays`);
        }
      }
      cloudExistingScheduleIds.current.clear();
    }

    const removed = Array.from(allKeySet).sort();
    if (removed.length > 0) {
      appendActivityLog('Vaciar parrillas', `${removed.length} día(s) eliminado(s)`);
    }
    return removed;
  }, [isCloudActive, scheduleDays, user]);

  const cleanWorkspaceReferences = useCallback(async (): Promise<{
    cleanedPlaylists: number;
    cleanedPods: number;
    cleanedTemplates: number;
    cleanedDays: number;
    fixedSeries: number;
  }> => {
    const mediaIds = new Set(mediaItems.map((m) => m.id));
    const seriesIds = new Set(seriesList.map((s) => s.id));
    const playlistIds = new Set(playlists.map((p) => p.id));
    const podIds = new Set(adPods.map((p) => p.id));

    const changedPlaylists: Playlist[] = [];
    const nextPlaylists = playlists.map((pl) => {
      const validIds = pl.mediaIds.filter((id) => mediaIds.has(id));
      if (validIds.length !== pl.mediaIds.length) {
        const upd = { ...pl, mediaIds: validIds };
        changedPlaylists.push(upd);
        return upd;
      }
      return pl;
    });
    if (changedPlaylists.length > 0) setPlaylists(nextPlaylists);

    const changedPods: AdPod[] = [];
    const nextPods = adPods.map((pod) => {
      const nextIntro = pod.introMediaId && !mediaIds.has(pod.introMediaId) ? '' : pod.introMediaId;
      const nextOutro = pod.outroMediaId && !mediaIds.has(pod.outroMediaId) ? '' : pod.outroMediaId;
      const nextSpots = pod.spotIds.filter((id) => mediaIds.has(id));
      if (
        nextIntro !== pod.introMediaId ||
        nextOutro !== pod.outroMediaId ||
        nextSpots.length !== pod.spotIds.length
      ) {
        const upd = { ...pod, introMediaId: nextIntro, outroMediaId: nextOutro, spotIds: nextSpots };
        changedPods.push(upd);
        return upd;
      }
      return pod;
    });
    if (changedPods.length > 0) setAdPods(nextPods);

    const changedTemplates: DayTemplate[] = [];
    const nextTemplates = dayTemplates.map((tpl) => {
      let changed = false;
      const nextAuto =
        tpl.autoFillPlaylistId && !playlistIds.has(tpl.autoFillPlaylistId)
          ? ''
          : tpl.autoFillPlaylistId;
      if (nextAuto !== tpl.autoFillPlaylistId) changed = true;

      const nextSlots = tpl.slots
        .reduce<DayTemplate['slots']>((acc, sl) => {
          const missingRef =
            (sl.type === 'fixed_media' && sl.refId && !mediaIds.has(sl.refId)) ||
            (sl.type === 'series' && sl.refId && !seriesIds.has(sl.refId)) ||
            ((sl.type === 'playlist' || sl.type === 'playlist_rotate') &&
              sl.refId &&
              !playlistIds.has(sl.refId));
          if (missingRef) {
            changed = true;
            if (sl.guideLabel) {
              acc.push({
                ...sl,
                refId: '',
                ...(sl.adPodId && !podIds.has(sl.adPodId)
                  ? { adPodId: '', adBreakIntervalMin: 0 }
                  : {}),
              });
            }
            return acc;
          }
          if (sl.adPodId && !podIds.has(sl.adPodId)) {
            changed = true;
            acc.push({ ...sl, adPodId: '', adBreakIntervalMin: 0 });
            return acc;
          }
          acc.push(sl);
          return acc;
        }, []);

      const nextWindows = (tpl.adWindows || []).filter((w) => {
        if (w.adPodId && !podIds.has(w.adPodId)) {
          changed = true;
          return false;
        }
        return true;
      });

      if (changed) {
        const upd = { ...tpl, autoFillPlaylistId: nextAuto, slots: nextSlots, adWindows: nextWindows };
        changedTemplates.push(upd);
        return upd;
      }
      return tpl;
    });
    if (changedTemplates.length > 0) setDayTemplates(nextTemplates);

    const changedDays: ScheduleDay[] = [];
    const nextDays = scheduleDays.map((day) => {
      let changed = false;
      const nextBlocks = day.blocks.map((b) => {
        const nextMediaId = b.mediaId && !mediaIds.has(b.mediaId) ? undefined : b.mediaId;
        const nextSeriesId = b.seriesId && !seriesIds.has(b.seriesId) ? undefined : b.seriesId;
        const nextPlaylistId =
          b.playlistId && !playlistIds.has(b.playlistId) ? undefined : b.playlistId;
        const nextBreaks = (b.adBreaks || []).filter((c) => !c.adPodId || podIds.has(c.adPodId));
        if (
          nextMediaId !== b.mediaId ||
          nextSeriesId !== b.seriesId ||
          nextPlaylistId !== b.playlistId ||
          nextBreaks.length !== (b.adBreaks || []).length
        ) {
          changed = true;
          const cleanedBlock: ScheduleBlock = { ...b, adBreaks: nextBreaks };
          if (nextMediaId === undefined) delete cleanedBlock.mediaId;
          else cleanedBlock.mediaId = nextMediaId;
          if (nextSeriesId === undefined) delete cleanedBlock.seriesId;
          else cleanedBlock.seriesId = nextSeriesId;
          if (nextPlaylistId === undefined) delete cleanedBlock.playlistId;
          else cleanedBlock.playlistId = nextPlaylistId;
          return cleanedBlock;
        }
        return b;
      });
      if (changed) {
        const upd = { ...day, blocks: nextBlocks };
        changedDays.push(upd);
        return upd;
      }
      return day;
    });
    if (changedDays.length > 0) setScheduleDays(nextDays);

    const changedSeries: Series[] = [];
    const nextSeries = seriesList.map((s) => {
      if (s.episodes.length > 0 && s.nextEpisodeIndex >= s.episodes.length) {
        const upd = { ...s, nextEpisodeIndex: 0 };
        changedSeries.push(upd);
        return upd;
      }
      return s;
    });
    if (changedSeries.length > 0) setSeriesList(nextSeries);

    if (
      isCloudActive &&
      user &&
      (changedPlaylists.length > 0 ||
        changedPods.length > 0 ||
        changedTemplates.length > 0 ||
        changedDays.length > 0 ||
        changedSeries.length > 0)
    ) {
      const ops: { ref: ReturnType<typeof doc>; data: Record<string, unknown> }[] = [];
      changedPlaylists.forEach((p) =>
        ops.push({
          ref: doc(db, 'users', user.uid, 'playlists', p.id),
          data: { mediaIds: p.mediaIds, updatedAt: serverTimestamp() },
        })
      );
      changedPods.forEach((pod) =>
        ops.push({
          ref: doc(db, 'users', user.uid, 'adPods', pod.id),
          data: {
            introMediaId: pod.introMediaId,
            outroMediaId: pod.outroMediaId,
            spotIds: pod.spotIds,
            updatedAt: serverTimestamp(),
          },
        })
      );
      changedTemplates.forEach((tpl) =>
        ops.push({
          ref: doc(db, 'users', user.uid, 'dayTemplates', tpl.id),
          data: {
            autoFillPlaylistId: tpl.autoFillPlaylistId,
            slots: tpl.slots,
            adWindows: tpl.adWindows || [],
            updatedAt: serverTimestamp(),
          },
        })
      );
      changedDays.forEach((day) =>
        ops.push({
          ref: doc(db, 'users', user.uid, 'scheduleDays', day.dateKey),
          data: {
            blocks: day.blocks,
            totalDurationSec: day.totalDurationSec,
            updatedAt: serverTimestamp(),
          },
        })
      );
      changedSeries.forEach((s) =>
        ops.push({
          ref: doc(db, 'users', user.uid, 'series', s.id),
          data: { nextEpisodeIndex: s.nextEpisodeIndex, updatedAt: serverTimestamp() },
        })
      );

      const chunkSize = 350;
      for (let i = 0; i < ops.length; i += chunkSize) {
        const batch = writeBatch(db);
        ops.slice(i, i + chunkSize).forEach((op) => batch.update(op.ref, op.data));
        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/cleanupRemnants`);
        }
      }
    }

    return {
      cleanedPlaylists: changedPlaylists.length,
      cleanedPods: changedPods.length,
      cleanedTemplates: changedTemplates.length,
      cleanedDays: changedDays.length,
      fixedSeries: changedSeries.length,
    };
  }, [adPods, dayTemplates, isCloudActive, mediaItems, playlists, scheduleDays, seriesList, user]);

  const saveGeneratedScheduleRange = useCallback(
    async (days: ScheduleDay[], updatedCursors?: Record<string, number>) => {
      const normalizedDays = days.map((d) => ({
        ...d,
        id: d.dateKey,
        ownerId: activeOwnerId,
        blocks: d.blocks.slice(0, 250),
        totalDurationSec: Math.max(
          0,
          Math.min(
            172800,
            d.blocks.slice(0, 250).reduce((acc, b) => acc + Math.round(b.durationSec), 0)
          )
        ),
      }));

      setScheduleDays((prev) => {
        const map = new Map(prev.map((d) => [d.dateKey, d]));
        normalizedDays.forEach((d) => map.set(d.dateKey, d));
        return Array.from(map.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
      });

      if (updatedCursors) {
        setSeriesList((prev) =>
          prev.map((s) =>
            updatedCursors[s.id] !== undefined
              ? { ...s, nextEpisodeIndex: updatedCursors[s.id] % Math.max(1, s.episodes.length) }
              : s
          )
        );
      }

      if (isCloudActive && user) {
        const chunkSize = 400;
        for (let i = 0; i < normalizedDays.length; i += chunkSize) {
          const slice = normalizedDays.slice(i, i + chunkSize);
          const batch = writeBatch(db);
          slice.forEach((day) => {
            const ref = doc(db, 'users', user.uid, 'scheduleDays', day.dateKey);
            if (cloudExistingScheduleIds.current.has(day.dateKey)) {
              batch.update(ref, {
                blocks: day.blocks,
                totalDurationSec: day.totalDurationSec,
                updatedAt: serverTimestamp(),
              });
            } else {
              batch.set(ref, {
                ownerId: user.uid,
                dateKey: day.dateKey,
                blocks: day.blocks,
                totalDurationSec: day.totalDurationSec,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              cloudExistingScheduleIds.current.add(day.dateKey);
            }
          });
          try {
            await batch.commit();
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/scheduleDays`);
          }
        }

        if (updatedCursors) {
          for (const [seriesId, nextIdx] of Object.entries(updatedCursors)) {
            const s = seriesList.find((item) => item.id === seriesId);
            if (!s) continue;
            const wrapped = nextIdx % Math.max(1, s.episodes.length);
            try {
              await updateDoc(doc(db, 'users', user.uid, 'series', seriesId), {
                nextEpisodeIndex: wrapped,
                updatedAt: serverTimestamp(),
              });
            } catch (err) {
              handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}/series/${seriesId}`);
            }
          }
        }
      }
    },
    [activeOwnerId, isCloudActive, seriesList, user]
  );

  // vMix Config CRUD
  const saveVmixConfig = useCallback(
    async (cfg: VmixConfig): Promise<SaveVmixConfigResult> => {
      const normalized = normalizeVmixConfig(cfg, activeOwnerId);
      setVmixConfig(normalized);
      saveLocalVmixConfigCache(normalized);

      if (isCloudActive && user) {
        const ref = doc(db, 'users', user.uid, 'vmixConfig', 'default');
        const cloudFields = {
          host: normalized.host,
          port: normalized.port,
          bridgeUrl: normalized.bridgeUrl,
          connectionMode: normalized.connectionMode,
          defaultTransition: normalized.defaultTransition,
          transitionMs: normalized.transitionMs,
          adInputNumber: normalized.adInputNumber,
          overlayChannel: normalized.overlayChannel,
          overlayInputNumber: normalized.overlayInputNumber,
          enableOverlays: normalized.enableOverlays,
          autoLoadInputs: normalized.autoLoadInputs,
          autoRemovePreviousInput: normalized.autoRemovePreviousInput,
          autoRefreshDailyVideos: normalized.autoRefreshDailyVideos,
          dailyRefreshTime: normalized.dailyRefreshTime,
          pollIntervalMs: normalized.pollIntervalMs,
          autoResumePrerollSec: normalized.autoResumePrerollSec,
          enablePreloadPreview: normalized.enablePreloadPreview,
          preloadLeadSec: normalized.preloadLeadSec,
          useVmixEndOfFileTrigger: normalized.useVmixEndOfFileTrigger,
          emergencyInputNumber: normalized.emergencyInputNumber,
          emergencyFilePath: normalized.emergencyFilePath,
          autoFallbackToEmergency: normalized.autoFallbackToEmergency,
          forceAudioOn: normalized.forceAudioOn,
          autoStartWithWindows: normalized.autoStartWithWindows,
          autoStartBroadcastOnBoot: normalized.autoStartBroadcastOnBoot,
        };
        try {
          const snap = await getDoc(ref);
          if (snap.exists()) {
            await updateDoc(ref, {
              ...cloudFields,
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(ref, {
              ownerId: user.uid,
              ...cloudFields,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          setSyncError(null);
          return { ok: true, savedLocally: true, cloudSynced: true };
        } catch (err) {
          const friendly = formatFriendlySaveError(err);
          console.error('Error saving vMix config to Firestore:', err);
          setSyncError(friendly);
          return { ok: false, savedLocally: true, cloudSynced: false, error: friendly };
        }
      }

      return { ok: true, savedLocally: true, cloudSynced: false };
    },
    [activeOwnerId, isCloudActive, user]
  );

  // Pull updated daily replaceable videos into Media Library and upcoming/future ScheduleDays
  const syncMediaChangesIntoSchedules = useCallback(
    async (
      updatedMediaMap: Map<string, { filePath: string; durationSec: number }>,
      nextMediaList: MediaItem[]
    ): Promise<number> => {
      const nowDate = new Date();
      const todayKey = getBroadcastDateKey(nowDate, loadV3Settings().broadcastDayStartHour);
      const tomorrowKey = addDaysToDateKey(todayKey, 1);
      const currentWallSec =
        nowDate.getHours() * 3600 + nowDate.getMinutes() * 60 + nowDate.getSeconds();

      let updatedDaysCount = 0;

      for (const day of scheduleDays) {
        if (day.dateKey < todayKey) continue;
        let dayChanged = false;

        const nextBlocks = day.blocks.map((blk) => {
          if (!blk.mediaId) return blk;
          const upd = updatedMediaMap.get(blk.mediaId);
          if (!upd) return blk;

          // For today, only update blocks that have not started yet (upcoming today)
          if (day.dateKey === todayKey && timecodeToSeconds(blk.startTime) <= currentWallSec) {
            return blk;
          }

          if (blk.filePath === upd.filePath && blk.durationSec === upd.durationSec) {
            return blk;
          }

          dayChanged = true;
          return {
            ...blk,
            filePath: upd.filePath,
            durationSec: upd.durationSec,
          };
        });

        if (dayChanged) {
          updatedDaysCount++;
          await saveScheduleDay({
            ...day,
            blocks: nextBlocks,
            totalDurationSec: nextBlocks.reduce((acc, b) => acc + b.durationSec, 0),
          });
        }
      }

      // Ensure tomorrow's schedule exists if day templates are configured
      const hasTomorrow = scheduleDays.some((d) => d.dateKey === tomorrowKey);
      if (!hasTomorrow && dayTemplates.length > 0) {
        const gen = generateScheduleRange({
          ownerId: activeOwnerId,
          startDateKey: tomorrowKey,
          daysCount: 1,
          templates: dayTemplates,
          mediaItems: nextMediaList,
          seriesList,
          playlists,
          adPods,
          advanceSeriesCursors: false,
        });
        if (gen.days[0]) {
          await saveScheduleDay(gen.days[0]);
          updatedDaysCount++;
        }
      }

      return updatedDaysCount;
    },
    [
      activeOwnerId,
      adPods,
      dayTemplates,
      playlists,
      saveScheduleDay,
      scheduleDays,
      seriesList,
    ]
  );

  const replaceDailyMediaAndSync = useCallback(
    async (mediaId: string, newFilePath: string, newDurationSec: number) => {
      const target = mediaItems.find((m) => m.id === mediaId);
      if (!target) return 0;

      const updatedItem: MediaItem = {
        ...target,
        filePath: newFilePath,
        durationSec: Math.max(1, newDurationSec),
        isDailyReplaceable: true,
      };
      await saveMediaItem(updatedItem, false);

      const nextList = mediaItems.map((m) => (m.id === mediaId ? updatedItem : m));
      const map = new Map([[mediaId, { filePath: updatedItem.filePath, durationSec: updatedItem.durationSec }]]);
      return syncMediaChangesIntoSchedules(map, nextList);
    },
    [mediaItems, saveMediaItem, syncMediaChangesIntoSchedules]
  );

  const refreshDailyMediaAndSync = useCallback(async () => {
    const dailyItems = mediaItems.filter((m) => m.isDailyReplaceable);
    if (dailyItems.length === 0) {
      return { scannedCount: 0, updatedMediaCount: 0, updatedDaysCount: 0 };
    }

    const updates = await inspectAndMeasureDailyMedia(
      dailyItems.map((m) => ({
        id: m.id,
        filePath: m.filePath,
        durationSec: m.durationSec,
        dailyWatchFolder: m.dailyWatchFolder,
      }))
    );

    const changedMap = new Map<string, { filePath: string; durationSec: number }>();
    let nextList = [...mediaItems];

    for (const upd of updates) {
      const existingItem = mediaItems.find((m) => m.id === upd.id);
      if (!existingItem) continue;
      changedMap.set(upd.id, { filePath: upd.filePath, durationSec: upd.durationSec });

      if (upd.changed) {
        const updatedItem: MediaItem = {
          ...existingItem,
          filePath: upd.filePath,
          durationSec: upd.durationSec,
        };
        await saveMediaItem(updatedItem, false);
        nextList = nextList.map((m) => (m.id === upd.id ? updatedItem : m));
      }
    }

    const updatedDaysCount = await syncMediaChangesIntoSchedules(changedMap, nextList);
    return {
      scannedCount: dailyItems.length,
      updatedMediaCount: updates.filter((u) => u.changed).length,
      updatedDaysCount,
    };
  }, [mediaItems, saveMediaItem, syncMediaChangesIntoSchedules]);

  const saveMediaItemsBatch = useCallback(
    async (incomingItems: MediaItem[]): Promise<MediaItem[]> => {
      if (incomingItems.length === 0) return [];
      const existingByPath = new Map(
        mediaItems.map((m) => [m.filePath.trim().toLowerCase(), m])
      );

      const resolvedAll: MediaItem[] = [];
      const brandNew: MediaItem[] = [];

      for (const raw of incomingItems) {
        const key = raw.filePath.trim().toLowerCase();
        const existing = existingByPath.get(key);
        if (existing) {
          resolvedAll.push(existing);
          continue;
        }
        const normalized: MediaItem = {
          ...raw,
          ownerId: activeOwnerId,
          title: raw.title.trim().slice(0, 120),
          categoryLabel: (raw.categoryLabel || '').trim().slice(0, 60),
          filePath: raw.filePath.trim().slice(0, 300),
          vmixInputName: raw.vmixInputName.trim().slice(0, 100),
          durationSec: Math.max(1, Math.min(86400, Math.round(raw.durationSec))),
          isDailyReplaceable: Boolean(raw.isDailyReplaceable),
          dailyWatchFolder: (raw.dailyWatchFolder || '').trim().slice(0, 300),
        };
        existingByPath.set(key, normalized);
        brandNew.push(normalized);
        resolvedAll.push(normalized);
      }

      if (brandNew.length > 0) {
        setMediaItems((prev) => [...brandNew, ...prev]);

        // Also register any new categoryLabels introduced by the batch import
        const newLabels = brandNew
          .map((item) => (item.categoryLabel || '').trim())
          .filter(
            (lbl) =>
              lbl && !mediaCategories.some((c) => c.trim().toLowerCase() === lbl.toLowerCase())
          );
        if (newLabels.length > 0) {
          void saveMediaCategoriesList([...mediaCategories, ...newLabels]);
        }

        if (isCloudActive && user) {
          const chunkSize = 400;
          for (let i = 0; i < brandNew.length; i += chunkSize) {
            const slice = brandNew.slice(i, i + chunkSize);
            const batch = writeBatch(db);
            slice.forEach((item) => {
              batch.set(doc(db, 'users', user.uid, 'mediaItems', item.id), {
                ownerId: user.uid,
                title: item.title,
                category: item.category,
                categoryLabel: item.categoryLabel || '',
                filePath: item.filePath,
                durationSec: item.durationSec,
                vmixInputName: item.vmixInputName,
                allowAdInterrupt: item.allowAdInterrupt,
                isDailyReplaceable: Boolean(item.isDailyReplaceable),
                dailyWatchFolder: item.dailyWatchFolder || '',
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            });
            try {
              await batch.commit();
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/mediaItemsBatch`);
            }
          }
        }
      }

      return resolvedAll;
    },
    [activeOwnerId, isCloudActive, mediaCategories, mediaItems, saveMediaCategoriesList, user]
  );

  const exportWorkspaceBackup = useCallback((): string => {
    let localPrefs: Record<string, unknown> | null = null;
    try {
      const raw = localStorage.getItem('canalflow_local_broadcast_prefs_v1');
      if (raw) localPrefs = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      // Ignore
    }
    let trafficCfg: Record<string, unknown> | null = null;
    try {
      const raw = localStorage.getItem('canalflow_traffic_config_v1');
      if (raw) trafficCfg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      // Ignore
    }
    const payload = {
      format: 'canalflow-backup-v3',
      exportedAt: new Date().toISOString(),
      stationName,
      mediaCategories,
      mediaItems,
      seriesList,
      playlists,
      adPods,
      dayTemplates,
      scheduleDays,
      vmixConfig,
      localPrefs,
      trafficConfig: trafficCfg,
      v3OperationalPrefs: extractSyncablePrefs(),
    };
    return JSON.stringify(payload, null, 2);
  }, [
    adPods,
    dayTemplates,
    mediaCategories,
    mediaItems,
    playlists,
    scheduleDays,
    seriesList,
    stationName,
    vmixConfig,
  ]);

  const importWorkspaceBackup = useCallback(
    async (rawJson: string): Promise<{ ok: boolean; message: string }> => {
      try {
        const parsed = JSON.parse(rawJson) as Partial<LocalWorkspaceSnapshot> & {
          localPrefs?: Record<string, unknown>;
          trafficConfig?: Record<string, unknown>;
          v3OperationalPrefs?: Partial<SyncableOperationalPrefs>;
        };
        if (!parsed || !Array.isArray(parsed.mediaItems) || !parsed.vmixConfig) {
          return { ok: false, message: 'El archivo no tiene el formato de respaldo CanalFlow válido.' };
        }
        const nextStation = (parsed.stationName || stationName).trim().slice(0, 80);
        const nextCategories = Array.isArray(parsed.mediaCategories)
          ? cleanCategories(parsed.mediaCategories)
          : cleanCategories(parsed.mediaItems.map((m) => m.categoryLabel || ''));
        const nextMedia = parsed.mediaItems;
        const nextSeries = Array.isArray(parsed.seriesList) ? parsed.seriesList : [];
        const nextPlaylists = Array.isArray(parsed.playlists) ? parsed.playlists : [];
        const nextPods = Array.isArray(parsed.adPods) ? parsed.adPods : [];
        const nextTemplates = Array.isArray(parsed.dayTemplates) ? parsed.dayTemplates : [];
        const nextDays = Array.isArray(parsed.scheduleDays) ? parsed.scheduleDays : [];
        const nextVmix: VmixConfig = normalizeVmixConfig(
          { ...vmixConfig, ...(parsed.vmixConfig || {}) },
          activeOwnerId
        );

        if (parsed.localPrefs && typeof parsed.localPrefs === 'object') {
          try {
            localStorage.setItem('canalflow_local_broadcast_prefs_v1', JSON.stringify(parsed.localPrefs));
          } catch {
            // Ignore
          }
        }
        if (parsed.trafficConfig && typeof parsed.trafficConfig === 'object') {
          try {
            localStorage.setItem('canalflow_traffic_config_v1', JSON.stringify(parsed.trafficConfig));
          } catch {
            // Ignore
          }
        }
        if (parsed.v3OperationalPrefs && typeof parsed.v3OperationalPrefs === 'object') {
          mergeSyncablePrefs(parsed.v3OperationalPrefs);
        }

        setStationName(nextStation);
        setMediaCategories(nextCategories);
        setMediaItems(nextMedia);
        setSeriesList(nextSeries);
        setPlaylists(nextPlaylists);
        setAdPods(nextPods);
        setDayTemplates(nextTemplates);
        setScheduleDays(nextDays);
        await saveVmixConfig(nextVmix);

        if (isCloudActive && user) {
          const existingMediaIds = new Set(mediaItems.map((m) => m.id));
          const existingSeriesIds = new Set(seriesList.map((s) => s.id));
          const existingPlaylistIds = new Set(playlists.map((p) => p.id));
          const existingPodIds = new Set(adPods.map((p) => p.id));
          const existingTemplateIds = new Set(dayTemplates.map((t) => t.id));
          const existingScheduleIds = cloudExistingScheduleIds.current;

          const ops: { ref: ReturnType<typeof doc>; mode: 'set' | 'update'; data: Record<string, unknown> }[] = [
            {
              ref: doc(db, 'users', user.uid),
              mode: 'update',
              data: {
                stationName: nextStation,
                mediaCategories: nextCategories.slice(0, 40),
                updatedAt: serverTimestamp(),
              },
            },
          ];

          nextMedia.forEach((item) => {
            if (!item?.id) return;
            const fields = {
              title: String(item.title || 'Sin título').slice(0, 120),
              category: item.category,
              categoryLabel: String(item.categoryLabel || '').slice(0, 60),
              filePath: String(item.filePath || '').slice(0, 300),
              durationSec: safeClampInt(item.durationSec, 1, 86400, 60),
              vmixInputName: String(item.vmixInputName || '').slice(0, 100),
              allowAdInterrupt: Boolean(item.allowAdInterrupt),
              isDailyReplaceable: Boolean(item.isDailyReplaceable),
              dailyWatchFolder: String(item.dailyWatchFolder || '').slice(0, 300),
              updatedAt: serverTimestamp(),
            };
            const exists = existingMediaIds.has(item.id);
            ops.push({
              ref: doc(db, 'users', user.uid, 'mediaItems', item.id),
              mode: exists ? 'update' : 'set',
              data: exists ? fields : { ownerId: user.uid, ...fields, createdAt: serverTimestamp() },
            });
          });

          nextSeries.forEach((s) => {
            if (!s?.id) return;
            const fields = {
              title: String(s.title || '').slice(0, 120),
              synopsis: String(s.synopsis || '').slice(0, 400),
              airDays: (s.airDays || []).slice(0, 7),
              nextEpisodeIndex: safeClampInt(s.nextEpisodeIndex, 0, 1000, 0),
              episodes: (s.episodes || []).slice(0, 400),
              updatedAt: serverTimestamp(),
            };
            const exists = existingSeriesIds.has(s.id);
            ops.push({
              ref: doc(db, 'users', user.uid, 'series', s.id),
              mode: exists ? 'update' : 'set',
              data: exists ? fields : { ownerId: user.uid, ...fields, createdAt: serverTimestamp() },
            });
          });

          nextPlaylists.forEach((p) => {
            if (!p?.id) return;
            const fields = {
              name: String(p.name || '').slice(0, 100),
              mode: p.mode === 'shuffle' ? 'shuffle' : 'sequential',
              mediaIds: (p.mediaIds || []).slice(0, 200),
              targetSlotStart: String(p.targetSlotStart || '00:00').slice(0, 8),
              targetSlotEnd: String(p.targetSlotEnd || '23:59').slice(0, 8),
              cutMode: p.cutMode === 'hard_cut' ? 'hard_cut' : 'finish_current',
              isFillerOnly: Boolean(p.isFillerOnly),
              updatedAt: serverTimestamp(),
            };
            const exists = existingPlaylistIds.has(p.id);
            ops.push({
              ref: doc(db, 'users', user.uid, 'playlists', p.id),
              mode: exists ? 'update' : 'set',
              data: exists ? fields : { ownerId: user.uid, ...fields, createdAt: serverTimestamp() },
            });
          });

          nextPods.forEach((pod) => {
            if (!pod?.id) return;
            const fields = {
              name: String(pod.name || '').slice(0, 100),
              introMediaId: String(pod.introMediaId || '').slice(0, 128),
              outroMediaId: String(pod.outroMediaId || '').slice(0, 128),
              spotIds: (pod.spotIds || []).slice(0, 50),
              prerollOverlapSec: safeClampInt(pod.prerollOverlapSec, 0, 15, 0),
              updatedAt: serverTimestamp(),
            };
            const exists = existingPodIds.has(pod.id);
            ops.push({
              ref: doc(db, 'users', user.uid, 'adPods', pod.id),
              mode: exists ? 'update' : 'set',
              data: exists ? fields : { ownerId: user.uid, ...fields, createdAt: serverTimestamp() },
            });
          });

          nextTemplates.forEach((tpl) => {
            if (!tpl?.id) return;
            const fields = {
              name: String(tpl.name || '').slice(0, 100),
              daysOfWeek: (tpl.daysOfWeek || []).slice(0, 7),
              slots: (tpl.slots || []).slice(0, 40),
              adWindows: (tpl.adWindows || []).slice(0, 20),
              autoFillPlaylistId: String(tpl.autoFillPlaylistId || '').slice(0, 128),
              updatedAt: serverTimestamp(),
            };
            const exists = existingTemplateIds.has(tpl.id);
            ops.push({
              ref: doc(db, 'users', user.uid, 'dayTemplates', tpl.id),
              mode: exists ? 'update' : 'set',
              data: exists ? fields : { ownerId: user.uid, ...fields, createdAt: serverTimestamp() },
            });
          });

          nextDays.forEach((day) => {
            if (!day?.dateKey) return;
            const capped = (day.blocks || []).slice(0, 250);
            const totalDurationSec = safeClampInt(
              capped.reduce((acc, b) => acc + Math.round(b.durationSec || 0), 0),
              0,
              172800,
              0
            );
            const exists = existingScheduleIds.has(day.dateKey);
            ops.push({
              ref: doc(db, 'users', user.uid, 'scheduleDays', day.dateKey),
              mode: exists ? 'update' : 'set',
              data: exists
                ? { blocks: capped, totalDurationSec, updatedAt: serverTimestamp() }
                : {
                    ownerId: user.uid,
                    dateKey: day.dateKey,
                    blocks: capped,
                    totalDurationSec,
                    createdAt: serverTimestamp(),
                    updatedAt: serverTimestamp(),
                  },
            });
            if (!exists) existingScheduleIds.add(day.dateKey);
          });

          // Commit in chunks safely below Firestore's 500-op batch limit
          const chunkSize = 350;
          for (let i = 0; i < ops.length; i += chunkSize) {
            const slice = ops.slice(i, i + chunkSize);
            const batch = writeBatch(db);
            slice.forEach((op) => {
              if (op.mode === 'update') {
                batch.update(op.ref, op.data);
              } else {
                batch.set(op.ref, op.data);
              }
            });
            try {
              await batch.commit();
            } catch (err) {
              handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/backupImport`);
            }
          }
        }

        return {
          ok: true,
          message: `Respaldo restaurado${isCloudActive && user ? ' y guardado en la nube' : ''}: ${nextMedia.length} archivos, ${nextSeries.length} series, ${nextDays.length} días.`,
        };
      } catch (err) {
        return {
          ok: false,
          message: err instanceof Error ? err.message : 'No se pudo leer el archivo JSON de respaldo.',
        };
      }
    },
    [
      activeOwnerId,
      adPods,
      dayTemplates,
      isCloudActive,
      mediaItems,
      playlists,
      saveVmixConfig,
      seriesList,
      stationName,
      user,
      vmixConfig,
    ]
  );

  const applyCatholicPreset = useCallback(
    async (
      daysCount = 7,
      options?: { createMissingPlaceholders?: boolean; referenceOnly?: boolean }
    ): Promise<{
      matchedCount: number;
      createdCount: number;
      unmatchedLabels: string[];
      generatedDays: number;
      templateId: string;
    }> => {
      const referenceOnly = options?.referenceOnly ?? !options?.createMissingPlaceholders;
      const createMissingPlaceholders = referenceOnly
        ? false
        : Boolean(options?.createMissingPlaceholders);
      const unified = buildUnifiedCatholicTemplate({
        ownerId: activeOwnerId,
        mediaItems,
        seriesList,
        playlists,
        createMissingPlaceholders,
        referenceOnly,
      });

      const mergeById = <T extends { id: string }>(existing: T[], incoming: T[]): T[] => {
        if (incoming.length === 0) return existing;
        const map = new Map<string, T>();
        existing.forEach((item) => map.set(item.id, item));
        incoming.forEach((item) => map.set(item.id, item));
        return Array.from(map.values());
      };

      const nextMedia = mergeById(mediaItems, unified.newMediaItems);
      const nextSeries = mergeById(seriesList, unified.newSeriesList);
      const nextPlaylists = mergeById(playlists, unified.newPlaylists);
      const nextTemplates = mergeById(dayTemplates, [unified.template]);
      // Only merge categories when we actually created new placeholder items — never pollute user's folders otherwise
      const nextCategories =
        !referenceOnly && unified.newMediaItems.length > 0
          ? mergeCategories(mediaCategories, unified.newMediaItems)
          : mediaCategories;

      const gen =
        !referenceOnly && unified.template.slots.some((s) => Boolean(s.refId))
          ? generateScheduleRange({
              ownerId: activeOwnerId,
              startDateKey: getDateKey(new Date()),
              daysCount: Math.max(1, Math.min(31, Math.round(daysCount))),
              templates: [unified.template],
              mediaItems: nextMedia,
              seriesList: nextSeries,
              playlists: nextPlaylists,
              adPods,
              advanceSeriesCursors: false,
              dayEndLimit: '23:50',
              forcedTemplateId: unified.template.id,
            })
          : { days: [] as ScheduleDay[] };

      const normalizedDays = gen.days.map((d) => ({
        ...d,
        id: d.dateKey,
        ownerId: activeOwnerId,
        blocks: d.blocks.slice(0, 250),
        totalDurationSec: Math.max(
          0,
          Math.min(
            172800,
            d.blocks.slice(0, 250).reduce((acc, b) => acc + Math.round(b.durationSec), 0)
          )
        ),
      }));

      if (unified.newMediaItems.length > 0) {
        setMediaCategories(nextCategories);
        setMediaItems(nextMedia);
      }
      if (unified.newSeriesList.length > 0) setSeriesList(nextSeries);
      if (unified.newPlaylists.length > 0) setPlaylists(nextPlaylists);
      setDayTemplates(nextTemplates);
      if (normalizedDays.length > 0) {
        setScheduleDays((prev) => {
          const map = new Map(prev.map((d) => [d.dateKey, d]));
          normalizedDays.forEach((d) => map.set(d.dateKey, d));
          return Array.from(map.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
        });
      }

      if (isCloudActive && user) {
        const batch = writeBatch(db);

        if (unified.newMediaItems.length > 0) {
          batch.update(doc(db, 'users', user.uid), {
            mediaCategories: nextCategories,
            updatedAt: serverTimestamp(),
          });
        }

        const existingMediaIds = new Set(mediaItems.map((m) => m.id));
        const existingSeriesIds = new Set(seriesList.map((s) => s.id));
        const existingPlaylistIds = new Set(playlists.map((p) => p.id));
        const existingTemplateIds = new Set(dayTemplates.map((t) => t.id));

        unified.newMediaItems.forEach((item) => {
          const ref = doc(db, 'users', user.uid, 'mediaItems', item.id);
          const fields = {
            title: item.title.slice(0, 120),
            category: item.category,
            categoryLabel: (item.categoryLabel || '').slice(0, 60),
            filePath: item.filePath.slice(0, 300),
            durationSec: safeClampInt(item.durationSec, 1, 86400, 60),
            vmixInputName: item.vmixInputName.slice(0, 100),
            allowAdInterrupt: item.allowAdInterrupt,
            isDailyReplaceable: Boolean(item.isDailyReplaceable),
            dailyWatchFolder: (item.dailyWatchFolder || '').slice(0, 300),
            updatedAt: serverTimestamp(),
          };
          if (existingMediaIds.has(item.id)) {
            batch.update(ref, fields);
          } else {
            batch.set(ref, { ownerId: user.uid, ...fields, createdAt: serverTimestamp() });
          }
        });

        unified.newSeriesList.forEach((s) => {
          const ref = doc(db, 'users', user.uid, 'series', s.id);
          const fields = {
            title: s.title.slice(0, 120),
            synopsis: s.synopsis.slice(0, 400),
            airDays: s.airDays,
            nextEpisodeIndex: safeClampInt(s.nextEpisodeIndex, 0, 1000, 0),
            episodes: s.episodes,
            updatedAt: serverTimestamp(),
          };
          if (existingSeriesIds.has(s.id)) {
            batch.update(ref, fields);
          } else {
            batch.set(ref, { ownerId: user.uid, ...fields, createdAt: serverTimestamp() });
          }
        });

        unified.newPlaylists.forEach((p) => {
          const ref = doc(db, 'users', user.uid, 'playlists', p.id);
          const fields = {
            name: p.name.slice(0, 100),
            mode: p.mode,
            mediaIds: p.mediaIds,
            targetSlotStart: p.targetSlotStart,
            targetSlotEnd: p.targetSlotEnd,
            cutMode: p.cutMode,
            isFillerOnly: Boolean(p.isFillerOnly),
            updatedAt: serverTimestamp(),
          };
          if (existingPlaylistIds.has(p.id)) {
            batch.update(ref, fields);
          } else {
            batch.set(ref, { ownerId: user.uid, ...fields, createdAt: serverTimestamp() });
          }
        });

        const tpl = unified.template;
        const tplRef = doc(db, 'users', user.uid, 'dayTemplates', tpl.id);
        const tplFields = {
          name: tpl.name.slice(0, 100),
          daysOfWeek: tpl.daysOfWeek,
          slots: tpl.slots.slice(0, 40),
          adWindows: (tpl.adWindows || []).slice(0, 20),
          autoFillPlaylistId: tpl.autoFillPlaylistId,
          updatedAt: serverTimestamp(),
        };
        if (existingTemplateIds.has(tpl.id)) {
          batch.update(tplRef, tplFields);
        } else {
          batch.set(tplRef, { ownerId: user.uid, ...tplFields, createdAt: serverTimestamp() });
        }

        normalizedDays.forEach((day) => {
          const ref = doc(db, 'users', user.uid, 'scheduleDays', day.dateKey);
          if (cloudExistingScheduleIds.current.has(day.dateKey)) {
            batch.update(ref, {
              blocks: day.blocks,
              totalDurationSec: day.totalDurationSec,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(ref, {
              ownerId: user.uid,
              dateKey: day.dateKey,
              blocks: day.blocks,
              totalDurationSec: day.totalDurationSec,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            cloudExistingScheduleIds.current.add(day.dateKey);
          }
        });

        try {
          await batch.commit();
        } catch (err) {
          handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/catholicPreset`);
        }
      }

      return {
        matchedCount: unified.matchedCount,
        createdCount: unified.createdCount,
        unmatchedLabels: unified.unmatchedLabels,
        generatedDays: normalizedDays.length,
        templateId: unified.template.id,
      };
    },
    [
      activeOwnerId,
      adPods,
      dayTemplates,
      isCloudActive,
      mediaCategories,
      mediaItems,
      playlists,
      seriesList,
      user,
    ]
  );

  return {
    user,
    authReady,
    localOnlyMode,
    isCloudActive,
    loadingCloud,
    syncError,
    stationName,
    mediaCategories,
    mediaItems,
    seriesList,
    playlists,
    adPods,
    dayTemplates,
    scheduleDays,
    vmixConfig,
    enableCloudMode,
    disableCloudMode,
    resetLocalWorkspace,
    signInWithGoogle,
    signOutUser,
    updateStationName,
    addMediaCategory,
    deleteMediaCategory,
    saveMediaItem,
    saveMediaItemsBatch,
    deleteMediaItem,
    deleteMediaItemsBatch,
    replaceDailyMediaAndSync,
    refreshDailyMediaAndSync,
    saveSeries,
    advanceSeriesEpisodeCursor,
    deleteSeries,
    savePlaylist,
    deletePlaylist,
    saveAdPod,
    deleteAdPod,
    saveDayTemplate,
    deleteDayTemplate,
    saveScheduleDay,
    deleteScheduleDaysRange,
    deleteAllScheduleDays,
    prunePastScheduleDays,
    cleanWorkspaceReferences,
    saveGeneratedScheduleRange,
    applyCatholicPreset,
    saveVmixConfig,
    syncOperationalPrefsToCloud: async (trafficConfigOverride?: Record<string, unknown>) => {
      if (effectiveLocalOnly || !isCloudActive || !user) return false;
      try {
        const ref = doc(db, 'users', user.uid, 'workspacePrefs', 'default');
        const existingSnap = await getDoc(ref);
        const op = extractSyncablePrefs();
        let trafficMap: Record<string, unknown> = trafficConfigOverride || {};
        if (!trafficConfigOverride) {
          try {
            const raw = localStorage.getItem('canalflow_traffic_config_v1');
            if (raw) {
              const parsed = JSON.parse(raw) as unknown;
              if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                trafficMap = parsed as Record<string, unknown>;
              }
            }
          } catch {
            trafficMap = {};
          }
        }
        const payload = {
          ownerId: user.uid,
          broadcastDayStartHour: Math.max(0, Math.min(8, Math.round(op.broadcastDayStartHour || 0))),
          overlayRules: { ...op.overlayRules },
          audioCategoryPresets: { ...op.audioCategoryPresets },
          mediaTrims: { ...op.mediaTrims },
          trafficConfig: trafficMap,
          updatedAt: serverTimestamp(),
        };
        if (existingSnap.exists()) {
          await setDoc(
            ref,
            { ...payload, createdAt: existingSnap.data().createdAt || serverTimestamp() },
            { merge: false }
          );
        } else {
          await setDoc(ref, { ...payload, createdAt: serverTimestamp() }, { merge: false });
        }
        return true;
      } catch (err) {
        console.warn('No se pudieron sincronizar ajustes operativos:', err);
        return false;
      }
    },
    cloudPendingPush,
    pushLocalWorkspaceToCloud,
    exportWorkspaceBackup,
    importWorkspaceBackup,
    reloadCloudWorkspace,
  };
}
