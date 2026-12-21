import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  FolderPlus,
  Megaphone,
  Plus,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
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
import {
  auditPodSeparation,
  DEFAULT_TRAFFIC_SECTORS,
  getSpotRule,
  isSpotActiveOnDate,
  SpotTrafficRule,
  TrafficConfig,
  TrafficRotationMode,
} from '../utils/trafficConfig';

interface AdsManagerViewProps {
  adPods: AdPod[];
  mediaItems: MediaItem[];
  scheduleDays: ScheduleDay[];
  activeDateKey: string;
  ownerId: string;
  trafficConfig: TrafficConfig;
  onChangeTrafficConfig: (next: TrafficConfig) => void;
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
  trafficConfig,
  onChangeTrafficConfig,
  onSaveAdPod,
  onDeleteAdPod,
  onTriggerAdBreakNow,
  onImportFolderMedia,
}) => {
  const ads = useMemo(() => mediaItems.filter((m) => m.category === 'ad'), [mediaItems]);
  const bumpers = useMemo(() => mediaItems.filter((m) => m.category === 'bumper'), [mediaItems]);
  const mediaMap = useMemo(() => new Map(mediaItems.map((m) => [m.id, m])), [mediaItems]);
  const todayKey = getDateKey(new Date());

  const [tab, setTab] = useState<'pods' | 'traffic' | 'map'>('pods');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [introMediaId, setIntroMediaId] = useState(bumpers[0]?.id || '');
  const [outroMediaId, setOutroMediaId] = useState(bumpers[1]?.id || bumpers[0]?.id || '');
  const [spotIds, setSpotIds] = useState<string[]>(ads.slice(0, 2).map((a) => a.id));
  const [prerollOverlapSec, setPrerollOverlapSec] = useState(2);
  const [importingFolder, setImportingFolder] = useState(false);
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [confirmDeletePodId, setConfirmDeletePodId] = useState<string | null>(null);
  const [refDateKey, setRefDateKey] = useState<string>(
    activeDateKey || scheduleDays[0]?.dateKey || todayKey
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

  const patchTraffic = (partial: Partial<TrafficConfig>) => {
    onChangeTrafficConfig({ ...trafficConfig, ...partial });
  };

  const patchSpotRule = (mediaId: string, partial: Partial<SpotTrafficRule>) => {
    const current = getSpotRule(trafficConfig, mediaId);
    onChangeTrafficConfig({
      ...trafficConfig,
      spotRules: {
        ...trafficConfig.spotRules,
        [mediaId]: { ...current, ...partial, mediaId },
      },
    });
  };

  const toggleTopUpFiller = (mediaId: string) => {
    const exists = trafficConfig.topUpFillerIds.includes(mediaId);
    patchTraffic({
      topUpFillerIds: exists
        ? trafficConfig.topUpFillerIds.filter((id) => id !== mediaId)
        : [...trafficConfig.topUpFillerIds, mediaId],
    });
  };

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
    setIntroMediaId(pod.introMediaId && mediaMap.has(pod.introMediaId) ? pod.introMediaId : '');
    setOutroMediaId(pod.outroMediaId && mediaMap.has(pod.outroMediaId) ? pod.outroMediaId : '');
    setSpotIds(pod.spotIds.filter((id) => mediaMap.has(id)));
    setPrerollOverlapSec(pod.prerollOverlapSec);
    setTab('pods');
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
    setImportMsg(`Tanda "${podName}" creada con ${newSpotIds.length} spots.`);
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

  const expiredAdsCount = ads.filter((a) => !isSpotActiveOnDate(getSpotRule(trafficConfig, a.id), todayKey)).length;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="pb-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">
            Publicidad, Tráfico TV y Retorno Exacto
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Gestiona tandas comerciales con separación de competencia, vigencias de campaña, topes diarios, rotación inteligente y relleno automático de cortes.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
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
            {importingFolder ? 'Escaneando spots...' : 'Importar Carpeta'}
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setTab('pods')}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 border transition-colors ${
            tab === 'pods'
              ? 'bg-amber-600 text-white border-amber-500'
              : 'bg-[#111827] text-slate-300 border-slate-800 hover:text-white'
          }`}
        >
          <Megaphone className="w-3.5 h-3.5" />
          Tandas Comerciales ({adPods.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('traffic')}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 border transition-colors ${
            tab === 'traffic'
              ? 'bg-amber-600 text-white border-amber-500'
              : 'bg-[#111827] text-slate-300 border-slate-800 hover:text-white'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5" />
          Tráfico y Reglas TV ({ads.length} spots)
          {expiredAdsCount > 0 && (
            <span className="font-mono text-[10px] text-amber-200 bg-amber-950/70 px-1.5 py-0.5 rounded">
              {expiredAdsCount} inact.
            </span>
          )}
        </button>
        <button
          type="button"
          onClick={() => setTab('map')}
          className={`px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 border transition-colors ${
            tab === 'map'
              ? 'bg-amber-600 text-white border-amber-500'
              : 'bg-[#111827] text-slate-300 border-slate-800 hover:text-white'
          }`}
        >
          <CalendarClock className="w-3.5 h-3.5" />
          Mapa de Cortes
        </button>
      </div>

      {importMsg && (
        <div className="bg-emerald-950/30 border border-emerald-700/60 rounded-lg px-4 py-2.5 text-xs text-emerald-300">
          {importMsg}
        </div>
      )}

      {/* TAB 1: TANDAS COMERCIALES */}
      {tab === 'pods' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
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
            </div>

            <div className="space-y-2">
              <label className="text-xs text-slate-300 block">
                Spots Comerciales Incluidos ({spotIds.length})
              </label>
              <div className="max-h-56 overflow-y-auto bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/60">
                {ads.length === 0 ? (
                  <div className="p-3 text-xs text-slate-500">
                    No hay spots comerciales en Catálogo Media.
                  </div>
                ) : (
                  ads.map((ad) => {
                    const checked = spotIds.includes(ad.id);
                    const rule = getSpotRule(trafficConfig, ad.id);
                    const active = isSpotActiveOnDate(rule, todayKey);
                    return (
                      <label
                        key={ad.id}
                        className="flex items-center justify-between gap-2 px-3 py-2 text-xs cursor-pointer hover:bg-slate-800/30"
                      >
                        <span className="flex items-center gap-2 text-slate-200 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => handleToggleSpot(ad.id)}
                            className="accent-amber-500 shrink-0"
                          />
                          <span className="min-w-0">
                            <span className={`block truncate ${active ? '' : 'line-through text-slate-500'}`}>
                              {ad.title}
                            </span>
                            {(rule.advertiser || (rule.sector && rule.sector !== 'General')) && (
                              <span className="text-[10px] text-slate-400">
                                {rule.advertiser || 'Sin anunciante'} · {rule.sector}
                              </span>
                            )}
                          </span>
                        </span>
                        <span className="font-mono text-slate-400 tabular-nums shrink-0">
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

          <div className="lg:col-span-7 space-y-4">
            {adPods.map((pod) => {
              const totalSec = computePodDuration(pod);
              const audit = auditPodSeparation(pod, mediaItems, trafficConfig);
              const target = trafficConfig.targetPodDurationSec;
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
                        Pool total: {formatDurationCompact(totalSec)} · {pod.spotIds.length} spots · Retorno -{pod.prerollOverlapSec}s
                        {target > 0 && ` · Corte objetivo: ${formatDurationCompact(target)}`}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onTriggerAdBreakNow(pod.id)}
                        className="px-3 py-1.5 bg-amber-600/90 hover:bg-amber-500 text-white text-xs font-medium rounded-lg flex items-center gap-1.5 whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Lanzar Corte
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
                        onClick={async () => {
                          if (confirmDeletePodId !== pod.id) {
                            setConfirmDeletePodId(pod.id);
                            return;
                          }
                          setConfirmDeletePodId(null);
                          if (editingId === pod.id) resetForm();
                          await onDeleteAdPod(pod.id);
                        }}
                        aria-label={`Eliminar ${pod.name}`}
                        className={`px-2 py-1.5 rounded-lg text-xs inline-flex items-center gap-1 transition ${
                          confirmDeletePodId === pod.id
                            ? 'bg-red-600 text-white font-semibold'
                            : 'text-slate-500 hover:text-red-400'
                        }`}
                      >
                        <Trash2 className="w-4 h-4" />
                        {confirmDeletePodId === pod.id ? '¿Confirmar?' : ''}
                      </button>
                    </div>
                  </div>

                  {/* Separation audit summary */}
                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                    {audit.conflicts.length === 0 && audit.missingCount === 0 ? (
                      <span className="inline-flex items-center gap-1 text-emerald-400">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Separación de competencia limpia
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-amber-300">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        {[...audit.conflicts, audit.missingCount > 0 ? `${audit.missingCount} spot(s) eliminados del catálogo` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    )}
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
                        const rule = getSpotRule(trafficConfig, id);
                        const active = isSpotActiveOnDate(rule, todayKey);
                        return (
                          <span
                            key={`${id}_${idx}`}
                            className={active ? 'text-slate-200' : 'text-slate-500 line-through'}
                          >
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
      )}

      {/* TAB 2: TRÁFICO Y REGLAS TV */}
      {tab === 'traffic' && (
        <div className="space-y-6">
          {/* Global Break Policies */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
            <h2 className="font-display text-sm font-semibold text-white">
              Políticas Globales de Tráfico Comercial (Estándar TV)
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
              <div className="space-y-1">
                <label className="text-slate-400 block">Estrategia de rotación</label>
                <select
                  value={trafficConfig.rotationMode}
                  onChange={(e) => patchTraffic({ rotationMode: e.target.value as TrafficRotationMode })}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-white"
                >
                  <option value="least_played">Equitativa (menos emitidos primero)</option>
                  <option value="round_robin">Secuencial (Round Robin)</option>
                  <option value="weighted_separated">Prioridad por peso / contrato</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="text-slate-400 block">Spots por corte (defecto, 0=todos)</label>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={trafficConfig.defaultSpotsPerBreak}
                  onChange={(e) =>
                    patchTraffic({ defaultSpotsPerBreak: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 font-mono text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-400 block">Duración objetivo del corte (seg, 0=libre)</label>
                <input
                  type="number"
                  min={0}
                  max={600}
                  step={15}
                  value={trafficConfig.targetPodDurationSec}
                  onChange={(e) =>
                    patchTraffic({ targetPodDurationSec: Math.max(0, Number(e.target.value) || 0) })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 font-mono text-white"
                />
              </div>
              <div className="space-y-1">
                <label className="text-slate-400 block">Tope publicidad por hora (min)</label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={trafficConfig.maxCommercialMinPerHour}
                  onChange={(e) =>
                    patchTraffic({ maxCommercialMinPerHour: Math.max(1, Number(e.target.value) || 12) })
                  }
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 font-mono text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-800/80 text-xs">
              <div className="space-y-1.5">
                <label className="text-slate-400 block">ID de Estación (Top-of-Hour :00)</label>
                <select
                  value={trafficConfig.stationIdentId}
                  onChange={(e) => patchTraffic({ stationIdentId: e.target.value })}
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-white"
                >
                  <option value="">Sin ID de estación asignado</option>
                  {bumpers.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.title} ({b.durationSec}s)
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-slate-500">
                  Se usa en la Parrilla 24/7 para marcar cada cambio de hora (:00) y rellenar huecos cortos.
                </p>
              </div>
              <div className="space-y-1.5">
                <label className="inline-flex items-center gap-2 text-slate-200 cursor-pointer pt-5">
                  <input
                    type="checkbox"
                    checked={trafficConfig.enforceCompetitiveSeparation}
                    onChange={(e) =>
                      patchTraffic({ enforceCompetitiveSeparation: e.target.checked })
                    }
                    className="accent-amber-500"
                  />
                  Evitar dos spots del mismo anunciante o rubro en el mismo corte
                </label>
              </div>
            </div>

            {/* Top-Up Fillers / House Promos */}
            <div className="space-y-2 pt-2 border-t border-slate-800/80">
              <div className="text-xs text-slate-300">
                Promos / Rellenos para completar cortes al tiempo objetivo ({trafficConfig.topUpFillerIds.length} seleccionados)
              </div>
              {bumpers.length === 0 ? (
                <div className="text-[11px] text-slate-500">
                  Agrega videos en categoría &quot;Cortos&quot; o &quot;Relleno&quot; en Catálogo Media para usarlos como top-up.
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {bumpers.map((b) => {
                    const active = trafficConfig.topUpFillerIds.includes(b.id);
                    return (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => toggleTopUpFiller(b.id)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] border transition-colors ${
                          active
                            ? 'bg-emerald-950/50 border-emerald-500 text-emerald-200'
                            : 'bg-[#0B0F17] border-slate-700 text-slate-400 hover:text-white'
                        }`}
                      >
                        {b.title} ({b.durationSec}s)
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Per-Spot Traffic Table */}
          <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-white">
                Pauta Individual por Spot (Anunciante, Rubro, Vigencia y Tope)
              </h2>
              <span className="text-[11px] font-mono text-slate-400">Hoy: {todayKey}</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                    <th className="py-2.5 px-4">Spot / Duración</th>
                    <th className="py-2.5 px-3">Anunciante</th>
                    <th className="py-2.5 px-3">Rubro (Separación)</th>
                    <th className="py-2.5 px-3">Vigencia Desde</th>
                    <th className="py-2.5 px-3">Vigencia Hasta</th>
                    <th className="py-2.5 px-3">Tope / Día</th>
                    <th className="py-2.5 px-3">Peso</th>
                    <th className="py-2.5 px-4 text-right">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/60">
                  {ads.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        No hay spots de publicidad en el catálogo. Importa una carpeta o agrega clips en categoría Publicidad.
                      </td>
                    </tr>
                  ) : (
                    ads.map((ad) => {
                      const rule = getSpotRule(trafficConfig, ad.id);
                      const active = isSpotActiveOnDate(rule, todayKey);
                      return (
                        <tr key={ad.id} className="hover:bg-slate-800/20">
                          <td className="py-2 px-4">
                            <div className="font-medium text-white truncate max-w-[200px]">
                              {ad.title}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400">
                              {ad.durationSec}s
                            </div>
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="text"
                              value={rule.advertiser}
                              onChange={(e) => patchSpotRule(ad.id, { advertiser: e.target.value })}
                              placeholder="Nombre cliente"
                              className="w-36 bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-[11px] text-white"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <select
                              value={rule.sector}
                              onChange={(e) => patchSpotRule(ad.id, { sector: e.target.value })}
                              className="bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-[11px] text-white"
                            >
                              {DEFAULT_TRAFFIC_SECTORS.map((sec) => (
                                <option key={sec} value={sec}>
                                  {sec}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="date"
                              value={rule.flightStart || ''}
                              onChange={(e) => patchSpotRule(ad.id, { flightStart: e.target.value })}
                              className="bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-white"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="date"
                              value={rule.flightEnd || ''}
                              onChange={(e) => patchSpotRule(ad.id, { flightEnd: e.target.value })}
                              className="bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-white"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <input
                              type="number"
                              min={0}
                              max={50}
                              value={rule.maxPlaysPerDay || 0}
                              onChange={(e) =>
                                patchSpotRule(ad.id, {
                                  maxPlaysPerDay: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              title="0 = sin límite diario"
                              className="w-16 bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-white text-center"
                            />
                          </td>
                          <td className="py-2 px-3">
                            <select
                              value={rule.weight || 1}
                              onChange={(e) =>
                                patchSpotRule(ad.id, { weight: Number(e.target.value) || 1 })
                              }
                              className="bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-[11px] font-mono text-white"
                            >
                              {[1, 2, 3, 4, 5].map((w) => (
                                <option key={w} value={w}>
                                  P{w}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 px-4 text-right whitespace-nowrap">
                            {active ? (
                              <span className="inline-flex items-center gap-1 text-emerald-400 text-[11px]">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                Activo
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-amber-400 text-[11px]">
                                <AlertTriangle className="w-3.5 h-3.5" />
                                Fuera vigencia
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: MAPA DE CORTES */}
      {tab === 'map' && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-4 pb-3 border-b border-slate-800">
            <div>
              <h2 className="font-display text-base font-semibold text-white flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-amber-400" />
                Referencia de Cortes en Películas y Programas
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Verifica en qué minuto exacto de cada programa entrará la tanda y qué spots específicos se asignaron.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-1 p-1 bg-[#0B0F17] border border-slate-800 rounded-lg text-xs">
                <button
                  type="button"
                  onClick={() => setRefFilter('all')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
                    refFilter === 'all' ? 'bg-amber-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Películas y Programas
                </button>
                <button
                  type="button"
                  onClick={() => setRefFilter('movies_only')}
                  className={`px-3 py-1.5 rounded-md font-medium transition-colors whitespace-nowrap ${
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
              No hay bloques programados para la fecha seleccionada.
            </div>
          ) : (
            <div className="space-y-4">
              {midBreakBlocks.length === 0 && standaloneAdBlocks.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400 bg-[#0B0F17] border border-slate-800 rounded-lg">
                  Este día aún no tiene cortes publicitarios asignados.
                </div>
              ) : (
                <>
                  {midBreakBlocks.map((blk) => {
                    const blockStartSec = timecodeToSeconds(blk.startTime);
                    const blockEndSec = blockStartSec + blk.durationSec;
                    const sortedCues = [...blk.adBreaks].sort((a, b) => a.offsetSec - b.offsetSec);
                    return (
                      <div
                        key={blk.id}
                        className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="text-sm font-semibold text-white">{blk.title}</div>
                            <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5">
                              {blk.startTime} – {secondsToTimecode(blockEndSec)} · {formatDurationCompact(blk.durationSec)} · {sortedCues.length} {sortedCues.length === 1 ? 'corte' : 'cortes'}
                            </div>
                          </div>
                        </div>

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
                                  title={`Corte #${idx + 1} · ${secondsToTimecode(blockStartSec + cue.offsetSec)}`}
                                  style={{ left: `${pct}%` }}
                                  className="absolute top-0 bottom-0 w-1 -translate-x-1/2 bg-amber-500"
                                />
                              );
                            })}
                          </div>
                        </div>

                        <div className="overflow-x-auto border-t border-slate-800/80 pt-2">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead>
                              <tr className="text-[11px] text-slate-400 border-b border-slate-800/70">
                                <th className="py-1.5 pr-3">Corte</th>
                                <th className="py-1.5 px-3">Hora al Aire</th>
                                <th className="py-1.5 px-3">Minuto</th>
                                <th className="py-1.5 px-3">Tanda / Spots Asignados</th>
                                <th className="py-1.5 px-3">Retorno</th>
                                <th className="py-1.5 pl-3 text-right">Estado</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/50">
                              {sortedCues.map((cue, idx) => {
                                const pod = podMap.get(cue.adPodId);
                                const preroll = pod?.prerollOverlapSec ?? 2;
                                const resumeSec = Math.max(0, cue.offsetSec - preroll);
                                const resolvedNames = (cue.resolvedSpotIds || [])
                                  .map((id) => mediaMap.get(id)?.title)
                                  .filter(Boolean);
                                return (
                                  <tr key={cue.id}>
                                    <td className="py-2 pr-3 font-mono text-amber-400">#{idx + 1}</td>
                                    <td className="py-2 px-3 font-mono text-white font-semibold">
                                      {secondsToTimecode(blockStartSec + cue.offsetSec)}
                                    </td>
                                    <td className="py-2 px-3 font-mono text-slate-200">
                                      {secondsToTimecode(cue.offsetSec)}
                                    </td>
                                    <td className="py-2 px-3 text-slate-300">
                                      <div>{pod?.name || 'Tanda no encontrada'}</div>
                                      {resolvedNames.length > 0 && (
                                        <div className="text-[10px] text-slate-400">
                                          {resolvedNames.join(' · ')}
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2 px-3 font-mono text-emerald-300">
                                      {secondsToTimecode(resumeSec)} (-{preroll}s)
                                    </td>
                                    <td className="py-2 pl-3 text-right font-mono">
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
                        Spots entre programas ({standaloneAdBlocks.length})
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
                  {longBlocksWithoutBreaks.length} bloques largos de este día están configurados sin cortes intermedios.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
