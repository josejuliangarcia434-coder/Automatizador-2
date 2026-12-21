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
  ScheduleDay,
  Series,
  VmixConfig,
} from '../types/broadcast';
import { generateScheduleRange } from '../utils/autoScheduler';
import { buildCatholicSchedulePreset } from '../utils/catholicSchedulePreset';
import { inspectAndMeasureDailyMedia } from '../utils/localMediaScanner';
import { addDaysToDateKey, getDateKey, listDateKeysInRange, timecodeToSeconds } from '../utils/timecode';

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

function mergeCategories(custom?: unknown, items?: MediaItem[]): string[] {
  const set = new Set<string>(BASE_CATEGORY_NAMES);
  if (Array.isArray(custom)) {
    custom.forEach((v) => {
      if (typeof v === 'string' && v.trim()) {
        set.add(v.trim().slice(0, 60));
      }
    });
  }
  if (Array.isArray(items)) {
    items.forEach((m) => {
      if (m.categoryLabel && m.categoryLabel.trim()) {
        set.add(m.categoryLabel.trim().slice(0, 60));
      }
    });
  }
  return Array.from(set).slice(0, 40);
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

function loadLocalSnapshot(): LocalWorkspaceSnapshot {
  const cachedVmix = loadLocalVmixConfigCache();
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalWorkspaceSnapshot;
      if (parsed && Array.isArray(parsed.mediaItems) && parsed.vmixConfig) {
        return {
          ...parsed,
          mediaCategories: mergeCategories(parsed.mediaCategories, parsed.mediaItems),
          vmixConfig: normalizeVmixConfig(
            cachedVmix ? { ...parsed.vmixConfig, ...cachedVmix } : parsed.vmixConfig,
            parsed.vmixConfig.ownerId || 'local_operator'
          ),
        };
      }
    }
  } catch {
    // Fallback to seed data
  }
  const seed = createSeedWorkspaceData('local_operator');
  return {
    stationName: 'Mi Canal TV · Señal Principal',
    mediaCategories: mergeCategories(BASE_CATEGORY_NAMES, seed.mediaItems),
    ...seed,
    vmixConfig: cachedVmix
      ? normalizeVmixConfig({ ...seed.vmixConfig, ...cachedVmix }, 'local_operator')
      : seed.vmixConfig,
  };
}

