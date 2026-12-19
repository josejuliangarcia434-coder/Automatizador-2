import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CalendarClock, FolderPlus, Megaphone, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { AdPod, MediaItem, ScheduleDay } from '../types/broadcast';
import {
  isElectronDesktop,
  scanBrowserFolderFiles,
  scanDesktopFolderWithMeta,
} from '../utils/localMediaScanner';
import {
  formatDateSpanish,
  formatDurationCompact,
  generateId,
  getDateKey,
  secondsToTimecode,
  timecodeToSeconds,
} from '../utils/timecode';

interface AdsManagerViewProps {
  adPods: AdPod[];
  mediaItems: MediaItem[];
  scheduleDays: ScheduleDay[];
  activeDateKey: string;
  ownerId: string;
  onSaveAdPod: (pod: AdPod, isNew: boolean) => Promise<void>;
  onDeleteAdPod: (podId: string) => Promise<void>;
  onTriggerAdBreakNow: (podId: string) => void;
  onImportFolderMedia: (items: MediaItem[]) => Promise<MediaItem[]>;
}

export const AdsManagerView: React.FC<AdsManagerViewProps> = ({
  adPods,
  mediaItems,
  scheduleDays,
  activeDateKey,
  ownerId,
  onSaveAdPod,
  onDeleteAdPod,
  onTriggerAdBreakNow,
  onImportFolderMedia,
}) => {
  const ads = mediaItems.filter((m) => m.category === 'ad');
  const bumpers = mediaItems.filter((m) => m.category === 'bumper');
  const mediaMap = new Map(mediaItems.map((m) => [m.id, m]));

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [introMediaId, setIntroMediaId] = useState(bumpers[0]?.id || '');
  const [outroMediaId, setOutroMediaId] = useState(bumpers[1]?.id || bumpers[0]?.id || '');
  const [spotIds, setSpotIds] = useState<string[]>(ads.slice(0, 2).map((a) => a.id));
  const [prerollOverlapSec, setPrerollOverlapSec] = useState(2);
  const [importingFolder, setImportingFolder] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [refDateKey, setRefDateKey] = useState<string>(
    activeDateKey || scheduleDays[0]?.dateKey || getDateKey(new Date())
  );
  const [refFilter, setRefFilter] = useState<'movies_only' | 'all'>('all');
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const inDesktop = isElectronDesktop();

  useEffect(() => {
    if (activeDateKey && scheduleDays.some((d) => d.dateKey === activeDateKey)) {
      setRefDateKey(activeDateKey);
    } else if (!scheduleDays.some((d) => d.dateKey === refDateKey) && scheduleDays[0]) {
      setRefDateKey(scheduleDays[0].dateKey);
    }
  }, [activeDateKey, refDateKey, scheduleDays]);

  const podMap = useMemo(() => new Map(adPods.map((p) => [p.id, p])), [adPods]);

  const selectedRefDay = useMemo(
    () => scheduleDays.find((d) => d.dateKey === refDateKey) || null,
    [refDateKey, scheduleDays]
  );

  const midBreakBlocks = useMemo(() => {
    if (!selectedRefDay) return [];
    return selectedRefDay.blocks.filter((blk) => {
      if (blk.adBreaks.length === 0) return false;
      if (refFilter === 'movies_only') return blk.category === 'movie';
      return true;
    });
  }, [refFilter, selectedRefDay]);

  const standaloneAdBlocks = useMemo(() => {
    if (!selectedRefDay || refFilter === 'movies_only') return [];
    return selectedRefDay.blocks.filter((blk) => blk.category === 'ad');
  }, [refFilter, selectedRefDay]);

  const longBlocksWithoutBreaks = useMemo(() => {
    if (!selectedRefDay) return [];
    return selectedRefDay.blocks.filter(
      (blk) =>
        blk.adBreaks.length === 0 &&
        blk.category !== 'ad' &&
        blk.durationSec >= 900 &&
        (refFilter === 'all' || blk.category === 'movie')
    );
  }, [refFilter, selectedRefDay]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setIntroMediaId(bumpers[0]?.id || '');
    setOutroMediaId(bumpers[1]?.id || bumpers[0]?.id || '');
    setSpotIds(ads.slice(0, 2).map((a) => a.id));
    setPrerollOverlapSec(2);
  };

  const handleEdit = (pod: AdPod) => {
    setEditingId(pod.id);
    setName(pod.name);
    setIntroMediaId(pod.introMediaId);
    setOutroMediaId(pod.outroMediaId);
    setSpotIds(pod.spotIds);
    setPrerollOverlapSec(pod.prerollOverlapSec);
  };

  const handleToggleSpot = (spotId: string) => {
    setSpotIds((prev) =>
      prev.includes(spotId) ? prev.filter((id) => id !== spotId) : [...prev, spotId].slice(0, 50)
    );
  };

  const createAdPodFromScanned = async (
    folderName: string,
    scanned: { title: string; filePath: string; durationSec: number }[]
  ) => {
    const adItems: MediaItem[] = scanned.map((f) => ({
      id: generateId('med'),
      ownerId,
      title: f.title,
      category: 'ad',
      filePath: f.filePath,
      durationSec: Math.max(1, f.durationSec),
      vmixInputName: 'Tanda_Ads',
      allowAdInterrupt: false,
    }));

    const resolved = await onImportFolderMedia(adItems);
    const newSpotIds = resolved.map((m) => m.id).slice(0, 50);
    const podName = name.trim() || `Tanda ${folderName}`;

    await onSaveAdPod(
      {
        id: editingId || generateId('pod'),
        ownerId,
        name: podName,
        introMediaId,
        outroMediaId,
        spotIds: newSpotIds,
        prerollOverlapSec,
      },
      !editingId
    );
    setImportMsg(`Tanda "${podName}" creada con ${newSpotIds.length} spots (incluidos spots cortos/10s).`);
    resetForm();
  };

  const handleImportAdFolderClick = async () => {
    setImportMsg(null);
    if (inDesktop) {
      setImportingFolder(true);
      try {
        const res = await scanDesktopFolderWithMeta();
        if (res && res.files.length > 0) {
          await createAdPodFromScanned(res.folderName, res.files);
        }
      } finally {
        setImportingFolder(false);
      }
      return;
    }
    folderInputRef.current?.click();
  };

  const handleBrowserAdFolderChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setImportingFolder(true);
    try {
      const res = await scanBrowserFolderFiles(files, 'C:\\vMixMedia\\Publicidad\\');
      if (res && res.files.length > 0) {
        await createAdPodFromScanned(res.folderName, res.files);
      }
    } finally {
      setImportingFolder(false);
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const isNew = !editingId;
    await onSaveAdPod(
      {
        id: editingId || generateId('pod'),
        ownerId,
        name: name.trim(),
        introMediaId,
        outroMediaId,
        spotIds,
        prerollOverlapSec,
      },
      isNew
    );
    resetForm();
  };

  const computePodDuration = (pod: AdPod) => {
    let total = 0;
    if (pod.introMediaId) total += mediaMap.get(pod.introMediaId)?.durationSec || 0;
    pod.spotIds.forEach((id) => {
      total += mediaMap.get(id)?.durationSec || 0;
    });
    if (pod.outroMediaId) total += mediaMap.get(pod.outroMediaId)?.durationSec || 0;
    return total;
  };

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">
            Publicidad e Interrupción con Retorno Exacto
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Configura tandas comerciales (spots de 10s o más) que pausan el programa en vivo, emiten los anuncios en vMix y reanudan en el segundo exacto.
          </p>
        </div>
        <div>
          <input
            ref={(el) => {
              folderInputRef.current = el;
              if (el) el.setAttribute('webkitdirectory', '');
            }}
            type="file"
            multiple
            accept="video/*,audio/*"
            onChange={(e) => void handleBrowserAdFolderChange(e)}
            className="hidden"
          />
          <button
            type="button"
            disabled={importingFolder}
            onClick={() => void handleImportAdFolderClick()}
            className="px-3.5 py-2 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            {importingFolder ? 'Escaneando spots...' : 'Importar Carpeta de Publicidad'}
          </button>
        </div>
      </div>

      {importMsg && (
        <div className="bg-emerald-950/30 border border-emerald-700/60 rounded-lg px-4 py-2.5 text-xs text-emerald-300">
          {importMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Form */}
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4"
        >
          <h2 className="font-display text-sm font-semibold text-white">
            {editingId ? 'Editar Tanda Publicitaria' : 'Nueva Tanda Publicitaria'}
          </h2>

          <div className="space-y-1.5">
            <label className="text-xs text-slate-300 block">Nombre de la Tanda</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Tanda Prime Time 2 Min"
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs text-slate-300 block">Cortinilla Entrada</label>
              <select
                value={introMediaId}
                onChange={(e) => setIntroMediaId(e.target.value)}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
              >
                <option value="">Ninguna</option>
                {bumpers.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title} ({b.durationSec}s)
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs text-slate-300 block">Cortinilla Retorno</label>
              <select
                value={outroMediaId}
                onChange={(e) => setOutroMediaId(e.target.value)}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
              >
                <option value="">Ninguna</option>
                {bumpers.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.title} ({b.durationSec}s)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs text-slate-300 block">
              Retroceso de Pre-roll al Retornar (segundos)
            </label>
            <input
              type="number"
              min={0}
              max={15}
              value={prerollOverlapSec}
              onChange={(e) => setPrerollOverlapSec(Number(e.target.value) || 0)}
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
            />
            <p className="text-[11px] text-slate-500">
              Retrocede unos segundos el programa al volver del corte para dar continuidad natural al diálogo.
            </p>
          </div>

          <div className="space-y-2">
            <label className="text-xs text-slate-300 block">
              Spots Comerciales Incluidos ({spotIds.length})
            </label>
            <div className="max-h-48 overflow-y-auto bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/60">
              {ads.length === 0 ? (
                <div className="p-3 text-xs text-slate-500">
                  No hay spots comerciales en Catálogo Media.
                </div>
              ) : (
                ads.map((ad) => {
                  const checked = spotIds.includes(ad.id);
                  return (
                    <label
                      key={ad.id}
                      className="flex items-center justify-between px-3 py-2 text-xs cursor-pointer hover:bg-slate-800/30"
                    >
                      <span className="flex items-center gap-2 text-slate-200">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleSpot(ad.id)}
                          className="accent-amber-500"
                        />
                        {ad.title}
                      </span>
                      <span className="font-mono text-slate-400 tabular-nums">
                        {ad.durationSec}s
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button
              type="submit"
              className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              {editingId ? 'Actualizar Tanda' : 'Guardar Tanda'}
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="px-3 py-2 text-xs text-slate-400 hover:text-white"
              >
                Cancelar
              </button>
            )}
          </div>
        </form>

        {/* Ad Pods List */}
        <div className="lg:col-span-7 space-y-4">
          {adPods.map((pod) => {
            const totalSec = computePodDuration(pod);
            return (
              <div
                key={pod.id}
                className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Megaphone className="w-4 h-4 text-amber-400" />
                      <h3 className="font-display text-base font-semibold text-white">
                        {pod.name}
                      </h3>
                    </div>
                    <div className="text-xs text-slate-400 mt-1 font-mono tabular-nums">
                      Duración total: {formatDurationCompact(totalSec)} · {pod.spotIds.length} spots · Retorno -{pod.prerollOverlapSec}s
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onTriggerAdBreakNow(pod.id)}
                      className="px-3 py-1.5 bg-amber-600/90 hover:bg-amber-500 text-white text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Lanzar Corte en Vivo
                    </button>
                    <button
                      type="button"
                      onClick={() => handleEdit(pod)}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDeleteAdPod(pod.id)}
                      aria-label={`Eliminar ${pod.name}`}
                      className="p-1.5 text-slate-500 hover:text-red-400"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-800/80 text-xs text-slate-300 space-y-1">
                  {pod.introMediaId && mediaMap.get(pod.introMediaId) && (
                    <div className="text-slate-400">
                      Entrada: {mediaMap.get(pod.introMediaId)?.title} ({mediaMap.get(pod.introMediaId)?.durationSec}s)
                    </div>
                  )}
                  <div className="flex flex-wrap gap-x-3 gap-y-1">
                    {pod.spotIds.map((id, idx) => {
                      const sp = mediaMap.get(id);
                      if (!sp) return null;
                      return (
                        <span key={`${id}_${idx}`} className="text-slate-200">
                          {idx + 1}. {sp.title} ({sp.durationSec}s)
                        </span>
                      );
                    })}
                  </div>
                  {pod.outroMediaId && mediaMap.get(pod.outroMediaId) && (
                    <div className="text-slate-400">
                      Retorno: {mediaMap.get(pod.outroMediaId)?.title} ({mediaMap.get(pod.outroMediaId)?.durationSec}s)
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Reference Map: Exact Ad Break Moments Inside Scheduled Movies & Programs */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-800">
          <div>
            <h2 className="font-display text-base font-semibold text-white flex items-center gap-2">
              <CalendarClock className="w-4 h-4 text-amber-400" />
              Referencia de Cortes en Películas y Programas
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Vista solo de referencia para verificar en qué minuto exacto de cada película y a qué hora del día entrará la publicidad.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => setRefFilter('all')}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                  refFilter === 'all'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Películas y Programas
              </button>
              <button
                type="button"
                onClick={() => setRefFilter('movies_only')}
                className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap shrink-0 ${
                  refFilter === 'movies_only'
                    ? 'bg-amber-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Solo Películas
              </button>
            </div>

            {scheduleDays.length > 0 && (
              <select
                value={refDateKey}
                onChange={(e) => setRefDateKey(e.target.value)}
                aria-label="Seleccionar día de referencia"
                className="bg-[#0B0F17] border border-slate-700 text-slate-200 text-xs rounded-lg px-3 py-2 font-mono"
              >
                {scheduleDays.slice(0, 60).map((d) => (
                  <option key={d.dateKey} value={d.dateKey}>
                    {d.dateKey} · {formatDateSpanish(d.dateKey)}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {!selectedRefDay || selectedRefDay.blocks.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No hay bloques programados para la fecha seleccionada. Genera una programación para visualizar aquí sus cortes publicitarios.
          </div>
        ) : (
          <div className="space-y-4">
            {midBreakBlocks.length === 0 && standaloneAdBlocks.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-400 bg-[#0B0F17] border border-slate-800 rounded-lg">
                Este día aún no tiene cortes publicitarios asignados en medio de películas o programas.
              </div>
            ) : (
              <>
                {midBreakBlocks.map((blk) => {
                  const blockStartSec = timecodeToSeconds(blk.startTime);
                  const blockEndSec = blockStartSec + blk.durationSec;
                  const sortedCues = [...blk.adBreaks].sort((a, b) => a.offsetSec - b.offsetSec);
                  const categoryLabel =
                    blk.category === 'movie'
                      ? 'Película'
                      : blk.category === 'program'
                      ? 'Programa'
                      : 'Contenido';

                  return (
                    <div
                      key={blk.id}
                      className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="text-sm font-semibold text-white">{blk.title}</div>
                          <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                            {categoryLabel} · Horario {blk.startTime} – {secondsToTimecode(blockEndSec)} · Duración {formatDurationCompact(blk.durationSec)} · {sortedCues.length} {sortedCues.length === 1 ? 'corte' : 'cortes'}
                          </div>
                        </div>
                        <div className="text-xs text-slate-400">
                          {blk.subtitle}
                        </div>
                      </div>

                      {/* Visual Movie Timeline with Break Markers */}
                      <div className="space-y-1">
                        <div className="relative h-3 w-full bg-[#111827] border border-slate-800 rounded overflow-hidden">
                          {sortedCues.map((cue, idx) => {
                            const pct = Math.max(
                              1,
                              Math.min(99, (cue.offsetSec / Math.max(1, blk.durationSec)) * 100)
                            );
                            return (
                              <div
                                key={cue.id}
                                title={`Corte #${idx + 1} · Minuto ${secondsToTimecode(cue.offsetSec)} (${secondsToTimecode(blockStartSec + cue.offsetSec)})`}
                                style={{ left: `${pct}%` }}
                                className="absolute top-0 bottom-0 w-1 -translate-x-1/2 bg-amber-500"
                              />
                            );
                          })}
                        </div>
                        <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 tabular-nums">
                          <span>00:00:00 (Inicio {blk.startTime})</span>
                          <span>{secondsToTimecode(Math.round(blk.durationSec / 2))}</span>
                          <span>{secondsToTimecode(blk.durationSec)} (Fin)</span>
                        </div>
                      </div>

                      {/* Exact Breakdown Table */}
                      <div className="overflow-x-auto border-t border-slate-800/80 pt-2">
                        <table className="w-full text-left border-collapse text-xs">
                          <thead>
                            <tr className="text-[11px] text-slate-400 border-b border-slate-800/70">
                              <th className="py-1.5 pr-3">Corte</th>
                              <th className="py-1.5 px-3">Hora Exacta al Aire</th>
                              <th className="py-1.5 px-3">Minuto de la Película</th>
                              <th className="py-1.5 px-3">Tanda Publicitaria</th>
                              <th className="py-1.5 px-3">Retorno de Película</th>
                              <th className="py-1.5 pl-3 text-right">Estado</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-800/50">
                            {sortedCues.map((cue, idx) => {
                              const pod = podMap.get(cue.adPodId);
                              const podDur = pod ? computePodDuration(pod) : 0;
                              const preroll = pod?.prerollOverlapSec ?? 2;
                              const resumeSec = Math.max(0, cue.offsetSec - preroll);
                              const airTimeSec = blockStartSec + cue.offsetSec;

                              return (
                                <tr key={cue.id}>
                                  <td className="py-2 pr-3 font-mono text-amber-400 tabular-nums">
                                    #{idx + 1}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-white font-semibold tabular-nums">
                                    {secondsToTimecode(airTimeSec)}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-slate-200 tabular-nums">
                                    {secondsToTimecode(cue.offsetSec)}
                                  </td>
                                  <td className="py-2 px-3 text-slate-300">
                                    {pod ? (
                                      <span>
                                        {pod.name}{' '}
                                        <span className="font-mono text-slate-400 tabular-nums">
                                          ({formatDurationCompact(podDur)} · {pod.spotIds.length} spots)
                                        </span>
                                      </span>
                                    ) : (
                                      <span className="text-slate-500">Tanda no encontrada</span>
                                    )}
                                  </td>
                                  <td className="py-2 px-3 font-mono text-emerald-300 tabular-nums">
                                    {secondsToTimecode(resumeSec)} (-{preroll}s)
                                  </td>
                                  <td className="py-2 pl-3 text-right font-mono tabular-nums">
                                    <span className={cue.triggered ? 'text-slate-500' : 'text-amber-300'}>
                                      {cue.triggered ? 'Emitido' : 'Programado'}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}

                {standaloneAdBlocks.length > 0 && (
                  <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 space-y-2.5">
                    <div className="text-xs font-semibold text-white">
                      Spots programados entre videos cortos / bloques ({standaloneAdBlocks.length})
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
                      {standaloneAdBlocks.map((adBlk) => (
                        <div
                          key={adBlk.id}
                          className="bg-[#111827] border border-slate-800 rounded px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="text-slate-200 font-medium truncate">{adBlk.title}</div>
                            <div className="text-[11px] text-slate-400 truncate">{adBlk.subtitle}</div>
                          </div>
                          <div className="text-right font-mono tabular-nums shrink-0">
                            <div className="text-amber-300">{adBlk.startTime}</div>
                            <div className="text-[10px] text-slate-400">{adBlk.durationSec}s</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}

            {longBlocksWithoutBreaks.length > 0 && (
              <div className="text-[11px] text-slate-400 pt-1">
                Nota: {longBlocksWithoutBreaks.length}{' '}
                {longBlocksWithoutBreaks.length === 1 ? 'bloque largo' : 'bloques largos'} de este día (
                {longBlocksWithoutBreaks.map((b) => `${b.title} [${b.startTime}]`).join(', ')}) están configurados sin cortes intermedios.
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
