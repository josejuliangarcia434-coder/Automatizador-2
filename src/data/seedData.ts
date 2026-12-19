import {
  AdPod,
  MediaItem,
  ScheduleDay,
  VmixConfig,
} from '../types/broadcast';
import { generateScheduleRange } from '../utils/autoScheduler';
import { buildCatholicSchedulePreset } from '../utils/catholicSchedulePreset';
import { getDateKey } from '../utils/timecode';

export function createSeedWorkspaceData(ownerId: string) {
  const preset = buildCatholicSchedulePreset(ownerId);

  const sampleAdsAndBumpers: MediaItem[] = [
    {
      id: 'med_ad_1',
      ownerId,
      title: 'Spot Institucional 30s',
      category: 'ad',
      categoryLabel: 'Publicidad',
      filePath: 'C:\\vMixMedia\\Publicidad\\Spot_Institucional_30s.mp4',
      durationSec: 30,
      vmixInputName: 'Tanda_Ads',
      allowAdInterrupt: false,
    },
    {
      id: 'med_ad_2',
      ownerId,
      title: 'Spot Benefactor 20s',
      category: 'ad',
      categoryLabel: 'Publicidad',
      filePath: 'C:\\vMixMedia\\Publicidad\\Spot_Benefactor_20s.mp4',
      durationSec: 20,
      vmixInputName: 'Tanda_Ads',
      allowAdInterrupt: false,
    },
    {
      id: 'med_bump_in',
      ownerId,
      title: 'Cortinilla: Vamos a una Pausa',
      category: 'bumper',
      categoryLabel: 'Cortos',
      filePath: 'C:\\vMixMedia\\Bumpers\\Intro_Pausa_5s.mp4',
      durationSec: 5,
      vmixInputName: 'Bumper_In',
      allowAdInterrupt: false,
    },
    {
      id: 'med_bump_out',
      ownerId,
      title: 'Cortinilla: Volvemos con la Programación',
      category: 'bumper',
      categoryLabel: 'Cortos',
      filePath: 'C:\\vMixMedia\\Bumpers\\Retorno_Pausa_5s.mp4',
      durationSec: 5,
      vmixInputName: 'Bumper_Out',
      allowAdInterrupt: false,
    },
  ];

  const mediaItems: MediaItem[] = [...preset.mediaItems, ...sampleAdsAndBumpers];
  const { seriesList, playlists, dayTemplates } = preset;

  const adPods: AdPod[] = [
    {
      id: 'pod_institucional',
      ownerId,
      name: 'Tanda Institucional (60s)',
      introMediaId: 'med_bump_in',
      outroMediaId: 'med_bump_out',
      spotIds: ['med_ad_1', 'med_ad_2'],
      prerollOverlapSec: 2,
    },
  ];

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

  const todayKey = getDateKey(new Date());
  const generated = generateScheduleRange({
    ownerId,
    startDateKey: todayKey,
    daysCount: 7,
    templates: dayTemplates,
    mediaItems,
    seriesList,
    playlists,
    adPods,
    advanceSeriesCursors: false,
    dayEndLimit: '23:50',
  });

  const scheduleDays: ScheduleDay[] = generated.days;

  return {
    mediaItems,
    seriesList,
    playlists,
    adPods,
    dayTemplates,
    scheduleDays,
    vmixConfig,
  };
}