export function useBroadcastStore() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loadingCloud, setLoadingCloud] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  const initialLocal = useRef<LocalWorkspaceSnapshot>(loadLocalSnapshot());

  const [stationName, setStationName] = useState<string>(initialLocal.current.stationName);
  const [mediaCategories, setMediaCategories] = useState<string[]>(
    mergeCategories(initialLocal.current.mediaCategories, initialLocal.current.mediaItems)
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

  const isCloudActive = Boolean(authReady && user && user.emailVerified);
  const activeOwnerId = user?.uid || 'local_operator';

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

      let cloudCustomCategories: string[] = BASE_CATEGORY_NAMES;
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
          cloudCustomCategories = data.mediaCategories as string[];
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

      // First-time cloud workspace seeding
      if (!skipAutoSeed && cloudMedia.length === 0 && !hasSeededCloud.current) {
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
            durationSec: item.durationSec,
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
          handleFirestoreError(err, OperationType.WRITE, `users/${uid}/seedBatch`);
        }

        setMediaCategories(mergeCategories(cloudCustomCategories, seed.mediaItems));
        setMediaItems(seed.mediaItems);
        setSeriesList(seed.seriesList);
        setPlaylists(seed.playlists);
        setAdPods(seed.adPods);
        setDayTemplates(seed.dayTemplates);
        setScheduleDays(seed.scheduleDays);
        setVmixConfig(seed.vmixConfig);
      } else {
        setMediaCategories(mergeCategories(cloudCustomCategories, cloudMedia));
        setMediaItems(cloudMedia);
        setSeriesList(cloudSeries);
        setPlaylists(cloudPlaylists);
        setAdPods(cloudPods);
        setDayTemplates(cloudTemplates);
        cloudExistingScheduleIds.current = new Set(cloudDays.map((d) => d.dateKey));
        setScheduleDays(cloudDays.sort((a, b) => a.dateKey.localeCompare(b.dateKey)));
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
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (firebaseUser && firebaseUser.emailVerified) {
        void loadCloudWorkspace(firebaseUser.uid, firebaseUser.displayName || 'Operador');
      }
    });
    return unsub;
  }, [loadCloudWorkspace]);

  const reloadCloudWorkspace = useCallback(async () => {
    if (!user || !user.emailVerified) return false;
    await loadCloudWorkspace(user.uid, user.displayName || 'Operador', true);
    return true;
  }, [loadCloudWorkspace, user]);

  const signInWithGoogle = useCallback(async () => {
    try {
      setSyncError(null);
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
    try {
      await signOut(auth);
      const local = loadLocalSnapshot();
      setStationName(local.stationName);
      setMediaCategories(mergeCategories(local.mediaCategories, local.mediaItems));
      setMediaItems(local.mediaItems);
      setSeriesList(local.seriesList);
      setPlaylists(local.playlists);
      setAdPods(local.adPods);
      setDayTemplates(local.dayTemplates);
      setScheduleDays(local.scheduleDays);
      setVmixConfig(local.vmixConfig);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Error al cerrar sesión.');
    }
  }, []);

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

  const deleteMediaCategory = useCallback(
    async (categoryName: string) => {
      const remaining = mediaCategories.filter((c) => c !== categoryName);
      await saveMediaCategoriesList(remaining);
    },
    [mediaCategories, saveMediaCategoriesList]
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
      setMediaItems((prev) => prev.filter((m) => m.id !== itemId));
      if (isCloudActive && user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'mediaItems', itemId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/mediaItems/${itemId}`);
        }
      }
    },
    [isCloudActive, user]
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
      setSeriesList((prev) => prev.filter((s) => s.id !== seriesId));
      if (isCloudActive && user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'series', seriesId));
        } catch (err) {
          handleFirestoreError(err, OperationType.DELETE, `users/${user.uid}/series/${seriesId}`);
        }
      }
    },
    [isCloudActive, user]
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
    async (playlistId: string) => {
      setPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
      if (isCloudActive && user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'playlists', playlistId));
        } catch (err) {
          handleFirestoreError(
            err,
            OperationType.DELETE,
            `users/${user.uid}/playlists/${playlistId}`
          );
        }
      }
    },
    [isCloudActive, user]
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
      setAdPods((prev) => prev.filter((a) => a.id !== podId));
      if (isCloudActive && user) {
        try {
          await deleteDoc(doc(db, 'users', user.uid, 'adPods', podId));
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
    [isCloudActive, user]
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
    [isCloudActive, user]
  );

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
      const todayKey = getDateKey(nowDate);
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
    [activeOwnerId, isCloudActive, mediaItems, user]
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
      format: 'canalflow-backup-v2',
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
        };
        if (!parsed || !Array.isArray(parsed.mediaItems) || !parsed.vmixConfig) {
          return { ok: false, message: 'El archivo no tiene el formato de respaldo CanalFlow válido.' };
        }
        const nextStation = (parsed.stationName || stationName).trim().slice(0, 80);
        const nextCategories = mergeCategories(parsed.mediaCategories, parsed.mediaItems);
        const nextMedia = parsed.mediaItems;
        const nextSeries = Array.isArray(parsed.seriesList) ? parsed.seriesList : [];
        const nextPlaylists = Array.isArray(parsed.playlists) ? parsed.playlists : [];
        const nextPods = Array.isArray(parsed.adPods) ? parsed.adPods : [];
        const nextTemplates = Array.isArray(parsed.dayTemplates) ? parsed.dayTemplates : [];
        const nextDays = Array.isArray(parsed.scheduleDays) ? parsed.scheduleDays : [];
        const nextVmix: VmixConfig = {
          ...vmixConfig,
          ...parsed.vmixConfig,
          id: 'default',
          ownerId: activeOwnerId,
        };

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
    async (daysCount = 7) => {
      const preset = buildCatholicSchedulePreset(activeOwnerId);

      const mergeById = <T extends { id: string }>(existing: T[], incoming: T[]): T[] => {
        const map = new Map<string, T>();
        existing.forEach((item) => map.set(item.id, item));
        incoming.forEach((item) => map.set(item.id, item));
        return Array.from(map.values());
      };

      const nextMedia = mergeById(mediaItems, preset.mediaItems);
      const nextSeries = mergeById(seriesList, preset.seriesList);
      const nextPlaylists = mergeById(playlists, preset.playlists);
      const nextTemplates = mergeById(dayTemplates, preset.dayTemplates);
      const nextCategories = mergeCategories(mediaCategories, nextMedia);

      const gen = generateScheduleRange({
        ownerId: activeOwnerId,
        startDateKey: getDateKey(new Date()),
        daysCount: Math.max(1, Math.min(31, Math.round(daysCount))),
        templates: preset.dayTemplates,
        mediaItems: nextMedia,
        seriesList: nextSeries,
        playlists: nextPlaylists,
        adPods,
        advanceSeriesCursors: false,
        dayEndLimit: '23:50',
      });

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

      setMediaCategories(nextCategories);
      setMediaItems(nextMedia);
      setSeriesList(nextSeries);
      setPlaylists(nextPlaylists);
      setDayTemplates(nextTemplates);
      setScheduleDays((prev) => {
        const map = new Map(prev.map((d) => [d.dateKey, d]));
        normalizedDays.forEach((d) => map.set(d.dateKey, d));
        return Array.from(map.values()).sort((a, b) => a.dateKey.localeCompare(b.dateKey));
      });

      if (isCloudActive && user) {
        const batch = writeBatch(db);

        batch.update(doc(db, 'users', user.uid), {
          mediaCategories: nextCategories,
          updatedAt: serverTimestamp(),
        });

        const existingMediaIds = new Set(mediaItems.map((m) => m.id));
        const existingSeriesIds = new Set(seriesList.map((s) => s.id));
        const existingPlaylistIds = new Set(playlists.map((p) => p.id));
        const existingTemplateIds = new Set(dayTemplates.map((t) => t.id));

        preset.mediaItems.forEach((item) => {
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

        preset.seriesList.forEach((s) => {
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

        preset.playlists.forEach((p) => {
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

        preset.dayTemplates.forEach((tpl) => {
          const ref = doc(db, 'users', user.uid, 'dayTemplates', tpl.id);
          const fields = {
            name: tpl.name.slice(0, 100),
            daysOfWeek: tpl.daysOfWeek,
            slots: tpl.slots.slice(0, 40),
            adWindows: (tpl.adWindows || []).slice(0, 20),
            autoFillPlaylistId: tpl.autoFillPlaylistId,
            updatedAt: serverTimestamp(),
          };
          if (existingTemplateIds.has(tpl.id)) {
            batch.update(ref, fields);
          } else {
            batch.set(ref, { ownerId: user.uid, ...fields, createdAt: serverTimestamp() });
          }
        });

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
    signInWithGoogle,
    signOutUser,
    updateStationName,
    addMediaCategory,
    deleteMediaCategory,
    saveMediaItem,
    saveMediaItemsBatch,
    deleteMediaItem,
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
    saveGeneratedScheduleRange,
    applyCatholicPreset,
    saveVmixConfig,
    exportWorkspaceBackup,
    importWorkspaceBackup,
    reloadCloudWorkspace,
  };
}
