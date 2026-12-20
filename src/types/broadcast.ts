export type MediaCategory = 'program' | 'movie' | 'ad' | 'bumper';

export interface MediaCategoryDef {
  name: string;
  baseCategory: MediaCategory;
}

export const DEFAULT_MEDIA_CATEGORIES: MediaCategoryDef[] = [
  { name: 'Música', baseCategory: 'program' },
  { name: 'Documentales', baseCategory: 'program' },
  { name: 'Películas', baseCategory: 'movie' },
  { name: 'Series', baseCategory: 'program' },
  { name: 'Infantil', baseCategory: 'program' },
  { name: 'Liturgia de las Horas', baseCategory: 'program' },
  { name: 'Prédicas', baseCategory: 'program' },
  { name: 'Cortos', baseCategory: 'bumper' },
  { name: 'Relleno', baseCategory: 'bumper' },
  { name: 'Publicidad', baseCategory: 'ad' },
];

export interface MediaItem {
  id: string;
  ownerId: string;
  title: string;
  category: MediaCategory;
  categoryLabel?: string;
  filePath: string;
  durationSec: number;
  vmixInputName: string;
  allowAdInterrupt: boolean;
  isDailyReplaceable?: boolean;
  dailyWatchFolder?: string;
}

export interface SeriesEpisode {
  id: string;
  season: number;
  episodeNumber: number;
  title: string;
  filePath: string;
  durationSec: number;
  vmixInputName: string;
}

export interface Series {
  id: string;
  ownerId: string;
  title: string;
  synopsis: string;
  airDays: number[]; // 0 = Lun .. 6 = Dom
  nextEpisodeIndex: number;
  episodes: SeriesEpisode[];
}

export type PlaylistMode = 'sequential' | 'shuffle';
export type PlaylistCutMode = 'hard_cut' | 'finish_current';

export interface Playlist {
  id: string;
  ownerId: string;
  name: string;
  mode: PlaylistMode;
  mediaIds: string[];
  targetSlotStart: string; // HH:MM
  targetSlotEnd: string; // HH:MM
  cutMode: PlaylistCutMode;
  isFillerOnly?: boolean;
}

export interface AdPod {
  id: string;
  ownerId: string;
  name: string;
  introMediaId: string;
  outroMediaId: string;
  spotIds: string[];
  prerollOverlapSec: number; // Rewind X sec on program resume
}

export type TemplateSlotType = 'fixed_media' | 'series' | 'playlist' | 'playlist_rotate';

export interface TemplateSlot {
  id: string;
  startTime: string; // HH:MM
  endTime?: string; // HH:MM for playlists
  type: TemplateSlotType;
  isFixedTime: boolean;
  refId: string; // mediaId, seriesId, or playlistId
  adPodId: string;
  adBreakIntervalMin: number; // 0 = none, e.g. 15 = insert ad pod every 15m
  spotsPerBreak?: number; // 0/undefined = all spots in pod
}

export type AdWindowPlacementMode = 'single_spot_rotate' | 'full_pod';

export interface AdWindowRule {
  id: string;
  startTime: string; // HH:MM e.g. '05:45'
  endTime: string; // HH:MM e.g. '08:00'
  adPodId: string;
  count: number; // Number of breaks/spots to distribute across [startTime, endTime]
  mode: AdWindowPlacementMode;
  spotsPerBreak?: number; // 0/undefined = all spots when mode === 'full_pod'
}

export interface DayTemplate {
  id: string;
  ownerId: string;
  name: string;
  daysOfWeek: number[]; // 0 = Lun .. 6 = Dom
  slots: TemplateSlot[];
  adWindows?: AdWindowRule[];
  autoFillPlaylistId: string;
}

export interface AdBreakCue {
  id: string;
  offsetSec: number; // Offset inside the program where break triggers
  adPodId: string;
  maxSpots?: number; // 0/undefined = all spots in pod
  resolvedSpotIds?: string[]; // Pre-selected spots honoring separation/caps
  targetDurationSec?: number; // Optional target break duration for top-up padding
  triggered?: boolean;
}

export type ScheduleBlockSourceType = 'media' | 'series_episode' | 'playlist_item' | 'filler' | 'live';

export interface ScheduleBlock {
  id: string;
  startTime: string; // HH:MM:SS
  durationSec: number;
  title: string;
  subtitle: string;
  category: MediaCategory;
  sourceType: ScheduleBlockSourceType;
  isFixedTime: boolean;
  timingMode?: 'hard' | 'soft'; // hard = exact clock cut, soft = finish active clip gracefully
  filePath: string;
  vmixInputName: string;
  mediaId?: string;
  seriesId?: string;
  episodeIndex?: number;
  playlistId?: string;
  liveInputRef?: string;
  liveReturnMode?: 'scheduled' | 'manual';
  audioVolume?: number; // 0..100 optional per-block vMix SetVolume
  allowAdInterrupt: boolean;
  adBreaks: AdBreakCue[];
}

export interface ScheduleDay {
  id: string; // YYYY-MM-DD
  ownerId: string;
  dateKey: string;
  blocks: ScheduleBlock[];
  totalDurationSec: number;
}

export type VmixConnectionMode = 'simulator' | 'bridge' | 'direct';
export type VmixTransitionType = 'Cut' | 'Fade' | 'Merge' | 'Wipe';

