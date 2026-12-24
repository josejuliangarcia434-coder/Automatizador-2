import { DayTemplate, MediaItem, Playlist, Series } from '../types/broadcast';

export interface CatholicPresetBundle {
  mediaItems: MediaItem[];
  seriesList: Series[];
  playlists: Playlist[];
  dayTemplates: DayTemplate[];
}

/**
 * Builds the exact regular TV broadcast schedule from the uploaded PDF:
 * "Parrilla de programación de TV — Lunes a domingo · 05:45 a 23:50"
 *
 * Includes the 4 daily Rosary mystery templates:
 * - Gozo: Lunes (0), Sábado (5)
 * - Dolor: Martes (1), Viernes (4)
 * - Gloria: Miércoles (2), Domingo (6)
 * - Luminosos: Jueves (3)
 */
export function buildCatholicSchedulePreset(ownerId: string): CatholicPresetBundle {
  const mediaItems: MediaItem[] = [
    // Liturgia de las Horas y devociones diarias
    {
      id: 'med_cat_laudes',
      ownerId,
      title: 'Laudes',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Liturgia\\Laudes.mp4',
      durationSec: 2700, // 05:45 -> 06:30
      vmixInputName: 'Laudes',
      allowAdInterrupt: false,
      isDailyReplaceable: true,
      dailyWatchFolder: 'C:\\vMixMedia\\Liturgia\\Laudes',
    },
    {
      id: 'med_cat_oficio',
      ownerId,
      title: 'Oficio de Lectura',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Liturgia\\Oficio.mp4',
      durationSec: 1800, // 06:30 -> 07:00
      vmixInputName: 'Oficio',
      allowAdInterrupt: false,
      isDailyReplaceable: true,
      dailyWatchFolder: 'C:\\vMixMedia\\Liturgia\\Oficio',
    },
    {
      id: 'med_cat_tercia',
      ownerId,
      title: 'Tercia',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Liturgia\\Tercia.mp4',
      durationSec: 900, // 09:00 -> 09:15
      vmixInputName: 'Tercia',
      allowAdInterrupt: false,
      isDailyReplaceable: true,
      dailyWatchFolder: 'C:\\vMixMedia\\Liturgia\\Tercia',
    },
    {
      id: 'med_cat_evangelio',
      ownerId,
      title: 'Evangelio del Día',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Liturgia\\Evangelio.mp4',
      durationSec: 900, // 09:15 -> 09:30
      vmixInputName: 'Evangelio',
      allowAdInterrupt: false,
      isDailyReplaceable: true,
      dailyWatchFolder: 'C:\\vMixMedia\\Liturgia\\Evangelio',
    },
    {
      id: 'med_cat_santo',
      ownerId,
      title: 'Santo del Día',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Liturgia\\Santo.mp4',
      durationSec: 1800, // 09:30 -> 10:00
      vmixInputName: 'Santo',
      allowAdInterrupt: false,
      isDailyReplaceable: true,
      dailyWatchFolder: 'C:\\vMixMedia\\Liturgia\\Santo',
    },
    {
      id: 'med_cat_angelus',
      ownerId,
      title: 'Ángelus',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Liturgia\\Angelus.mp4',
      durationSec: 159, // 12:00:00 -> 12:02:39
      vmixInputName: 'Angelus',
      allowAdInterrupt: false,
    },
    {
      id: 'med_cat_sexta',
      ownerId,
      title: 'Sexta',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Liturgia\\Sexta.mp4',
      durationSec: 1641, // 12:02:39 -> 12:30:00
      vmixInputName: 'Sexta',
      allowAdInterrupt: false,
      isDailyReplaceable: true,
      dailyWatchFolder: 'C:\\vMixMedia\\Liturgia\\Sexta',
    },
    {
      id: 'med_cat_cinco_min',
      ownerId,
      title: 'Cinco minutos con Jesús',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Liturgia\\Cinco_Minutos_Con_Jesus.mp4',
      durationSec: 300, // 12:30
      vmixInputName: 'Cinco_Minutos',
      allowAdInterrupt: false,
      isDailyReplaceable: true,
    },
    {
      id: 'med_cat_nona',
      ownerId,
      title: 'Nona',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Liturgia\\Nona.mp4',
      durationSec: 900, // 15:00 -> 15:15
      vmixInputName: 'Nona',
      allowAdInterrupt: false,
      isDailyReplaceable: true,
      dailyWatchFolder: 'C:\\vMixMedia\\Liturgia\\Nona',
    },
    {
      id: 'med_cat_coronilla',
      ownerId,
      title: 'Coronilla de la Divina Misericordia',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Liturgia\\Coronilla.mp4',
      durationSec: 1500, // 15:15 (hora por confirmar según PDF)
      vmixInputName: 'Coronilla',
      allowAdInterrupt: false,
    },
    {
      id: 'med_cat_visperas',
      ownerId,
      title: 'Vísperas',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Liturgia\\Visperas.mp4',
      durationSec: 900, // 17:45 -> 18:00
      vmixInputName: 'Visperas',
      allowAdInterrupt: false,
      isDailyReplaceable: true,
      dailyWatchFolder: 'C:\\vMixMedia\\Liturgia\\Visperas',
    },
    {
      id: 'med_cat_completas',
      ownerId,
      title: 'Completas',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Liturgia\\Completas.mp4',
      durationSec: 1800, // 21:00 -> 21:30
      vmixInputName: 'Completas',
      allowAdInterrupt: false,
      isDailyReplaceable: true,
      dailyWatchFolder: 'C:\\vMixMedia\\Liturgia\\Completas',
    },

    // Rosario infantil (4 misterios)
    {
      id: 'med_cat_rosario_inf_gozo',
      ownerId,
      title: 'Rosario infantil — Gozo',
      category: 'program',
      categoryLabel: 'Infantil',
      filePath: 'C:\\vMixMedia\\Rosarios\\Infantil_Gozo.mp4',
      durationSec: 1800,
      vmixInputName: 'Rosario_Infantil',
      allowAdInterrupt: false,
    },
    {
      id: 'med_cat_rosario_inf_dolor',
      ownerId,
      title: 'Rosario infantil — Dolor',
      category: 'program',
      categoryLabel: 'Infantil',
      filePath: 'C:\\vMixMedia\\Rosarios\\Infantil_Dolor.mp4',
      durationSec: 1800,
      vmixInputName: 'Rosario_Infantil',
      allowAdInterrupt: false,
    },
    {
      id: 'med_cat_rosario_inf_gloria',
      ownerId,
      title: 'Rosario infantil — Gloria',
      category: 'program',
      categoryLabel: 'Infantil',
      filePath: 'C:\\vMixMedia\\Rosarios\\Infantil_Gloria.mp4',
      durationSec: 1800,
      vmixInputName: 'Rosario_Infantil',
      allowAdInterrupt: false,
    },
    {
      id: 'med_cat_rosario_inf_luminosos',
      ownerId,
      title: 'Rosario infantil — Luminosos',
      category: 'program',
      categoryLabel: 'Infantil',
      filePath: 'C:\\vMixMedia\\Rosarios\\Infantil_Luminosos.mp4',
      durationSec: 1800,
      vmixInputName: 'Rosario_Infantil',
      allowAdInterrupt: false,
    },

    // Rosario para adultos (4 misterios)
    {
      id: 'med_cat_rosario_ad_gozo',
      ownerId,
      title: 'Rosario para adultos — Gozo',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Rosarios\\Adultos_Gozo.mp4',
      durationSec: 1800,
      vmixInputName: 'Rosario_Adultos',
      allowAdInterrupt: false,
    },
    {
      id: 'med_cat_rosario_ad_dolor',
      ownerId,
      title: 'Rosario para adultos — Dolor',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Rosarios\\Adultos_Dolor.mp4',
      durationSec: 1800,
      vmixInputName: 'Rosario_Adultos',
      allowAdInterrupt: false,
    },
    {
      id: 'med_cat_rosario_ad_gloria',
      ownerId,
      title: 'Rosario para adultos — Gloria',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Rosarios\\Adultos_Gloria.mp4',
      durationSec: 1800,
      vmixInputName: 'Rosario_Adultos',
      allowAdInterrupt: false,
    },
    {
      id: 'med_cat_rosario_ad_luminosos',
      ownerId,
      title: 'Rosario para adultos — Luminosos',
      category: 'program',
      categoryLabel: 'Liturgia de las Horas',
      filePath: 'C:\\vMixMedia\\Rosarios\\Adultos_Luminosos.mp4',
      durationSec: 1800,
      vmixInputName: 'Rosario_Adultos',
      allowAdInterrupt: false,
    },

    // Prédicas (Salvador Gómez y Arturo Cornejo)
    {
      id: 'med_cat_salvador_gomez',
      ownerId,
      title: 'Salvador Gómez',
      category: 'program',
      categoryLabel: 'Prédicas',
      filePath: 'C:\\vMixMedia\\Predicas\\Salvador_Gomez.mp4',
      durationSec: 3600,
      vmixInputName: 'Predicas',
      allowAdInterrupt: true,
    },
    {
      id: 'med_cat_arturo_cornejo',
      ownerId,
      title: 'Arturo Cornejo',
      category: 'program',
      categoryLabel: 'Prédicas',
      filePath: 'C:\\vMixMedia\\Predicas\\Arturo_Cornejo.mp4',
      durationSec: 3600,
      vmixInputName: 'Predicas',
      allowAdInterrupt: true,
    },

    // Películas nocturnas (21:30 a 23:50)
    {
      id: 'med_cat_peli_1',
      ownerId,
      title: 'Película Católica Estelar 1',
      category: 'movie',
      categoryLabel: 'Películas',
      filePath: 'C:\\vMixMedia\\Peliculas\\Pelicula_Estelar_1.mp4',
      durationSec: 7200,
      vmixInputName: 'Peliculas',
      allowAdInterrupt: true,
    },
    {
      id: 'med_cat_peli_2',
      ownerId,
      title: 'Película Católica Estelar 2',
      category: 'movie',
      categoryLabel: 'Películas',
      filePath: 'C:\\vMixMedia\\Peliculas\\Pelicula_Estelar_2.mp4',
      durationSec: 6900,
      vmixInputName: 'Peliculas',
      allowAdInterrupt: true,
    },

    // Relleno institucional
    {
      id: 'med_cat_relleno_id',
      ownerId,
      title: 'Cortinilla / Música de Relleno',
      category: 'bumper',
      categoryLabel: 'Relleno',
      filePath: 'C:\\vMixMedia\\Relleno\\Cortinilla_Canal.mp4',
      durationSec: 180,
      vmixInputName: 'Relleno',
      allowAdInterrupt: false,
    },
  ];

  const seriesList: Series[] = [
    {
      id: 'ser_cat_infantil',
      ownerId,
      title: 'Serie infantil',
      synopsis: 'Programación infantil diaria a las 07:30 con avance automático de episodios.',
      airDays: [0, 1, 2, 3, 4, 5, 6],
      nextEpisodeIndex: 0,
      episodes: [
        {
          id: 'ep_inf_1',
          season: 1,
          episodeNumber: 1,
          title: 'Capítulo 1 (Reemplazar con tu archivo)',
          filePath: 'C:\\vMixMedia\\Infantil\\Serie_Infantil_E01.mp4',
          durationSec: 1800,
          vmixInputName: 'Serie_Infantil',
        },
        {
          id: 'ep_inf_2',
          season: 1,
          episodeNumber: 2,
          title: 'Capítulo 2 (Reemplazar con tu archivo)',
          filePath: 'C:\\vMixMedia\\Infantil\\Serie_Infantil_E02.mp4',
          durationSec: 1800,
          vmixInputName: 'Serie_Infantil',
        },
      ],
    },
    {
      id: 'ser_cat_the_chosen',
      ownerId,
      title: 'The Chosen',
      synopsis: 'Emisión diaria de The Chosen a las 20:00 con avance automático de capítulos.',
      airDays: [0, 1, 2, 3, 4, 5, 6],
      nextEpisodeIndex: 0,
      episodes: [
        {
          id: 'ep_tc_1',
          season: 1,
          episodeNumber: 1,
          title: 'Te he llamado por tu nombre',
          filePath: 'C:\\vMixMedia\\Series\\TheChosen\\S01E01.mp4',
          durationSec: 3300,
          vmixInputName: 'The_Chosen',
        },
        {
          id: 'ep_tc_2',
          season: 1,
          episodeNumber: 2,
          title: 'Shabbat',
          filePath: 'C:\\vMixMedia\\Series\\TheChosen\\S01E02.mp4',
          durationSec: 2520,
          vmixInputName: 'The_Chosen',
        },
        {
          id: 'ep_tc_3',
          season: 1,
          episodeNumber: 3,
          title: 'Jesús ama a los niños',
          filePath: 'C:\\vMixMedia\\Series\\TheChosen\\S01E03.mp4',
          durationSec: 1920,
          vmixInputName: 'The_Chosen',
        },
      ],
    },
  ];

  const playlists: Playlist[] = [
    {
      id: 'pl_cat_solo_peliculas',
      ownerId,
      name: 'Solo películas (21:30–23:50)',
      mode: 'sequential',
      mediaIds: ['med_cat_peli_1', 'med_cat_peli_2'],
      targetSlotStart: '21:30',
      targetSlotEnd: '23:50',
      cutMode: 'finish_current',
    },
    {
      id: 'pl_cat_relleno',
      ownerId,
      name: 'Relleno del Canal',
      mode: 'shuffle',
      mediaIds: ['med_cat_relleno_id'],
      targetSlotStart: '05:45',
      targetSlotEnd: '23:50',
      cutMode: 'hard_cut',
      isFillerOnly: true,
    },
  ];

  const buildDaySlots = (rosarioInfId: string, rosarioAdId: string) => [
    {
      id: 'sl_cat_laudes',
      startTime: '05:45',
      endTime: '06:30',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_laudes',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_oficio',
      startTime: '06:30',
      endTime: '07:00',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_oficio',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_rosario_inf',
      startTime: '07:00',
      endTime: '07:30',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: rosarioInfId,
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_serie_inf',
      startTime: '07:30',
      endTime: '08:00',
      type: 'series' as const,
      isFixedTime: true,
      refId: 'ser_cat_infantil',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_salvador_am',
      startTime: '08:00',
      endTime: '09:00',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_salvador_gomez',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_tercia',
      startTime: '09:00',
      endTime: '09:15',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_tercia',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_evangelio',
      startTime: '09:15',
      endTime: '09:30',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_evangelio',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_santo',
      startTime: '09:30',
      endTime: '10:00',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_santo',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_arturo_am',
      startTime: '10:00',
      endTime: '11:00',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_arturo_cornejo',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_angelus',
      startTime: '12:00',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_angelus',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_sexta',
      startTime: '12:02:39',
      endTime: '12:30',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_sexta',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_cinco_min',
      startTime: '12:30',
      endTime: '12:35',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_cinco_min',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_nona',
      startTime: '15:00',
      endTime: '15:15',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_nona',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_coronilla',
      startTime: '15:15',
      endTime: '15:40',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_coronilla',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_salvador_pm',
      startTime: '16:00',
      endTime: '17:00',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_salvador_gomez',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_visperas',
      startTime: '17:45',
      endTime: '18:00',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_visperas',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_rosario_ad',
      startTime: '18:00',
      endTime: '18:30',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: rosarioAdId,
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_arturo_pm',
      startTime: '18:30',
      endTime: '19:30',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_arturo_cornejo',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_the_chosen',
      startTime: '20:00',
      endTime: '21:00',
      type: 'series' as const,
      isFixedTime: true,
      refId: 'ser_cat_the_chosen',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_completas',
      startTime: '21:00',
      endTime: '21:30',
      type: 'fixed_media' as const,
      isFixedTime: true,
      refId: 'med_cat_completas',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
    {
      id: 'sl_cat_solo_peliculas',
      startTime: '21:30',
      endTime: '23:50',
      type: 'playlist_rotate' as const,
      isFixedTime: true,
      refId: 'pl_cat_solo_peliculas',
      adPodId: '',
      adBreakIntervalMin: 0,
    },
  ];

  const dayTemplates: DayTemplate[] = [
    {
      id: 'tpl_cat_gozo',
      ownerId,
      name: 'Parrilla Regular · Gozo (Lun/Sáb)',
      daysOfWeek: [0, 5],
      autoFillPlaylistId: 'pl_cat_relleno',
      adWindows: [],
      slots: buildDaySlots('med_cat_rosario_inf_gozo', 'med_cat_rosario_ad_gozo').map((s) => ({
        ...s,
        id: `${s.id}_gozo`,
      })),
    },
    {
      id: 'tpl_cat_dolor',
      ownerId,
      name: 'Parrilla Regular · Dolor (Mar/Vie)',
      daysOfWeek: [1, 4],
      autoFillPlaylistId: 'pl_cat_relleno',
      adWindows: [],
      slots: buildDaySlots('med_cat_rosario_inf_dolor', 'med_cat_rosario_ad_dolor').map((s) => ({
        ...s,
        id: `${s.id}_dolor`,
      })),
    },
    {
      id: 'tpl_cat_gloria',
      ownerId,
      name: 'Parrilla Regular · Gloria (Mié/Dom)',
      daysOfWeek: [2, 6],
      autoFillPlaylistId: 'pl_cat_relleno',
      adWindows: [],
      slots: buildDaySlots('med_cat_rosario_inf_gloria', 'med_cat_rosario_ad_gloria').map((s) => ({
        ...s,
        id: `${s.id}_gloria`,
      })),
    },
    {
      id: 'tpl_cat_luminosos',
      ownerId,
      name: 'Parrilla Regular · Luminosos (Jue)',
      daysOfWeek: [3],
      autoFillPlaylistId: 'pl_cat_relleno',
      adWindows: [],
      slots: buildDaySlots('med_cat_rosario_inf_luminosos', 'med_cat_rosario_ad_luminosos').map(
        (s) => ({
          ...s,
          id: `${s.id}_lum`,
        })
      ),
    },
  ];

  return {
    mediaItems,
    seriesList,
    playlists,
    dayTemplates,
  };
}

export interface UnifiedCatholicPresetResult {
  template: DayTemplate;
  newMediaItems: MediaItem[];
  newSeriesList: Series[];
  newPlaylists: Playlist[];
  matchedCount: number;
  createdCount: number;
  unmatchedLabels: string[];
}

function normText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

/**
 * Builds ONE single unified template ("Parrilla Regular · Única") using per-slot daysOfWeek
 * for Gozo (Lun/Sáb), Dolor (Mar/Vie), Gloria (Mié/Dom), and Luminosos (Jue).
 *
 * By default (`createMissingPlaceholders = false`), it NEVER creates new media items,
 * series, playlists, or folders — it only links matching items already in the user's library.
 */
export function buildUnifiedCatholicTemplate(params: {
  ownerId: string;
  mediaItems: MediaItem[];
  seriesList: Series[];
  playlists: Playlist[];
  createMissingPlaceholders?: boolean;
  referenceOnly?: boolean;
}): UnifiedCatholicPresetResult {
  const {
    ownerId,
    mediaItems,
    seriesList,
    playlists,
    referenceOnly = false,
  } = params;
  const createMissingPlaceholders = referenceOnly ? false : Boolean(params.createMissingPlaceholders);

  const base = buildCatholicSchedulePreset(ownerId);
  const newMediaItems: MediaItem[] = [];
  const newSeriesList: Series[] = [];
  const newPlaylists: Playlist[] = [];
  const unmatchedLabels: string[] = [];
  let matchedCount = 0;

  const nonEmptySeries = seriesList.filter((s) => s.episodes.length > 0);
  const nonEmptyPlaylists = playlists.filter((p) => p.mediaIds.length > 0);

  const findExistingMedia = (placeholder: MediaItem, keywords: string[]): MediaItem | undefined => {
    const exactId = mediaItems.find((m) => m.id === placeholder.id);
    if (exactId) return exactId;
    const normTitle = normText(placeholder.title);
    const exactTitle = mediaItems.find((m) => normText(m.title) === normTitle);
    if (exactTitle) return exactTitle;
    return mediaItems.find((m) => {
      const hay = `${normText(m.title)} ${normText(m.filePath)}`;
      return keywords.every((kw) => hay.includes(normText(kw)));
    });
  };

  const findExistingSeries = (placeholder: Series, keywords: string[]): Series | undefined => {
    const exactId = nonEmptySeries.find((s) => s.id === placeholder.id);
    if (exactId) return exactId;
    const normTitle = normText(placeholder.title);
    const exactTitle = nonEmptySeries.find((s) => normText(s.title) === normTitle);
    if (exactTitle) return exactTitle;
    return nonEmptySeries.find((s) => {
      const hay = normText(s.title);
      return keywords.every((kw) => hay.includes(normText(kw)));
    });
  };

  const findExistingPlaylist = (
    placeholder: Playlist,
    keywords: string[],
    preferFiller = false
  ): Playlist | undefined => {
    const exactId = nonEmptyPlaylists.find((p) => p.id === placeholder.id);
    if (exactId) return exactId;
    if (preferFiller) {
      const filler = nonEmptyPlaylists.find((p) => p.isFillerOnly);
      if (filler) return filler;
    }
    const normName = normText(placeholder.name);
    const exactName = nonEmptyPlaylists.find((p) => normText(p.name) === normName);
    if (exactName) return exactName;
    return nonEmptyPlaylists.find((p) => {
      const hay = normText(p.name);
      return keywords.some((kw) => hay.includes(normText(kw)));
    });
  };

  const ensuredMediaMap = new Map<string, string>();
  const resolveMediaRef = (id: string, keywords: string[], label: string): string => {
    const placeholder = base.mediaItems.find((m) => m.id === id);
    if (!placeholder) return '';
    const existing = findExistingMedia(placeholder, keywords);
    if (existing) {
      matchedCount++;
      return existing.id;
    }
    if (!createMissingPlaceholders) {
      unmatchedLabels.push(label);
      return '';
    }
    if (!ensuredMediaMap.has(placeholder.id)) {
      newMediaItems.push(placeholder);
      ensuredMediaMap.set(placeholder.id, placeholder.id);
    }
    return placeholder.id;
  };

  const resolveSeriesRef = (id: string, keywords: string[], label: string): string => {
    const placeholder = base.seriesList.find((s) => s.id === id);
    if (!placeholder) return '';
    const existing = findExistingSeries(placeholder, keywords);
    if (existing) {
      matchedCount++;
      return existing.id;
    }
    if (!createMissingPlaceholders) {
      unmatchedLabels.push(label);
      return '';
    }
    if (!newSeriesList.some((s) => s.id === placeholder.id)) {
      newSeriesList.push(placeholder);
    }
    return placeholder.id;
  };

  const resolvePlaylistRef = (
    id: string,
    keywords: string[],
    label: string,
    preferFiller = false
  ): string => {
    const placeholder = base.playlists.find((p) => p.id === id);
    if (!placeholder) return '';
    const existing = findExistingPlaylist(placeholder, keywords, preferFiller);
    if (existing) {
      if (!preferFiller) matchedCount++;
      return existing.id;
    }
    if (!createMissingPlaceholders) {
      if (!preferFiller) unmatchedLabels.push(label);
      return '';
    }
    if (!newPlaylists.some((p) => p.id === placeholder.id)) {
      // Ensure referenced placeholder media exist too when creating missing placeholders
      placeholder.mediaIds.forEach((mid) => {
        const pm = base.mediaItems.find((m) => m.id === mid);
        if (pm && !mediaItems.some((m) => m.id === pm.id) && !ensuredMediaMap.has(pm.id)) {
          newMediaItems.push(pm);
          ensuredMediaMap.set(pm.id, pm.id);
        }
      });
      newPlaylists.push(placeholder);
    }
    return placeholder.id;
  };

  type SlotSpec = {
    id: string;
    startTime: string;
    endTime?: string;
    type: 'fixed_media' | 'series' | 'playlist_rotate';
    refPlaceholderId: string;
    keywords: string[];
    label: string;
    daysOfWeek?: number[];
  };

  const specs: SlotSpec[] = [
    { id: 'sl_uni_laudes', startTime: '05:45', endTime: '06:30', type: 'fixed_media', refPlaceholderId: 'med_cat_laudes', keywords: ['laudes'], label: 'Laudes (05:45)' },
    { id: 'sl_uni_oficio', startTime: '06:30', endTime: '07:00', type: 'fixed_media', refPlaceholderId: 'med_cat_oficio', keywords: ['oficio'], label: 'Oficio de Lectura (06:30)' },
    { id: 'sl_uni_ros_inf_gozo', startTime: '07:00', endTime: '07:30', type: 'fixed_media', refPlaceholderId: 'med_cat_rosario_inf_gozo', keywords: ['infantil', 'gozo'], label: 'Rosario infantil — Gozo (Lun/Sáb)', daysOfWeek: [0, 5] },
    { id: 'sl_uni_ros_inf_dolor', startTime: '07:00', endTime: '07:30', type: 'fixed_media', refPlaceholderId: 'med_cat_rosario_inf_dolor', keywords: ['infantil', 'dolor'], label: 'Rosario infantil — Dolor (Mar/Vie)', daysOfWeek: [1, 4] },
    { id: 'sl_uni_ros_inf_gloria', startTime: '07:00', endTime: '07:30', type: 'fixed_media', refPlaceholderId: 'med_cat_rosario_inf_gloria', keywords: ['infantil', 'gloria'], label: 'Rosario infantil — Gloria (Mié/Dom)', daysOfWeek: [2, 6] },
    { id: 'sl_uni_ros_inf_lum', startTime: '07:00', endTime: '07:30', type: 'fixed_media', refPlaceholderId: 'med_cat_rosario_inf_luminosos', keywords: ['infantil', 'luminos'], label: 'Rosario infantil — Luminosos (Jue)', daysOfWeek: [3] },
    { id: 'sl_uni_serie_inf', startTime: '07:30', endTime: '08:00', type: 'series', refPlaceholderId: 'ser_cat_infantil', keywords: ['infantil'], label: 'Serie infantil (07:30)' },
    { id: 'sl_uni_salvador_am', startTime: '08:00', endTime: '09:00', type: 'fixed_media', refPlaceholderId: 'med_cat_salvador_gomez', keywords: ['salvador'], label: 'Salvador Gómez (08:00)' },
    { id: 'sl_uni_tercia', startTime: '09:00', endTime: '09:15', type: 'fixed_media', refPlaceholderId: 'med_cat_tercia', keywords: ['tercia'], label: 'Tercia (09:00)' },
    { id: 'sl_uni_evangelio', startTime: '09:15', endTime: '09:30', type: 'fixed_media', refPlaceholderId: 'med_cat_evangelio', keywords: ['evangelio'], label: 'Evangelio del Día (09:15)' },
    { id: 'sl_uni_santo', startTime: '09:30', endTime: '10:00', type: 'fixed_media', refPlaceholderId: 'med_cat_santo', keywords: ['santo'], label: 'Santo del Día (09:30)' },
    { id: 'sl_uni_arturo_am', startTime: '10:00', endTime: '11:00', type: 'fixed_media', refPlaceholderId: 'med_cat_arturo_cornejo', keywords: ['arturo', 'cornejo'], label: 'Arturo Cornejo (10:00)' },
    { id: 'sl_uni_angelus', startTime: '12:00', type: 'fixed_media', refPlaceholderId: 'med_cat_angelus', keywords: ['angelus'], label: 'Ángelus (12:00)' },
    { id: 'sl_uni_sexta', startTime: '12:02:39', endTime: '12:30', type: 'fixed_media', refPlaceholderId: 'med_cat_sexta', keywords: ['sexta'], label: 'Sexta (12:02:39)' },
    { id: 'sl_uni_cinco_min', startTime: '12:30', endTime: '12:35', type: 'fixed_media', refPlaceholderId: 'med_cat_cinco_min', keywords: ['cinco', 'jesus'], label: 'Cinco minutos con Jesús (12:30)' },
    { id: 'sl_uni_nona', startTime: '15:00', endTime: '15:15', type: 'fixed_media', refPlaceholderId: 'med_cat_nona', keywords: ['nona'], label: 'Nona (15:00)' },
    { id: 'sl_uni_coronilla', startTime: '15:15', endTime: '15:40', type: 'fixed_media', refPlaceholderId: 'med_cat_coronilla', keywords: ['coronilla'], label: 'Coronilla (15:15)' },
    { id: 'sl_uni_salvador_pm', startTime: '16:00', endTime: '17:00', type: 'fixed_media', refPlaceholderId: 'med_cat_salvador_gomez', keywords: ['salvador'], label: 'Salvador Gómez (16:00)' },
    { id: 'sl_uni_visperas', startTime: '17:45', endTime: '18:00', type: 'fixed_media', refPlaceholderId: 'med_cat_visperas', keywords: ['visperas'], label: 'Vísperas (17:45)' },
    { id: 'sl_uni_ros_ad_gozo', startTime: '18:00', endTime: '18:30', type: 'fixed_media', refPlaceholderId: 'med_cat_rosario_ad_gozo', keywords: ['adultos', 'gozo'], label: 'Rosario adultos — Gozo (Lun/Sáb)', daysOfWeek: [0, 5] },
    { id: 'sl_uni_ros_ad_dolor', startTime: '18:00', endTime: '18:30', type: 'fixed_media', refPlaceholderId: 'med_cat_rosario_ad_dolor', keywords: ['adultos', 'dolor'], label: 'Rosario adultos — Dolor (Mar/Vie)', daysOfWeek: [1, 4] },
    { id: 'sl_uni_ros_ad_gloria', startTime: '18:00', endTime: '18:30', type: 'fixed_media', refPlaceholderId: 'med_cat_rosario_ad_gloria', keywords: ['adultos', 'gloria'], label: 'Rosario adultos — Gloria (Mié/Dom)', daysOfWeek: [2, 6] },
    { id: 'sl_uni_ros_ad_lum', startTime: '18:00', endTime: '18:30', type: 'fixed_media', refPlaceholderId: 'med_cat_rosario_ad_luminosos', keywords: ['adultos', 'luminos'], label: 'Rosario adultos — Luminosos (Jue)', daysOfWeek: [3] },
    { id: 'sl_uni_arturo_pm', startTime: '18:30', endTime: '19:30', type: 'fixed_media', refPlaceholderId: 'med_cat_arturo_cornejo', keywords: ['arturo', 'cornejo'], label: 'Arturo Cornejo (18:30)' },
    { id: 'sl_uni_the_chosen', startTime: '20:00', endTime: '21:00', type: 'series', refPlaceholderId: 'ser_cat_the_chosen', keywords: ['chosen'], label: 'The Chosen (20:00)' },
    { id: 'sl_uni_completas', startTime: '21:00', endTime: '21:30', type: 'fixed_media', refPlaceholderId: 'med_cat_completas', keywords: ['completas'], label: 'Completas (21:00)' },
    { id: 'sl_uni_peliculas', startTime: '21:30', endTime: '23:50', type: 'playlist_rotate', refPlaceholderId: 'pl_cat_solo_peliculas', keywords: ['pelicula', 'cine'], label: 'Solo películas (21:30–23:50)' },
  ];

  const slots: DayTemplate['slots'] = [];
  for (const spec of specs) {
    let refId = '';
    if (referenceOnly) {
      unmatchedLabels.push(spec.label);
    } else if (spec.type === 'fixed_media') {
      refId = resolveMediaRef(spec.refPlaceholderId, spec.keywords, spec.label);
    } else if (spec.type === 'series') {
      refId = resolveSeriesRef(spec.refPlaceholderId, spec.keywords, spec.label);
    } else {
      refId = resolvePlaylistRef(spec.refPlaceholderId, spec.keywords, spec.label, false);
    }
    slots.push({
      id: spec.id,
      startTime: spec.startTime,
      ...(spec.endTime ? { endTime: spec.endTime } : {}),
      type: spec.type,
      isFixedTime: true,
      refId,
      guideLabel: spec.label,
      adPodId: '',
      adBreakIntervalMin: 0,
      ...(spec.daysOfWeek ? { daysOfWeek: spec.daysOfWeek } : {}),
    });
  }

  const autoFillPlaylistId = referenceOnly
    ? ''
    : resolvePlaylistRef(
        'pl_cat_relleno',
        ['relleno', 'cortinilla', 'bumper'],
        'Relleno',
        true
      );

  const template: DayTemplate = {
    id: 'tpl_cat_unica',
    ownerId,
    name: referenceOnly
      ? 'Guía Parrilla Regular (05:45–23:50)'
      : 'Parrilla Regular · Única (05:45–23:50)',
    daysOfWeek: [0, 1, 2, 3, 4, 5, 6],
    autoFillPlaylistId,
    adWindows: [],
    slots,
  };

  return {
    template,
    newMediaItems,
    newSeriesList,
    newPlaylists,
    matchedCount,
    createdCount: newMediaItems.length + newSeriesList.length + newPlaylists.length,
    unmatchedLabels,
  };
}

