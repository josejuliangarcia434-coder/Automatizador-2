import React, { useRef, useState } from 'react';
import {
  ArrowUpDown,
  Clapperboard,
  FolderOpen,
  Layers,
  Plus,
  Scissors,
  SkipForward,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  getEffectiveTrimmedDuration,
  getEpisodeTrim,
  getEpisodeTrimKey,
  setMediaTrim,
} from '../utils/v3WorkspacePrefs';
import { Series, SeriesEpisode } from '../types/broadcast';
import { sortSeriesEpisodes } from '../utils/seriesOrder';
import {
  isElectronDesktop,
  parseEpisodeMetadata,
  scanBrowserFolderFiles,
  scanDesktopFolderWithMeta,
  scanFromBrowserFileList,
  scanFromDesktopDialog,
  ScannedMediaFile,
} from '../utils/localMediaScanner';
import {
  DAY_NAMES_SHORT,
  formatDurationCompact,
  generateId,
  secondsToTimecode,
} from '../utils/timecode';

interface SeriesManagerViewProps {
  seriesList: Series[];
  ownerId: string;
  onSaveSeries: (series: Series, isNew: boolean) => Promise<void>;
  onAdvanceEpisode: (seriesId: string, nextIdx: number) => Promise<void>;
  onDeleteSeries: (seriesId: string) => Promise<void>;
  onOperationalPrefsChanged?: () => void;
}

type CatalogNamingMode = 'prefix_with_original' | 'prefix_only' | 'keep_original' | 'detect_te';

const MAX_SERIES_EPISODES = 400;