export interface VmixConfig {
  id: string;
  ownerId: string;
  host: string;
  port: number;
  bridgeUrl: string;
  connectionMode: VmixConnectionMode;
  defaultTransition: VmixTransitionType;
  transitionMs: number;
  adInputNumber: number;
  overlayChannel: number;
  overlayInputNumber: number;
  enableOverlays: boolean;
  autoLoadInputs: boolean;
  autoRemovePreviousInput: boolean;
  autoRefreshDailyVideos: boolean;
  dailyRefreshTime: string; // HH:MM e.g. '21:05'
  pollIntervalMs: number;
  autoResumePrerollSec: number;
  enablePreloadPreview?: boolean;
  preloadLeadSec?: number;
  useVmixEndOfFileTrigger?: boolean;
  emergencyInputNumber?: number;
  emergencyFilePath?: string;
  autoFallbackToEmergency?: boolean;
  forceAudioOn?: boolean;
  autoStartWithWindows?: boolean;
  autoStartBroadcastOnBoot?: boolean;
}

export interface InterruptedProgramState {
  blockId: string;
  title: string;
  subtitle: string;
  filePath: string;
  vmixInputName: string;
  resolvedVmixKey?: string;
  pausedAtSec: number;
  totalDurationSec: number;
  prerollOverlapSec: number;
  adPodId: string;
  adPodName: string;
  adQueue: {
    id: string;
    title: string;
    filePath: string;
    durationSec: number;
    role: 'intro' | 'spot' | 'outro';
  }[];
  adPlaybackMode?: 'list' | 'dynamic';
  activeAdInputKey?: string;
  currentAdIndex: number;
  currentAdElapsedSec: number;
  adAnchorTimestampMs: number;
  adAnchorElapsedSec: number;
}

export interface PlayoutState {
  isRunning: boolean;
  autoFollow: boolean;
  dateKey: string;
  currentBlockId: string | null;
  elapsedSec: number;
  anchorTimestampMs: number;
  anchorElapsedSec: number;
  overlayActive: boolean;
  interruptedProgram: InterruptedProgramState | null;
  lastError: string | null;
  emergencyActive?: boolean;
  preloadedBlockId?: string | null;
}

export interface VmixCommandLog {
  id: string;
  timestamp: string;
  command: string;
  params: string;
  targetMode: VmixConnectionMode;
  ok: boolean;
  detail: string;
}

export type AsRunEventType =
  | 'PROGRAM_START'
  | 'LIVE_START'
  | 'FIXED_START'
  | 'AD_BREAK_START'
  | 'AD_SPOT_AIRED'
  | 'PROGRAM_RESUME'
  | 'OVERLAY_TOGGLE'
  | 'VMIX_SYNC'
  | 'DAILY_REFRESH'
  | 'EMERGENCY_FALLBACK';

export interface AsRunLogEntry {
  id: string;
  dateKey: string;
  timestamp: string;
  eventType: AsRunEventType;
  title: string;
  subtitle: string;
  category: MediaCategory | 'system';
  durationSec: number;
  filePath: string;
  vmixInput: string;
  notes: string;
}

export type CustomTitlePosition = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

export interface CustomOverlayTitle {
  id: string;
  badge: string;
  title: string;
  subtitle: string;
  overlayChannel: number;
  inputNumber: number;
  vmixTitleField: string;
  vmixProgramField: string;
  vmixSubtitleField?: string;
  accentColor: string;
  position: CustomTitlePosition;
  visible: boolean;
}

export interface OverlayGraphicsConfig {
  // Visual theme shared by "Estás viendo" and "A continuación"
  bgColor: string;
  accentColor: string;
  textColor: string;
  showStationBadge: boolean;
  overlayKeyMode?: 'transparent' | 'green' | 'blue';
  // "Estás viendo" overlay (Channels 1 & 2 reserved for Logo / Live Titles)
  nowPlayingOverlayChannel: number;
  nowPlayingOverlayInputNumber: number;
  nowPlayingLabel: string;
  nowPlayingCustomTitle?: string;
  nowPlayingCustomSubtitle?: string;
  nowPlayingAutoShow: boolean;
  nowPlayingDurationSec: number; // 0 = siempre visible
  nowPlayingRepeatMin: number; // 0 = solo al inicio, >0 = repetir cada N minutos
  nowPlayingVmixTitleField: string;
  nowPlayingVmixProgramField: string;
  // "A continuación" overlay
  upNextOverlayChannel: number;
  upNextOverlayInputNumber: number;
  upNextLabel: string;
  upNextCustomTitle?: string;
  upNextCustomSubtitle?: string;
  upNextCustomTime?: string;
  upNextAutoShow: boolean;
  upNextLeadSec: number; // Seconds before block end to trigger "A continuación"
  upNextDurationSec: number;
  upNextVmixTitleField: string;
  upNextVmixProgramField: string;
  upNextVmixTimeField: string;
  // Extra user-defined custom lower-thirds / titles
  customTitles?: CustomOverlayTitle[];
}

export interface GraphicsLiveSnapshot {
  stationName: string;
  isOnAir: boolean;
  isAdBreak: boolean;
  nowTitle: string;
  nowSubtitle: string;
  nowStartTime: string;
  nextTitle: string;
  nextSubtitle: string;
  nextStartTime: string;
  nowVisible: boolean;
  nextVisible: boolean;
  customTitles?: CustomOverlayTitle[];
  updatedAtMs: number;
}

export type AppSection =
  | 'master'
  | 'schedule'
  | 'generator'
  | 'graphics'
  | 'ads'
  | 'series'
  | 'playlists'
  | 'media'
  | 'asrun';


