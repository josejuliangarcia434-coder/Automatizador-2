import {
  AdPod,
  DayTemplate,
  MediaItem,
  Playlist,
  ScheduleDay,
  Series,
  VmixConfig,
} from '../types/broadcast';

export function createSeedWorkspaceData(ownerId: string) {
  const vmixConfig: VmixConfig = {
    id: 'default',
    ownerId,
    host: '127.0.0.1',
    port: 8088,
    bridgeUrl: 'http://127.0.0.1:8090',
    connectionMode: 'simulator',
    defaultTransition: 'Fade',
    transitionMs: 500,
    adInputNumber: 4,
    overlayChannel: 1,
    overlayInputNumber: 5,
    enableOverlays: false,
    autoLoadInputs: true,
    autoRemovePreviousInput: true,
    autoRefreshDailyVideos: true,
    dailyRefreshTime: '21:05',
    pollIntervalMs: 1000,
    autoResumePrerollSec: 2,
    enablePreloadPreview: true,
    preloadLeadSec: 12,
    useVmixEndOfFileTrigger: true,
    emergencyInputNumber: 6,
    emergencyFilePath: '',
    autoFallbackToEmergency: true,
    forceAudioOn: true,
    autoStartWithWindows: false,
    autoStartBroadcastOnBoot: false,
  };

  return {
    mediaItems: [] as MediaItem[],
    seriesList: [] as Series[],
    playlists: [] as Playlist[],
    adPods: [] as AdPod[],
    dayTemplates: [] as DayTemplate[],
    scheduleDays: [] as ScheduleDay[],
    vmixConfig,
  };
}