export const SeriesManagerView: React.FC<SeriesManagerViewProps> = ({
  seriesList,
  ownerId,
  onSaveSeries,
  onAdvanceEpisode,
  onDeleteSeries,
  onOperationalPrefsChanged,
}) => {
  const [selectedId, setSelectedId] = useState<string>(seriesList[0]?.id || '');
  const [confirmDeleteSeriesId, setConfirmDeleteSeriesId] = useState<string | null>(null);
  const [showNewModal, setShowNewModal] = useState(false);
  const [showCatalogPanel, setShowCatalogPanel] = useState(false);
  const [showRecatalogBar, setShowRecatalogBar] = useState(false);
  const [trimTargetEp, setTrimTargetEp] = useState<SeriesEpisode | null>(null);
  const [trimInSec, setTrimInSec] = useState(0);
  const [trimOutSec, setTrimOutSec] = useState(0);
  const [trimRevision, setTrimRevision] = useState(0);

  const [newTitle, setNewTitle] = useState('');
  const [newSynopsis, setNewSynopsis] = useState('');
  const [newAirDays] = useState<number[]>([0, 1, 2, 3, 4]);

  // Folder-to-Series batch cataloger state (e.g. 200 preacher videos)
  const [catSeriesTitle, setCatSeriesTitle] = useState('');
  const [catPrefix, setCatPrefix] = useState('Prédica');
  const [catNamingMode, setCatNamingMode] = useState<CatalogNamingMode>('prefix_with_original');
  const [catEpisodesPerSeason, setCatEpisodesPerSeason] = useState<number>(0); // 0 = all in T1
  const [catAirDays, setCatAirDays] = useState<number[]>([0, 1, 2, 3, 4, 5, 6]);
  const [catInputName, setCatInputName] = useState('Auto');
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogFeedback, setCatalogFeedback] = useState<string | null>(null);
  const catalogFolderInputRef = useRef<HTMLInputElement | null>(null);

  // Add Episode Form
  const [epSeason, setEpSeason] = useState(1);
  const [epNumber, setEpNumber] = useState(1);
  const [epTitle, setEpTitle] = useState('');
  const [epPath, setEpPath] = useState('C:\\vMixMedia\\Series\\');
  const [epDurationMin, setEpDurationMin] = useState(42);
  const [epInput, setEpInput] = useState('Serie_A');
  const [importingEps, setImportingEps] = useState(false);
  const epFileInputRef = useRef<HTMLInputElement | null>(null);
  const epFolderInputRef = useRef<HTMLInputElement | null>(null);
  const inDesktop = isElectronDesktop();

  const selectedSeries = seriesList.find((s) => s.id === selectedId) || seriesList[0] || null;

  const formatCatalogedEpisodes = (
    items: { title: string; filePath: string; durationSec: number }[],
    totalOffset = 0
  ): SeriesEpisode[] => {
    const cleanPrefix = catPrefix.trim() || 'Capítulo';
    const perSeason = catEpisodesPerSeason > 0 ? catEpisodesPerSeason : 0;
    const padWidth = items.length + totalOffset >= 100 ? 3 : 2;

    return items.slice(0, MAX_SERIES_EPISODES).map((item, idx) => {
      const seqNum = totalOffset + idx + 1;
      const numLabel = String(seqNum).padStart(padWidth, '0');
      const parsed = parseEpisodeMetadata(item.title, seqNum - 1);

      let season = 1;
      let episodeNumber = seqNum;

      if (catNamingMode === 'detect_te') {
        season = parsed.season;
        episodeNumber = parsed.episodeNumber;
      } else if (perSeason > 0) {
        season = Math.floor((seqNum - 1) / perSeason) + 1;
        episodeNumber = ((seqNum - 1) % perSeason) + 1;
      }

      let title = item.title;
      if (catNamingMode === 'prefix_with_original') {
        title = `${cleanPrefix} ${numLabel} · ${item.title}`;
      } else if (catNamingMode === 'prefix_only') {
        title = `${cleanPrefix} ${numLabel}`;
      } else if (catNamingMode === 'detect_te') {
        title = parsed.title || item.title;
      }

      return {
        id: generateId('ep'),
        season,
        episodeNumber,
        title: title.slice(0, 120),
        filePath: item.filePath,
        durationSec: Math.max(5, Math.round(item.durationSec)),
        vmixInputName: catInputName.trim() || 'Auto',
      };
    });
  };

  const createSeriesFromFolderResult = async (
    folderName: string,
    scanned: ScannedMediaFile[]
  ) => {
    if (scanned.length === 0) return;
    const title = (catSeriesTitle.trim() || folderName || 'Colección en Serie').slice(0, 120);
    const sorted = [...scanned].sort((a, b) =>
      a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
    );
    const episodes = sortSeriesEpisodes(formatCatalogedEpisodes(sorted, 0));

    const created: Series = {
      id: generateId('ser'),
      ownerId,
      title,
      synopsis: `Carpeta "${folderName}" catalogada (${episodes.length} capítulos)`,
      airDays: catAirDays.length > 0 ? catAirDays : [0, 1, 2, 3, 4, 5, 6],
      nextEpisodeIndex: 0,
      episodes,
    };

    await onSaveSeries(created, true);
    setSelectedId(created.id);
    setShowCatalogPanel(false);
    setCatalogFeedback(
      `Serie "${created.title}" catalogada con ${episodes.length} capítulos listos para emisión diaria.`
    );
  };

  const handleCatalogFolderClick = async () => {
    setCatalogFeedback(null);
    if (inDesktop) {
      setCatalogBusy(true);
      try {
        const res = await scanDesktopFolderWithMeta();
        if (res && res.files.length > 0) {
          await createSeriesFromFolderResult(res.folderName, res.files);
        }
      } finally {
        setCatalogBusy(false);
      }
      return;
    }
    catalogFolderInputRef.current?.click();
  };

  const handleCatalogBrowserFolderChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setCatalogBusy(true);
    try {
      const res = await scanBrowserFolderFiles(files, 'C:\\vMixMedia\\Series\\');
      if (res && res.files.length > 0) {
        await createSeriesFromFolderResult(res.folderName, res.files);
      }
    } finally {
      setCatalogBusy(false);
      e.target.value = '';
    }
  };

  const handleRecatalogExistingSeries = async () => {
    if (!selectedSeries || selectedSeries.episodes.length === 0) return;
    const perSeason = catEpisodesPerSeason > 0 ? catEpisodesPerSeason : 0;
    const cleanPrefix = catPrefix.trim() || 'Capítulo';
    const padWidth = selectedSeries.episodes.length >= 100 ? 3 : 2;

    const updatedEps: SeriesEpisode[] = selectedSeries.episodes.map((ep, idx) => {
      const seqNum = idx + 1;
      const numLabel = String(seqNum).padStart(padWidth, '0');
      const strippedOriginal = ep.title
        .replace(/^[^·]+ \d{2,3}\s*·\s*/i, '')
        .trim() || ep.title;

      let season = 1;
      let episodeNumber = seqNum;
      if (perSeason > 0) {
        season = Math.floor(idx / perSeason) + 1;
        episodeNumber = (idx % perSeason) + 1;
      }

      let nextTitle = strippedOriginal;
      if (catNamingMode === 'prefix_with_original') {
        nextTitle = `${cleanPrefix} ${numLabel} · ${strippedOriginal}`;
      } else if (catNamingMode === 'prefix_only') {
        nextTitle = `${cleanPrefix} ${numLabel}`;
      }

      return {
        ...ep,
        season,
        episodeNumber,
        title: nextTitle.slice(0, 120),
      };
    });

    await onSaveSeries(
      {
        ...selectedSeries,
        episodes: updatedEps,
      },
      false
    );
    setShowRecatalogBar(false);
    setCatalogFeedback(
      `Se recatalogaron ${updatedEps.length} capítulos de "${selectedSeries.title}".`
    );
  };

  const appendScannedEpisodes = async (
    scanned: { title: string; filePath: string; durationSec: number; season?: number; episodeNumber?: number }[]
  ) => {
    if (!selectedSeries || scanned.length === 0) return;
    const baseCount = selectedSeries.episodes.length;
    const newEps: SeriesEpisode[] = scanned.map((item, idx) => {
      const parsed = parseEpisodeMetadata(item.title, baseCount + idx);
      return {
        id: generateId('ep'),
        season: item.season || parsed.season,
        episodeNumber: item.episodeNumber || parsed.episodeNumber,
        title: parsed.title || item.title,
        filePath: item.filePath,
        durationSec: Math.max(5, item.durationSec),
        vmixInputName: epInput.trim() || 'Serie_A',
      };
    });
    const merged = sortSeriesEpisodes([...selectedSeries.episodes, ...newEps]).slice(
      0,
      MAX_SERIES_EPISODES
    );
    await onSaveSeries(
      {
        ...selectedSeries,
        episodes: merged,
      },
      false
    );
  };

  const handleDesktopImportEpisodes = async (mode: 'files' | 'folder') => {
    setImportingEps(true);
    try {
      const scanned = await scanFromDesktopDialog(mode);
      await appendScannedEpisodes(scanned);
    } finally {
      setImportingEps(false);
    }
  };

  const handleBrowserImportEpisodes = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setImportingEps(true);
    try {
      const scanned = await scanFromBrowserFileList(files, epPath || 'C:\\vMixMedia\\Series\\');
      await appendScannedEpisodes(scanned);
    } finally {
      setImportingEps(false);
      e.target.value = '';
    }
  };

  const handleBrowserImportFolderEpisodes = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setImportingEps(true);
    try {
      const res = await scanBrowserFolderFiles(files, epPath || 'C:\\vMixMedia\\Series\\');
      if (res && res.files.length > 0) {
        await appendScannedEpisodes(res.files);
      }
    } finally {
      setImportingEps(false);
      e.target.value = '';
    }
  };

  const handleCreateSeries = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;
    const created: Series = {
      id: generateId('ser'),
      ownerId,
      title: newTitle.trim(),
      synopsis: newSynopsis.trim(),
      airDays: newAirDays,
      nextEpisodeIndex: 0,
      episodes: [],
    };
    await onSaveSeries(created, true);
    setSelectedId(created.id);
    setNewTitle('');
    setNewSynopsis('');
    setShowNewModal(false);
  };

  const handleAddEpisode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSeries || !epTitle.trim()) return;
    const newEp: SeriesEpisode = {
      id: generateId('ep'),
      season: epSeason,
      episodeNumber: epNumber,
      title: epTitle.trim(),
      filePath: epPath.trim(),
      durationSec: Math.max(60, epDurationMin * 60),
      vmixInputName: epInput.trim() || 'Serie_A',
    };
    const updated: Series = {
      ...selectedSeries,
      episodes: sortSeriesEpisodes([...selectedSeries.episodes, newEp]).slice(
        0,
        MAX_SERIES_EPISODES
      ),
    };
    await onSaveSeries(updated, false);
    setEpNumber((n) => n + 1);
    setEpTitle('');
  };

  const handleRemoveEpisode = async (epId: string) => {
    if (!selectedSeries) return;
    const filtered = selectedSeries.episodes.filter((ep) => ep.id !== epId);
    await onSaveSeries(
      {
        ...selectedSeries,
        episodes: filtered,
        nextEpisodeIndex: Math.min(selectedSeries.nextEpisodeIndex, Math.max(0, filtered.length - 1)),
      },
      false
    );
  };

  const toggleAirDay = async (dayIdx: number) => {
    if (!selectedSeries) return;
    const exists = selectedSeries.airDays.includes(dayIdx);
    const updatedDays = exists
      ? selectedSeries.airDays.filter((d) => d !== dayIdx)
      : [...selectedSeries.airDays, dayIdx].sort((a, b) => a - b);
    await onSaveSeries({ ...selectedSeries, airDays: updatedDays }, false);
  };

  const previewExampleTitle =
    catNamingMode === 'prefix_with_original'
      ? `${catPrefix.trim() || 'Prédica'} 001 · La Fe que Mueve Montañas`
      : catNamingMode === 'prefix_only'
      ? `${catPrefix.trim() || 'Prédica'} 001`
      : 'La Fe que Mueve Montañas';

  return (
    <div className="space-y-6">
      <input
        ref={(el) => {
          catalogFolderInputRef.current = el;
          if (el) el.setAttribute('webkitdirectory', '');
        }}
        type="file"
        multiple
        accept="video/*,audio/*"
        onChange={(e) => void handleCatalogBrowserFolderChange(e)}
        className="hidden"
      />

      <div className="pb-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">
            Series y Colecciones por Capítulos (Hasta {MAX_SERIES_EPISODES} Videos)
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Cataloga carpetas enteras (ej. 200 prédicas de un mismo predicador o capítulos de una serie) con numeración automática y avance diario.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setShowCatalogPanel((v) => !v);
              setShowNewModal(false);
            }}
            className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <FolderOpen className="w-3.5 h-3.5" />
            Catalogar Carpeta como Serie
          </button>
          <button
            type="button"
            onClick={() => {
              setShowNewModal((v) => !v);
              setShowCatalogPanel(false);
            }}
            className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Nueva Serie Manual
          </button>
        </div>
      </div>

      {catalogFeedback && (
        <div className="bg-emerald-950/30 border border-emerald-700/60 rounded-lg px-4 py-2.5 text-xs text-emerald-300">
          {catalogFeedback}
        </div>
      )}

      {/* Batch Folder-to-Series Cataloger Panel */}
      {showCatalogPanel && (
        <div className="bg-[#111827] border border-emerald-500/40 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-slate-800">
            <div>
              <h2 className="font-display text-sm font-semibold text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-emerald-400" />
                Catalogador Masivo de Carpeta a Serie (Predicadores, Programas, Novelas)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Convierte automáticamente una carpeta con hasta {MAX_SERIES_EPISODES} videos en una serie ordenada con temporadas y capítulos numerados.
              </p>
            </div>
            <div className="flex flex-wrap gap-1">
              {DAY_NAMES_SHORT.map((d, idx) => {
                const on = catAirDays.includes(idx);
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() =>
                      setCatAirDays((prev) =>
                        prev.includes(idx)
                          ? prev.filter((x) => x !== idx)
                          : [...prev, idx].sort((a, b) => a - b)
                      )
                    }
                    className={`px-2 py-1 rounded text-[11px] font-medium border ${
                      on
                        ? 'bg-emerald-950/50 border-emerald-600/60 text-emerald-300'
                        : 'bg-[#0B0F17] border-slate-800 text-slate-500'
                    }`}
                  >
                    {d}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-4 space-y-1">
              <label className="text-[11px] text-slate-300 block">
                Nombre de Serie / Predicador (opc. usa nombre de carpeta)
              </label>
              <input
                type="text"
                value={catSeriesTitle}
                onChange={(e) => setCatSeriesTitle(e.target.value)}
                placeholder="Ej. Prédicas · Pastor Juan Pérez"
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
              />
            </div>

            <div className="md:col-span-3 space-y-1">
              <label className="text-[11px] text-slate-300 block">Formato de Catálogo</label>
              <select
                value={catNamingMode}
                onChange={(e) => setCatNamingMode(e.target.value as CatalogNamingMode)}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
              >
                <option value="prefix_with_original">Prefijo + N° + Nombre archivo</option>
                <option value="prefix_only">Solo Prefijo + N° (Cap. 001)</option>
                <option value="keep_original">Mantener nombre del archivo</option>
                <option value="detect_te">Detectar S01E01 del archivo</option>
              </select>
            </div>

            <div className="md:col-span-2 space-y-1">
              <label className="text-[11px] text-slate-300 block">Etiqueta / Prefijo</label>
              <input
                type="text"
                value={catPrefix}
                onChange={(e) => setCatPrefix(e.target.value)}
                disabled={catNamingMode === 'keep_original' || catNamingMode === 'detect_te'}
                placeholder="Prédica"
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white disabled:opacity-40"
              />
            </div>

            <div className="md:col-span-2 space-y-1">
              <label className="text-[11px] text-slate-300 block">Dividir Temporadas</label>
              <select
                value={catEpisodesPerSeason}
                onChange={(e) => setCatEpisodesPerSeason(Number(e.target.value))}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"
              >
                <option value={0}>Todo en Temp. 1</option>
                <option value={25}>Cada 25 capítulos</option>
                <option value={50}>Cada 50 capítulos</option>
                <option value={100}>Cada 100 capítulos</option>
              </select>
            </div>

            <div className="md:col-span-1 space-y-1">
              <label className="text-[11px] text-slate-300 block">Input</label>
              <input
                type="text"
                value={catInputName}
                onChange={(e) => setCatInputName(e.target.value)}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-2 py-2 text-xs font-mono text-white"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80">
            <div className="text-xs text-slate-400">
              Vista previa de capítulo:{' '}
              <span className="font-mono text-amber-300">T1·E01</span>{' '}
              <span className="text-slate-200">— {previewExampleTitle}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowCatalogPanel(false)}
                className="px-3 py-2 text-xs text-slate-400 hover:text-white"
              >
                Cerrar
              </button>
              <button
                type="button"
                disabled={catalogBusy}
                onClick={() => void handleCatalogFolderClick()}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-2 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                {catalogBusy ? 'Escaneando carpeta...' : 'Seleccionar Carpeta y Catalogar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showNewModal && (
        <form
          onSubmit={handleCreateSeries}
          className="bg-[#111827] border border-slate-800 rounded-xl p-5 grid grid-cols-1 md:grid-cols-12 gap-4 items-end"
        >
          <div className="md:col-span-4 space-y-1">
            <label className="text-xs text-slate-300 block">Título de la Serie</label>
            <input
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Ej. Misterios del Norte"
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="md:col-span-5 space-y-1">
            <label className="text-xs text-slate-300 block">Sinopsis / Notas</label>
            <input
              type="text"
              value={newSynopsis}
              onChange={(e) => setNewSynopsis(e.target.value)}
              placeholder="Emisión diaria 18:00 con cortes comerciales"
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>
          <div className="md:col-span-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewModal(false)}
              className="px-3 py-2 text-xs text-slate-400 hover:text-white"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg"
            >
              Crear Serie
            </button>
          </div>
        </form>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Series Selector List */}
        <div className="lg:col-span-4 space-y-2.5">
          {seriesList.map((ser) => {
            const active = selectedSeries?.id === ser.id;
            const nextEp =
              ser.episodes.length > 0
                ? ser.episodes[ser.nextEpisodeIndex % ser.episodes.length]
                : null;
            return (
              <button
                key={ser.id}
                type="button"
                onClick={() => setSelectedId(ser.id)}
                className={`w-full text-left p-4 rounded-xl border transition-colors space-y-1.5 ${
                  active
                    ? 'bg-[#151E2E] border-amber-500/60'
                    : 'bg-[#111827] border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display text-sm font-semibold text-white truncate">
                    {ser.title}
                  </span>
                  <span className="font-mono text-xs text-slate-400 tabular-nums shrink-0">
                    {ser.episodes.length} caps
                  </span>
                </div>
                <div className="text-xs text-amber-400 truncate">
                  {nextEp
                    ? `Próximo: T${nextEp.season}·E${String(nextEp.episodeNumber).padStart(2, '0')} ${nextEp.title}`
                    : 'Sin capítulos cargados'}
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected Series Detail */}
        {selectedSeries ? (
          <div className="lg:col-span-8 bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b border-slate-800">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Clapperboard className="w-4 h-4 text-amber-400" />
                  <h2 className="font-display text-lg font-semibold text-white">
                    {selectedSeries.title}
                  </h2>
                </div>
                <p className="text-xs text-slate-400">{selectedSeries.synopsis || 'Sin sinopsis'}</p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={epFileInputRef}
                  type="file"
                  multiple
                  accept="video/*"
                  onChange={(e) => void handleBrowserImportEpisodes(e)}
                  className="hidden"
                />
                <input
                  ref={(el) => {
                    epFolderInputRef.current = el;
                    if (el) el.setAttribute('webkitdirectory', '');
                  }}
                  type="file"
                  multiple
                  accept="video/*"
                  onChange={(e) => void handleBrowserImportFolderEpisodes(e)}
                  className="hidden"
                />
                {inDesktop ? (
                  <button
                    type="button"
                    disabled={importingEps}
                    onClick={() => void handleDesktopImportEpisodes('folder')}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg flex items-center gap-1.5"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-emerald-400" />
                    {importingEps ? 'Importando...' : '+ Importar Carpeta'}
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={importingEps}
                      onClick={() => epFolderInputRef.current?.click()}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg flex items-center gap-1.5"
                    >
                      <FolderOpen className="w-3.5 h-3.5 text-emerald-400" />
                      {importingEps ? 'Leyendo...' : '+ Carpeta'}
                    </button>
                    <button
                      type="button"
                      disabled={importingEps}
                      onClick={() => epFileInputRef.current?.click()}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg flex items-center gap-1.5"
                    >
                      <Upload className="w-3.5 h-3.5 text-amber-400" />
                      Archivos
                    </button>
                  </>
                )}
                {selectedSeries.episodes.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const curEp =
                          selectedSeries.episodes[
                            selectedSeries.nextEpisodeIndex % selectedSeries.episodes.length
                          ];
                        const sortedEps = sortSeriesEpisodes(selectedSeries.episodes);
                        const preservedIdx = curEp
                          ? Math.max(0, sortedEps.findIndex((e) => e.id === curEp.id))
                          : 0;
                        void onSaveSeries(
                          {
                            ...selectedSeries,
                            episodes: sortedEps,
                            nextEpisodeIndex: preservedIdx,
                          },
                          false
                        );
                        setCatalogFeedback(
                          `Capítulos de "${selectedSeries.title}" ordenados en secuencia (T/E).`
                        );
                      }}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-emerald-300 text-xs rounded-lg flex items-center gap-1.5"
                    >
                      <ArrowUpDown className="w-3.5 h-3.5" />
                      Ordenar (T/E)
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowRecatalogBar((v) => !v)}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 text-xs rounded-lg flex items-center gap-1.5"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      Recatalogar Nombres
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void onAdvanceEpisode(
                          selectedSeries.id,
                          (selectedSeries.nextEpisodeIndex + 1) % Math.max(1, selectedSeries.episodes.length)
                        )
                      }
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg flex items-center gap-1.5"
                    >
                      <SkipForward className="w-3.5 h-3.5 text-amber-400" />
                      Saltar Capítulo
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    if (confirmDeleteSeriesId !== selectedSeries.id) {
                      setConfirmDeleteSeriesId(selectedSeries.id);
                      return;
                    }
                    const delId = selectedSeries.id;
                    const next = seriesList.find((s) => s.id !== delId);
                    setConfirmDeleteSeriesId(null);
                    setSelectedId(next?.id || '');
                    await onDeleteSeries(delId);
                  }}
                  aria-label="Eliminar serie"
                  className={`px-2 py-1.5 rounded-lg text-xs inline-flex items-center gap-1 transition ${
                    confirmDeleteSeriesId === selectedSeries.id
                      ? 'bg-red-600 text-white font-semibold'
                      : 'text-slate-500 hover:text-red-400'
                  }`}
                >
                  <Trash2 className="w-4 h-4" />
                  {confirmDeleteSeriesId === selectedSeries.id ? '¿Confirmar?' : ''}
                </button>
              </div>
            </div>

            {/* Optional Re-Catalog Existing Episodes Bar */}
            {showRecatalogBar && selectedSeries.episodes.length > 0 && (
              <div className="bg-[#0B0F17] border border-amber-500/40 rounded-lg p-3.5 flex flex-wrap items-end gap-3 text-xs">
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400 block">Formato</label>
                  <select
                    value={catNamingMode}
                    onChange={(e) => setCatNamingMode(e.target.value as CatalogNamingMode)}
                    className="bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value="prefix_with_original">Prefijo + N° + Nombre</option>
                    <option value="prefix_only">Solo Prefijo + N°</option>
                    <option value="keep_original">Solo Nombre Original</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400 block">Prefijo</label>
                  <input
                    type="text"
                    value={catPrefix}
                    onChange={(e) => setCatPrefix(e.target.value)}
                    className="w-28 bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-slate-400 block">Temporadas</label>
                  <select
                    value={catEpisodesPerSeason}
                    onChange={(e) => setCatEpisodesPerSeason(Number(e.target.value))}
                    className="bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
                  >
                    <option value={0}>Todo en Temp. 1</option>
                    <option value={25}>Cada 25 caps</option>
                    <option value={50}>Cada 50 caps</option>
                    <option value={100}>Cada 100 caps</option>
                  </select>
                </div>
                <button
                  type="button"
                  onClick={() => void handleRecatalogExistingSeries()}
                  className="px-3.5 py-1.5 bg-amber-600 hover:bg-amber-500 text-white font-semibold rounded"
                >
                  Aplicar a los {selectedSeries.episodes.length} capítulos
                </button>
              </div>
            )}

            {/* Air Days */}
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-400 mr-1">Días de emisión:</span>
              {DAY_NAMES_SHORT.map((day, idx) => {
                const enabled = selectedSeries.airDays.includes(idx);
                return (
                  <button
                    key={day}
                    type="button"
                    onClick={() => void toggleAirDay(idx)}
                    className={`px-2.5 py-1 rounded text-xs font-medium border transition-colors ${
                      enabled
                        ? 'bg-amber-950/50 border-amber-600/60 text-amber-300'
                        : 'bg-[#0B0F17] border-slate-800 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {day}
                  </button>
                );
              })}
            </div>

            {/* Add Episode Form */}
            <form
              onSubmit={handleAddEpisode}
              className="bg-[#0B0F17] border border-slate-800 rounded-lg p-3.5 grid grid-cols-2 sm:grid-cols-12 gap-2.5 items-end"
            >
              <div className="sm:col-span-1 space-y-1">
                <label className="text-[11px] text-slate-400 block">Temp</label>
                <input
                  type="number"
                  min={1}
                  value={epSeason}
                  onChange={(e) => setEpSeason(Number(e.target.value) || 1)}
                  className="w-full bg-[#111827] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="sm:col-span-1 space-y-1">
                <label className="text-[11px] text-slate-400 block">Cap</label>
                <input
                  type="number"
                  min={1}
                  value={epNumber}
                  onChange={(e) => setEpNumber(Number(e.target.value) || 1)}
                  className="w-full bg-[#111827] border border-slate-700 rounded px-2 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="col-span-2 sm:col-span-3 space-y-1">
                <label className="text-[11px] text-slate-400 block">Título del Capítulo</label>
                <input
                  type="text"
                  required
                  value={epTitle}
                  onChange={(e) => setEpTitle(e.target.value)}
                  placeholder="Nombre del episodio"
                  className="w-full bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-xs text-white"
                />
              </div>
              <div className="col-span-2 sm:col-span-3 space-y-1">
                <label className="text-[11px] text-slate-400 block">Archivo en PC</label>
                <input
                  type="text"
                  required
                  value={epPath}
                  onChange={(e) => setEpPath(e.target.value)}
                  className="w-full bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="sm:col-span-2 space-y-1">
                <label className="text-[11px] text-slate-400 block">Duración (min)</label>
                <input
                  type="number"
                  min={1}
                  value={epDurationMin}
                  onChange={(e) => setEpDurationMin(Number(e.target.value) || 30)}
                  className="w-full bg-[#111827] border border-slate-700 rounded px-2.5 py-1.5 text-xs font-mono text-white"
                />
              </div>
              <div className="sm:col-span-2">
                <button
                  type="submit"
                  className="w-full py-1.5 px-3 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded"
                >
                  + Capítulo
                </button>
              </div>
            </form>

            {/* Episodes Table */}
            <div className="overflow-x-auto max-h-[520px] overflow-y-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-[#111827]">
                  <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                    <th className="py-2 px-3">Código</th>
                    <th className="py-2 px-3">Título</th>
                    <th className="py-2 px-3">Archivo</th>
                    <th className="py-2 px-3 text-right">Duración</th>
                    <th className="py-2 px-3 text-right">Cola</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {selectedSeries.episodes.map((ep, idx) => {
                    const isNext =
                      idx === selectedSeries.nextEpisodeIndex % Math.max(1, selectedSeries.episodes.length);
                    const epTrim = trimRevision >= 0 ? getEpisodeTrim(selectedSeries.id, ep.id) : { trimStartSec: 0, trimEndSec: 0 };
                    const hasTrim = epTrim.trimStartSec > 0 || epTrim.trimEndSec > 0;
                    const effDur = getEffectiveTrimmedDuration(ep.durationSec, epTrim);
                    return (
                      <tr key={ep.id} className={isNext ? 'bg-amber-950/20' : ''}>
                        <td className="py-2.5 px-3 font-mono text-slate-300 tabular-nums whitespace-nowrap">
                          T{ep.season}·E{String(ep.episodeNumber).padStart(2, '0')}
                        </td>
                        <td className="py-2.5 px-3 font-medium text-white">
                          <div>{ep.title}</div>
                          {hasTrim && (
                            <div className="text-[10px] font-mono text-amber-400">
                              IN +{epTrim.trimStartSec}s · OUT -{epTrim.trimEndSec}s
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-[11px] text-slate-400 max-w-[180px] truncate">
                          {ep.filePath}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                          {secondsToTimecode(effDur)} ({formatDurationCompact(effDur)})
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                setTrimTargetEp(ep);
                                setTrimInSec(epTrim.trimStartSec);
                                setTrimOutSec(epTrim.trimEndSec);
                              }}
                              title="Cortes IN / OUT del episodio"
                              className={`p-1 rounded transition-colors ${
                                hasTrim
                                  ? 'text-amber-400 hover:text-amber-300'
                                  : 'text-slate-500 hover:text-amber-400'
                              }`}
                            >
                              <Scissors className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onAdvanceEpisode(selectedSeries.id, idx)}
                              className={`text-[11px] font-medium ${
                                isNext
                                  ? 'text-amber-400 font-semibold'
                                  : 'text-slate-400 hover:text-white'
                              }`}
                            >
                              {isNext ? 'Próximo en emitir' : 'Fijar como próximo'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRemoveEpisode(ep.id)}
                              aria-label={`Eliminar episodio ${ep.title}`}
                              className="p-1 text-slate-500 hover:text-red-400"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="lg:col-span-8 bg-[#111827] border border-slate-800 rounded-xl p-8 text-center text-xs text-slate-400">
            Crea una serie o cataloga una carpeta completa para comenzar a organizar sus capítulos.
          </div>
        )}
      </div>

      {/* Episode In/Out Trim Modal */}
      {trimTargetEp && selectedSeries && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setTrimTargetEp(null)}
        >
          <div
            className="w-full max-w-md bg-[#101218] border border-white/10 rounded-xl p-5 space-y-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h3 className="font-display text-base font-semibold text-white flex items-center gap-2">
                <Scissors className="w-4 h-4 text-amber-400" />
                Cortes IN / OUT del episodio
              </h3>
              <p className="text-xs text-slate-400 truncate">
                {selectedSeries.title} · T{trimTargetEp.season}E{trimTargetEp.episodeNumber} — {trimTargetEp.title}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Saltar inicio IN (seg)</label>
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, trimTargetEp.durationSec - 5)}
                  value={trimInSec}
                  onChange={(e) => setTrimInSec(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full bg-[#090A0D] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400 block">Cortar final OUT (seg)</label>
                <input
                  type="number"
                  min={0}
                  max={Math.max(0, trimTargetEp.durationSec - 5)}
                  value={trimOutSec}
                  onChange={(e) => setTrimOutSec(Math.max(0, Number(e.target.value) || 0))}
                  className="w-full bg-[#090A0D] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white"
                />
              </div>
            </div>
            <div className="text-xs font-mono text-slate-300 bg-[#090A0D] border border-white/[0.07] rounded-lg px-3 py-2 flex items-center justify-between">
              <span>Duración efectiva al aire</span>
              <span className="text-emerald-400 font-semibold">
                {secondsToTimecode(
                  getEffectiveTrimmedDuration(trimTargetEp.durationSec, {
                    trimStartSec: trimInSec,
                    trimEndSec: trimOutSec,
                  })
                )}
              </span>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setTrimTargetEp(null)}
                className="px-3.5 py-2 rounded-lg text-xs text-slate-300 hover:bg-white/5"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  setMediaTrim(
                    getEpisodeTrimKey(selectedSeries.id, trimTargetEp.id),
                    trimInSec,
                    trimOutSec
                  );
                  setTrimRevision((r) => r + 1);
                  onOperationalPrefsChanged?.();
                  setTrimTargetEp(null);
                  setCatalogFeedback(
                    `Cortes guardados para T${trimTargetEp.season}E${trimTargetEp.episodeNumber} (IN +${trimInSec}s · OUT -${trimOutSec}s).`
                  );
                }}
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
              >
                Guardar cortes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
