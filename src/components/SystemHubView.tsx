import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderSearch,
  HardDrive,
  History,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Lock,
  Monitor,
  Music,
  PlusCircle,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Undo2,
  AlertTriangle,
  Activity,
} from 'lucide-react';
import { GraphicsEnginePanel } from './GraphicsEnginePanel';
import { MediaItem, ScheduleBlock, Series, VmixConfig } from '../types/broadcast';
import {
  applyVmixTitleTexts,
  createVmixBannerPngInput,
  fetchVmixStatus,
  setVmixOverlayState,
  updateVmixBannerPngInput,
  VmixInputInfo,
} from '../utils/vmixApi';
import {
  downloadBannerPng,
  renderBannerPngDataUrl,
} from '../utils/bannerPngRenderer';
import {
  cleanBroadcastSubtitle,
  cleanDisplayTitle,
  downloadVmixTitleXaml,
  isMusicBlock,
} from '../utils/vmixTitleTemplates';
import {
  ActivityEntry,
  AudioCategoryPresets,
  clearActivityLog,
  clearAdminPin,
  clearAllTrash,
  DiskCheckItem,
  hasAdminPin,
  loadActivityLog,
  loadTrashEntries,
  loadV3Settings,
  OverlayAutoRules,
  removeTrashEntry,
  setAdminPin,
  TrashEntry,
  updateAudioCategoryPresets,
  updateBroadcastDayStartHour,
  updateOverlayRules,
  updateTitleTemplatesConfig,
  verifyWorkspaceFilesOnDisk,
  VmixBannerPosition,
  VmixBrowserBannerConfig,
  VmixTitleSlotConfig,
  VmixTitleTemplatesConfig,
} from '../utils/v3WorkspacePrefs';

interface SystemHubViewProps {
  mediaItems: MediaItem[];
  seriesList: Series[];
  vmixConfig?: VmixConfig;
  currentBlock?: ScheduleBlock | null;
  nextBlock?: ScheduleBlock | null;
  onRestoreTrashEntry: (entry: TrashEntry) => Promise<void>;
  onRelinkMediaPath: (mediaId: string, newPath: string, newDurationSec?: number) => Promise<void>;
  onRelinkSeriesEpisodePath: (
    seriesId: string,
    episodeId: string,
    newPath: string,
    newDurationSec?: number
  ) => Promise<void>;
  onPinChanged?: () => void;
  onOperationalPrefsChanged?: () => void;
}

const KIND_LABELS: Record<TrashEntry['kind'], string> = {
  media: 'Video / Audio',
  playlist: 'Playlist',
  adPod: 'Tanda Publicitaria',
  series: 'Serie',
  dayTemplate: 'Plantilla',
  scheduleDay: 'Parrilla',
};

function formatRelativeTime(tsMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 60) return 'hace unos segundos';
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `hace ${min} min`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `hace ${hr} h`;
  const days = Math.floor(hr / 24);
  return `hace ${days} día${days === 1 ? '' : 's'}`;
}

export const SystemHubView: React.FC<SystemHubViewProps> = ({
  mediaItems,
  seriesList,
  vmixConfig,
  currentBlock,
  nextBlock,
  onRestoreTrashEntry,
  onRelinkMediaPath,
  onRelinkSeriesEpisodePath,
  onPinChanged,
  onOperationalPrefsChanged,
}) => {
  const [subTab, setSubTab] = useState<'broadcast' | 'disk' | 'trash' | 'overlays' | 'graphics' | 'pin' | 'activity'>('broadcast');
  const [notice, setNotice] = useState<string | null>(null);

  // Broadcast Day & Audio Presets
  const [dayStartHour, setDayStartHour] = useState<number>(() => loadV3Settings().broadcastDayStartHour);
  const [audioPresets, setAudioPresets] = useState<AudioCategoryPresets>(
    () => loadV3Settings().audioCategoryPresets
  );

  // Disk checker
  const [diskBusy, setDiskBusy] = useState(false);
  const [diskMode, setDiskMode] = useState<'desktop' | 'web' | null>(null);
  const [diskItems, setDiskItems] = useState<DiskCheckItem[] | null>(null);
  const [showOnlyMissing, setShowOnlyMissing] = useState(true);

  // Recycle bin
  const [trash, setTrash] = useState<TrashEntry[]>(() => loadTrashEntries());
  const [confirmClearTrash, setConfirmClearTrash] = useState(false);

  // Overlay rules & Lower-Third Title templates
  const [overlayRules, setOverlayRules] = useState<OverlayAutoRules>(
    () => loadV3Settings().overlayRules
  );
  const [titleTemplates, setTitleTemplates] = useState<VmixTitleTemplatesConfig>(
    () => loadV3Settings().titleTemplates
  );
  const [vmixDetectedInputs, setVmixDetectedInputs] = useState<VmixInputInfo[]>([]);
  const [scanningVmixTitles, setScanningVmixTitles] = useState(false);
  const [creatingBannerInput, setCreatingBannerInput] = useState(false);

  const persistTitleTemplates = (next: VmixTitleTemplatesConfig) => {
    setTitleTemplates(next);
    updateTitleTemplatesConfig(next);
    onOperationalPrefsChanged?.();
  };

  const updateBrowserBanner = (patch: Partial<VmixBrowserBannerConfig>) => {
    persistTitleTemplates({
      ...titleTemplates,
      browserBanner: { ...titleTemplates.browserBanner, ...patch },
    });
  };

  const updateTitleSlot = (
    slotKey: 'nowPlaying' | 'upNext',
    patch: Partial<VmixTitleSlotConfig>
  ) => {
    persistTitleTemplates({
      ...titleTemplates,
      [slotKey]: { ...titleTemplates[slotKey], ...patch },
    });
  };

  const handleCreatePngBannerInVmix = async () => {
    if (!vmixConfig) return;
    setCreatingBannerInput(true);
    try {
      const activeClean = currentBlock
        ? cleanDisplayTitle(currentBlock.title) || currentBlock.title
        : 'Canal en Emisión';
      const dataUrl = renderBannerPngDataUrl({
        mode: 'now',
        label: 'ESTÁS VIENDO',
        title: activeClean,
        subtitle: cleanBroadcastSubtitle(currentBlock, mediaItems),
        position: titleTemplates.browserBanner.position,
      });
      const res = await createVmixBannerPngInput(vmixConfig, dataUrl);
      if (res.ok && res.inputNumber) {
        updateBrowserBanner({ inputNumber: res.inputNumber, enabled: true });
        setNotice(
          `Banner PNG creado en vMix como Input #${res.inputNumber} (Imagen nativa, no navegador web).`
        );
      } else {
        setNotice(res.detail);
      }
    } finally {
      setCreatingBannerInput(false);
    }
  };

  const handleDownloadSampleBannerPng = () => {
    const activeClean = currentBlock
      ? cleanDisplayTitle(currentBlock.title) || currentBlock.title
      : 'Santa Misa Dominical';
    downloadBannerPng(
      {
        mode: 'now',
        label: 'ESTÁS VIENDO',
        title: activeClean,
        subtitle: cleanBroadcastSubtitle(currentBlock, mediaItems),
        position: titleTemplates.browserBanner.position,
      },
      'canalflow_banner_prueba.png'
    );
    setNotice('PNG transparente 1920x1080 descargado.');
  };

  const handleTestPngBanner = async (mode: 'now' | 'music' | 'next' | 'hide') => {
    if (!vmixConfig) return;
    const bb = titleTemplates.browserBanner;
    if (mode === 'hide') {
      const outRes = await setVmixOverlayState(vmixConfig, false, bb.overlayChannel);
      setNotice(
        outRes.ok
          ? `Banner ocultado (Overlay Ch ${bb.overlayChannel}).`
          : `No se pudo ocultar el banner: ${outRes.detail}`
      );
      return;
    }

    const activeClean = currentBlock
      ? cleanDisplayTitle(currentBlock.title) || currentBlock.title
      : 'Santa Misa Dominical';
    const nextClean = nextBlock
      ? cleanDisplayTitle(nextBlock.title) || nextBlock.title
      : 'Santo Rosario';

    const opts =
      mode === 'music'
        ? {
            mode: 'music' as const,
            label: 'ESTÁS VIENDO',
            title: titleTemplates.musicFillerLabel || 'Espacio Musical',
            subtitle: activeClean,
            position: bb.position,
          }
        : mode === 'next'
        ? {
            mode: 'next' as const,
            label: 'A CONTINUACIÓN',
            title: nextClean,
            subtitle: nextBlock ? nextBlock.startTime.slice(0, 5) : '16:00',
            position: bb.position,
          }
        : {
            mode: 'now' as const,
            label: 'ESTÁS VIENDO',
            title: activeClean,
            subtitle: cleanBroadcastSubtitle(currentBlock, mediaItems),
            position: bb.position,
          };

    const dataUrl = renderBannerPngDataUrl(opts);
    const setRes = await updateVmixBannerPngInput(vmixConfig, bb.inputNumber, dataUrl);
    if (!setRes.ok) {
      setNotice(setRes.detail);
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 140));
    const inRes = await setVmixOverlayState(vmixConfig, true, bb.overlayChannel, bb.inputNumber);
    setNotice(
      inRes.ok
        ? `Banner PNG actualizado y mostrado en Input #${bb.inputNumber} (Overlay ${bb.overlayChannel}): ${opts.title}`
        : `No se pudo mostrar el overlay: ${inRes.detail}`
    );
  };

  const handleScanVmixTitleInputs = async () => {
    if (!vmixConfig) return;
    setScanningVmixTitles(true);
    try {
      const res = await fetchVmixStatus(vmixConfig);
      if (!res.connected) {
        setNotice(`No se pudo conectar a vMix (${res.error || 'sin respuesta'}).`);
        return;
      }
      setVmixDetectedInputs(res.inputs);

      // Auto-fill exact detected vMix XML field names for slots that are still blank
      const pickFields = (slot: VmixTitleSlotConfig) => {
        const inp = res.inputs.find((i) => i.number === slot.inputNumber);
        const fields = inp?.textFields || [];
        if (fields.length === 0) return slot;
        const autoTitle = fields.find(
          (f) => f.name && /titulo|title|headline|programa/i.test(f.name) && !/etiqueta|label/i.test(f.name)
        )?.name || fields[fields.length >= 3 ? 1 : 0]?.name;
        const autoSub = fields.find(
          (f) =>
            f.name &&
            f.name !== autoTitle &&
            /subtitulo|subtitle|hora|description|desc|detalle/i.test(f.name) &&
            !/etiqueta|label/i.test(f.name)
        )?.name || fields[fields.length >= 3 ? 2 : 1]?.name;
        return {
          ...slot,
          titleField: slot.titleField.trim() || autoTitle || slot.titleField,
          subtitleField: slot.subtitleField.trim() || autoSub || slot.subtitleField,
        };
      };
      persistTitleTemplates({
        ...titleTemplates,
        nowPlaying: pickFields(titleTemplates.nowPlaying),
        upNext: pickFields(titleTemplates.upNext),
      });

      const titleCount = res.inputs.filter((i) => (i.textFields?.length || 0) > 0).length;
      setNotice(
        `Se detectaron ${res.inputs.length} inputs en vMix (${titleCount} con campos de texto editables).`
      );
    } finally {
      setScanningVmixTitles(false);
    }
  };

  const handleTestTitleSlot = async (
    slotKey: 'nowPlaying' | 'upNext',
    visible: boolean
  ) => {
    if (!vmixConfig) return;
    const slot = titleTemplates[slotKey];
    const label = slotKey === 'nowPlaying' ? 'Estás viendo' : 'A continuación';
    let overlayTarget: number | string = slot.inputNumber;
    let textNote = '';

    if (visible) {
      const targetBlk = slotKey === 'nowPlaying' ? currentBlock : nextBlock;
      const targetIsMusic = isMusicBlock(targetBlk, mediaItems);
      const cleaned = targetBlk ? cleanDisplayTitle(targetBlk.title) || targetBlk.title : '';
      const testHeadline = targetBlk
        ? titleTemplates.showMusicFiller && targetIsMusic
          ? titleTemplates.musicFillerLabel || 'Espacio Musical'
          : cleaned
        : slotKey === 'nowPlaying'
        ? 'Programa de Prueba'
        : 'Siguiente Programa';
      const testSubtitle =
        slotKey === 'nowPlaying'
          ? targetBlk
            ? titleTemplates.showMusicFiller && targetIsMusic
              ? cleaned
              : cleanBroadcastSubtitle(targetBlk, mediaItems)
            : ''
          : targetBlk
          ? targetBlk.startTime.slice(0, 5)
          : '16:00';

      const textRes = await applyVmixTitleTexts(vmixConfig, slot.inputNumber, {
        preferredTitleField: slot.titleField,
        preferredSubtitleField: slot.subtitleField,
        headline: testHeadline,
        subtitle: testSubtitle,
        knownInputs: vmixDetectedInputs,
        verifyAfterWrite: true,
      });
      if (textRes.inputs && textRes.inputs.length > 0) {
        setVmixDetectedInputs(textRes.inputs);
      }
      overlayTarget = textRes.targetRef || slot.inputNumber;
      textNote = ` · ${textRes.detail}`;
    }

    const res = await setVmixOverlayState(
      vmixConfig,
      visible,
      slot.overlayChannel,
      overlayTarget
    );
    setNotice(
      res.ok
        ? `${label} (Overlay ${slot.overlayChannel}, Input #${slot.inputNumber}): ${visible ? 'activado' : 'ocultado'}${textNote}`
        : `No se pudo enviar ${label}: ${res.detail}`
    );
  };

  const handleDownloadTitleXaml = (slotKey: 'nowPlaying' | 'upNext') => {
    const dl = downloadVmixTitleXaml(slotKey);
    const curSlot = titleTemplates[slotKey];
    // Auto-fill matching vMix XAML field names if the operator left them blank
    if (!curSlot.titleField.trim() || !curSlot.subtitleField.trim()) {
      updateTitleSlot(slotKey, {
        titleField: curSlot.titleField.trim() || dl.titleField,
        subtitleField: curSlot.subtitleField.trim() || dl.subtitleField,
      });
    }
    setNotice(
      `Descargado ${dl.fileName}. Agrégalo en vMix → Añadir Input → Title / XAML (campos: ${dl.titleField} y ${dl.subtitleField}).`
    );
  };

  // PIN
  const [pinEnabled, setPinEnabled] = useState<boolean>(() => hasAdminPin());
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);

  // Activity log
  const [activity, setActivity] = useState<ActivityEntry[]>(() => loadActivityLog());
  const [activityFilter, setActivityFilter] = useState<'all' | 'PC' | 'Móvil'>('all');

  const missingDiskItems = useMemo(
    () => (diskItems || []).filter((i) => !i.exists),
    [diskItems]
  );

  const visibleDiskItems = useMemo(() => {
    const base = diskItems || [];
    return showOnlyMissing ? base.filter((i) => !i.exists) : base;
  }, [diskItems, showOnlyMissing]);

  const filteredActivity = useMemo(
    () =>
      activityFilter === 'all' ? activity : activity.filter((a) => a.source === activityFilter),
    [activity, activityFilter]
  );

  const handleRunDiskCheck = async () => {
    setDiskBusy(true);
    try {
      const res = await verifyWorkspaceFilesOnDisk(mediaItems, seriesList);
      setDiskMode(res.mode);
      setDiskItems(res.items);
      const missingCount = res.items.filter((i) => !i.exists).length;
      setNotice(
        missingCount === 0
          ? `Verificación lista: todos los archivos (${res.items.length}) tienen rutas válidas.`
          : `Se detectaron ${missingCount} archivo(s) con ruta faltante o no encontrada.`
      );
    } finally {
      setDiskBusy(false);
    }
  };

  const handleRelink = async (item: DiskCheckItem) => {
    const desktop = (
      window as unknown as {
        canalflowDesktop?: {
          pickVideoFiles?: () => Promise<
            { name: string; filePath: string; durationSec?: number }[]
          >;
        };
      }
    ).canalflowDesktop;

    let chosenPath = '';
    let chosenDur: number | undefined;
    if (desktop?.pickVideoFiles) {
      const picked = await desktop.pickVideoFiles();
      if (!picked || picked.length === 0) return;
      chosenPath = picked[0].filePath;
      chosenDur = picked[0].durationSec;
    } else {
      const manual = window.prompt('Pega la nueva ruta completa del archivo en la PC:', item.filePath);
      if (!manual || !manual.trim()) return;
      chosenPath = manual.trim();
    }

    if (item.kind === 'media') {
      await onRelinkMediaPath(item.id, chosenPath, chosenDur);
    } else if (item.seriesId && item.episodeId) {
      await onRelinkSeriesEpisodePath(item.seriesId, item.episodeId, chosenPath, chosenDur);
    }

    setDiskItems((prev) =>
      prev
        ? prev.map((it) =>
            it.id === item.id ? { ...it, filePath: chosenPath, exists: true } : it
          )
        : prev
    );
    setNotice(`Archivo reubicado: "${item.label}".`);
  };

  const handleRestore = async (entry: TrashEntry) => {
    await onRestoreTrashEntry(entry);
    const updated = removeTrashEntry(entry.trashId);
    setTrash(updated);
    setActivity(loadActivityLog());
    setNotice(`Restaurado: ${entry.title} (${KIND_LABELS[entry.kind]}).`);
  };

  const handleToggleOverlayRule = (key: keyof OverlayAutoRules) => {
    const next = updateOverlayRules({ [key]: !overlayRules[key] }).overlayRules;
    setOverlayRules(next);
    onOperationalPrefsChanged?.();
    setNotice('Regla automática de logo guardada y sincronizada.');
  };

  const handleSavePin = async (e: React.FormEvent) => {
    e.preventDefault();
    setPinError(null);
    if (!/^\d{4,6}$/.test(newPin.trim())) {
      setPinError('El PIN debe tener entre 4 y 6 dígitos numéricos.');
      return;
    }
    if (newPin.trim() !== confirmPin.trim()) {
      setPinError('Los PIN no coinciden.');
      return;
    }
    await setAdminPin(newPin.trim());
    setPinEnabled(true);
    setNewPin('');
    setConfirmPin('');
    onPinChanged?.();
    setNotice('PIN de administrador configurado. Se pedirá al desbloquear la cabina.');
  };

  const handleRemovePin = () => {
    clearAdminPin();
    setPinEnabled(false);
    setPinError(null);
    onPinChanged?.();
    setNotice('PIN de administrador desactivado.');
  };

  return (
    <div className="space-y-6">
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-amber-400 shrink-0" />
            <h1 className="font-display text-xl font-bold text-white">Sistema v3</h1>
          </div>
          <p className="text-xs text-slate-400 max-w-2xl">
            Verificador real de rutas en disco, papelera de reciclaje (7 días), automatización de
            logo por bloque, PIN de cabina e historial de cambios PC vs. Móvil.
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: 'broadcast', label: 'Jornada y Audio', icon: Activity },
              { id: 'disk', label: 'Archivos PC', icon: HardDrive },
              { id: 'trash', label: `Papelera (${trash.length})`, icon: Undo2 },
              { id: 'overlays', label: 'Logo y Títulos', icon: Layers },
              { id: 'graphics', label: 'Motor Gráfico', icon: Sparkles },
              { id: 'pin', label: 'PIN Cabina', icon: KeyRound },
              { id: 'activity', label: 'Actividad', icon: History },
            ] as const
          ).map((t) => {
            const Icon = t.icon;
            const active = subTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSubTab(t.id);
                  if (t.id === 'trash') setTrash(loadTrashEntries());
                  if (t.id === 'activity') setActivity(loadActivityLog());
                }}
                className={`px-3 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors border ${
                  active
                    ? 'bg-amber-600/20 border-amber-500/60 text-amber-200'
                    : 'bg-[#0B0F17] border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {notice && (
        <div className="bg-emerald-950/40 border border-emerald-700/70 rounded-lg px-4 py-2.5 text-xs text-emerald-200 flex items-center justify-between gap-2">
          <span className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            {notice}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="underline shrink-0">
            Cerrar
          </button>
        </div>
      )}

      {/* 0. Broadcast Day Rollover & Audio Category Presets (Synced PC <-> Mobile) */}
      {subTab === 'broadcast' && (
        <section className="bg-[#101218] border border-white/[0.07] rounded-xl p-5 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 pb-4 border-b border-white/[0.07]">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Jornada de emisión y balance de audio
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Guardado localmente en esta PC. Permite cruzar medianoche sin cortar programas nocturnos.
              </p>
            </div>
            <span className="text-[11px] font-mono text-emerald-400 shrink-0">
              100% Local
            </span>
          </div>

          <div className="space-y-2 max-w-md">
            <label className="text-xs font-medium text-slate-200 block">
              Hora de inicio del día de emisión
            </label>
            <select
              value={dayStartHour}
              onChange={(e) => {
                const h = Number(e.target.value) || 0;
                setDayStartHour(h);
                updateBroadcastDayStartHour(h);
                onOperationalPrefsChanged?.();
                setNotice(`Día de emisión configurado para iniciar a las ${String(h).padStart(2, '0')}:00.`);
              }}
              className="w-full bg-[#090A0D] border border-white/10 rounded-lg px-3 py-2 text-xs font-mono text-white"
            >
              {[0, 3, 4, 5, 6, 7, 8].map((h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00 — {String((h + 23) % 24).padStart(2, '0')}:59
                  {h === 5 ? ' (Recomendado TV)' : h === 0 ? ' (Medianoche)' : ''}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-slate-500">
              Los programas emitidos después de medianoche y antes de esta hora siguen perteneciendo a la jornada anterior.
            </p>
          </div>

          <div className="space-y-3 pt-2 border-t border-white/[0.07]">
            <div>
              <h3 className="text-xs font-semibold text-white">
                Balance de audio por categoría (0–100% en vMix)
              </h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Ajuste automático de nivel al enviar cada tipo de contenido al aire (evita comerciales más altos que el programa).
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {(
                [
                  { key: 'program', label: 'Programas / Series' },
                  { key: 'movie', label: 'Películas' },
                  { key: 'ad', label: 'Publicidad / Spots' },
                  { key: 'bumper', label: 'Cortos / Relleno' },
                  { key: 'live', label: 'Señal En Vivo' },
                ] as const
              ).map((item) => (
                <div
                  key={item.key}
                  className="bg-[#090A0D] border border-white/[0.07] rounded-lg p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-200 font-medium">{item.label}</span>
                    <span className="font-mono text-amber-400 tabular-nums">
                      {audioPresets[item.key]}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={audioPresets[item.key]}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      setAudioPresets((prev) => ({ ...prev, [item.key]: val }));
                    }}
                    onMouseUp={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      updateAudioCategoryPresets({ [item.key]: val });
                      onOperationalPrefsChanged?.();
                      setNotice(`Nivel de ${item.label} fijado en ${val}%.`);
                    }}
                    onTouchEnd={(e) => {
                      const val = Number((e.target as HTMLInputElement).value);
                      updateAudioCategoryPresets({ [item.key]: val });
                      onOperationalPrefsChanged?.();
                    }}
                    className="w-full accent-amber-500"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="text-[11px] text-slate-500 pt-2 border-t border-white/[0.07]">
            <strong className="text-slate-300">Guardado local en esta PC:</strong> cortes IN/OUT, reglas de logo, día de emisión, niveles por categoría, reglas de tráfico, PIN de cabina, verificador de rutas en disco, papelera e historial.
          </div>
        </section>
      )}

      {/* 1. Disk Verifier */}
      {subTab === 'disk' && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="text-sm font-semibold text-white">
                Verificador de archivos en el disco de la PC
              </h2>
              <p className="text-xs text-slate-400">
                Revisa todos los videos del Catálogo Media y capítulos de Series para detectar
                archivos movidos o borrados antes de que salgan al aire.
              </p>
            </div>
            <button
              type="button"
              disabled={diskBusy}
              onClick={() => void handleRunDiskCheck()}
              className="px-4 py-2.5 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-2 shrink-0"
            >
              {diskBusy ? (
                <RefreshCw className="w-4 h-4 animate-spin" />
              ) : (
                <FolderSearch className="w-4 h-4" />
              )}
              Escanear rutas ahora
            </button>
          </div>

          {diskItems === null ? (
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-6 text-center text-xs text-slate-400">
              Pulsa <strong className="text-white">Escanear rutas ahora</strong> para comprobar{' '}
              {mediaItems.length} archivos de catálogo y{' '}
              {seriesList.reduce((acc, s) => acc + s.episodes.length, 0)} capítulos de series.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-slate-300">
                  Modo:{' '}
                  <strong className="text-white">
                    {diskMode === 'desktop' ? 'Verificación real en disco PC' : 'Validación de formato web'}
                  </strong>{' '}
                  · {diskItems.length - missingDiskItems.length} OK ·{' '}
                  <span className={missingDiskItems.length > 0 ? 'text-red-400 font-semibold' : 'text-emerald-400'}>
                    {missingDiskItems.length} faltante(s)
                  </span>
                </span>
                <label className="inline-flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showOnlyMissing}
                    onChange={(e) => setShowOnlyMissing(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Mostrar solo faltantes
                </label>
              </div>

              {visibleDiskItems.length === 0 ? (
                <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-4 text-xs text-emerald-400 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  Sin archivos faltantes en este momento.
                </div>
              ) : (
                <div className="bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/80 max-h-96 overflow-y-auto">
                  {visibleDiskItems.map((it) => (
                    <div
                      key={it.id}
                      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          {it.exists ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                          ) : (
                            <AlertTriangle className="w-3.5 h-3.5 text-red-400 shrink-0" />
                          )}
                          <span className="font-medium text-white truncate">{it.label}</span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 truncate mt-0.5 pl-5">
                          {it.filePath || '(Sin ruta configurada)'}
                        </div>
                      </div>
                      {!it.exists && (
                        <button
                          type="button"
                          onClick={() => void handleRelink(it)}
                          className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-amber-300 text-[11px] font-medium shrink-0"
                        >
                          Reubicar
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 2. 7-Day Recycle Bin */}
      {subTab === 'trash' && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Papelera de reciclaje (conservación de 7 días)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Recupera videos, playlists, tandas, series o plantillas que se hayan borrado por
                accidente.
              </p>
            </div>
            {trash.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  if (!confirmClearTrash) {
                    setConfirmClearTrash(true);
                    return;
                  }
                  clearAllTrash();
                  setTrash([]);
                  setConfirmClearTrash(false);
                  setNotice('Papelera vaciada.');
                }}
                className={`px-3 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 ${
                  confirmClearTrash
                    ? 'bg-red-600 text-white'
                    : 'bg-slate-800 text-red-300 hover:bg-slate-700'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                {confirmClearTrash ? '¿Confirmar vaciar?' : 'Vaciar papelera'}
              </button>
            )}
          </div>

          {trash.length === 0 ? (
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-6 text-center text-xs text-slate-400">
              La papelera está vacía. Todo elemento eliminado se guardará aquí automáticamente por 7
              días.
            </div>
          ) : (
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/80 max-h-[420px] overflow-y-auto">
              {trash.map((entry) => (
                <div
                  key={entry.trashId}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-medium text-white truncate">{entry.title}</div>
                    <div className="text-[11px] text-slate-400 mt-0.5">
                      {KIND_LABELS[entry.kind]} · {entry.source} · {formatRelativeTime(entry.deletedAtMs)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRestore(entry)}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 shrink-0"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restaurar
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 3. Overlay Automation Rules */}
      {subTab === 'overlays' && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-semibold text-white">
              Automatización de logo / mosca por tipo de bloque
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Aplica automáticamente cuando los overlays estén activos en Configurar vMix.
            </p>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {(
              [
                {
                  key: 'showOnPrograms',
                  title: 'Mostrar logo en programas, películas y series',
                  desc: 'Enciende el canal de overlay al entrar o retornar a contenido regular.',
                },
                {
                  key: 'hideOnAds',
                  title: 'Ocultar logo durante tandas publicitarias',
                  desc: 'Mantiene limpios los comerciales y lo vuelve a encender al terminar.',
                },
                {
                  key: 'hideOnLive',
                  title: 'Ocultar logo en transmisiones En Vivo',
                  desc: 'Útil cuando la cámara o señal en vivo (Misa/Rosario) ya trae su propio logo.',
                },
                {
                  key: 'hideOnBumpers',
                  title: 'Ocultar logo en cortos y rellenos',
                  desc: 'Evita encimar la mosca sobre identificadores de estación o cortinillas.',
                },
              ] as const
            ).map((opt) => (
              <label
                key={opt.key}
                className="flex items-start gap-3 bg-[#0B0F17] border border-slate-800 rounded-xl p-4 cursor-pointer hover:border-slate-700 transition-colors"
              >
                <input
                  type="checkbox"
                  checked={overlayRules[opt.key]}
                  onChange={() => handleToggleOverlayRule(opt.key)}
                  className="mt-0.5 w-4 h-4 accent-amber-500 shrink-0"
                />
                <div className="space-y-0.5">
                  <div className="text-xs font-semibold text-white">{opt.title}</div>
                  <div className="text-[11px] text-slate-400 leading-relaxed">{opt.desc}</div>
                </div>
              </label>
            ))}
          </div>

          <div className="pt-5 border-t border-slate-800 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  Títulos automáticos: «Estás viendo», «Espacio Musical» y «A continuación»
                </h3>
                <p className="text-xs text-slate-400 mt-0.5 max-w-2xl">
                  Durante cualquier bloque <strong className="text-slate-200">En Vivo</strong> quedan completamente desactivados (cero órdenes enviadas a vMix).
                </p>
              </div>
              <div className="inline-flex rounded-lg bg-[#0B0F17] border border-slate-800 p-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => persistTitleTemplates({ ...titleTemplates, mode: 'browser' })}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    titleTemplates.mode === 'browser'
                      ? 'bg-amber-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  Banner PNG
                </button>
                <button
                  type="button"
                  onClick={() => persistTitleTemplates({ ...titleTemplates, mode: 'xaml' })}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                    titleTemplates.mode === 'xaml'
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                  XAML (Avanzado)
                </button>
              </div>
            </div>

            {titleTemplates.mode === 'browser' ? (
              <div className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 max-w-xl">
                    <div className="text-xs font-semibold text-white">
                      Un solo Input de Imagen PNG transparente nativa (no navegador web)
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Genera un PNG 1920x1080 real con el nombre del video y lo actualiza mediante <strong className="text-slate-200">SetImage</strong>. Cero XAML, cero pantalla negra y nunca interfiere con <strong className="text-slate-200">overlays.uno</strong> ni otros títulos web en vMix.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-100 cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={titleTemplates.browserBanner.enabled}
                      onChange={(e) => updateBrowserBanner({ enabled: e.target.checked })}
                      className="accent-amber-500 w-4 h-4"
                    />
                    Banner automático activo
                  </label>
                </div>

                {/* Live Visual Preview */}
                <div className="rounded-lg bg-[#05070B] border border-slate-800/80 p-4 flex items-center justify-between gap-4 overflow-hidden">
                  <div className="flex items-stretch rounded-lg overflow-hidden bg-[#0B0F17] border border-white/20 shadow-lg max-w-md w-full">
                    <div className="w-2 shrink-0 bg-gradient-to-b from-amber-400 to-amber-600" />
                    <div className="px-4 py-2.5 min-w-0">
                      <div className="flex items-center gap-1.5 mb-0.5">
                        <span className="w-2 h-2 rounded-full bg-red-500 shrink-0" />
                        <span className="text-[10px] font-bold tracking-[0.08em] uppercase text-amber-400">
                          ESTÁS VIENDO
                        </span>
                      </div>
                      <div className="text-sm font-bold text-white truncate">
                        {currentBlock
                          ? isMusicBlock(currentBlock, mediaItems) && titleTemplates.showMusicFiller
                            ? titleTemplates.musicFillerLabel || 'Espacio Musical'
                            : cleanDisplayTitle(currentBlock.title) || currentBlock.title
                          : 'Nombre del programa actual'}
                      </div>
                      {(() => {
                        const previewSub = currentBlock
                          ? isMusicBlock(currentBlock, mediaItems) && titleTemplates.showMusicFiller
                            ? cleanDisplayTitle(currentBlock.title) || currentBlock.title
                            : cleanBroadcastSubtitle(currentBlock, mediaItems)
                          : '';
                        return previewSub ? (
                          <div className="text-[11px] text-slate-300 truncate">{previewSub}</div>
                        ) : null;
                      })()}
                    </div>
                  </div>
                  <div className="hidden sm:flex flex-col gap-1.5 shrink-0">
                    {vmixConfig && (
                      <button
                        type="button"
                        disabled={creatingBannerInput}
                        onClick={() => void handleCreatePngBannerInVmix()}
                        className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        {creatingBannerInput ? 'Creando...' : 'Crear Banner PNG en vMix'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleDownloadSampleBannerPng}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-medium inline-flex items-center justify-center gap-1.5"
                    >
                      <Download className="w-3 h-3" />
                      Descargar PNG de prueba
                    </button>
                  </div>
                </div>

                <div className="sm:hidden flex flex-wrap gap-2">
                  {vmixConfig && (
                    <button
                      type="button"
                      disabled={creatingBannerInput}
                      onClick={() => void handleCreatePngBannerInVmix()}
                      className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <PlusCircle className="w-3.5 h-3.5" />
                      {creatingBannerInput ? 'Creando...' : 'Crear Banner PNG en vMix'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleDownloadSampleBannerPng}
                    className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Descargar PNG de prueba
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400 block">Input # en vMix</label>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={titleTemplates.browserBanner.inputNumber}
                      onChange={(e) =>
                        updateBrowserBanner({
                          inputNumber: Math.max(1, Math.min(200, Number(e.target.value) || 1)),
                        })
                      }
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400 block">Overlay Ch.</label>
                    <select
                      value={titleTemplates.browserBanner.overlayChannel}
                      onChange={(e) =>
                        updateBrowserBanner({ overlayChannel: Number(e.target.value) || 2 })
                      }
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    >
                      {[1, 2, 3, 4, 5, 6, 7, 8].map((ch) => (
                        <option key={ch} value={ch}>
                          Ch {ch}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400 block">Duración (s)</label>
                    <input
                      type="number"
                      min={3}
                      max={60}
                      value={titleTemplates.browserBanner.durationSec}
                      onChange={(e) =>
                        updateBrowserBanner({
                          durationSec: Math.max(3, Math.min(60, Number(e.target.value) || 12)),
                        })
                      }
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400 block">Posición</label>
                    <select
                      value={titleTemplates.browserBanner.position}
                      onChange={(e) =>
                        updateBrowserBanner({ position: e.target.value as VmixBannerPosition })
                      }
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                    >
                      <option value="bottom-left">Abajo izquierda</option>
                      <option value="bottom-right">Abajo derecha</option>
                      <option value="top-left">Arriba izquierda</option>
                      <option value="top-right">Arriba derecha</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400 block">
                      Mostrar tras iniciar (seg)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={180}
                      value={titleTemplates.nowPlayingDelaySec}
                      onChange={(e) =>
                        persistTitleTemplates({
                          ...titleTemplates,
                          nowPlayingDelaySec: Math.max(0, Math.min(180, Math.round(Number(e.target.value)) || 0)),
                        })
                      }
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400 block">
                      Repetir «Estás viendo» (min, 0 = 1 vez)
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={120}
                      value={titleTemplates.nowPlayingRepeatMin}
                      onChange={(e) =>
                        persistTitleTemplates({
                          ...titleTemplates,
                          nowPlayingRepeatMin: Math.max(0, Math.min(120, Math.round(Number(e.target.value)) || 0)),
                        })
                      }
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="text-[11px] text-slate-400 block">
                      Anticipación «A continuación» (seg)
                    </label>
                    <input
                      type="number"
                      min={10}
                      max={300}
                      value={titleTemplates.upNextLeadSec}
                      onChange={(e) =>
                        persistTitleTemplates({
                          ...titleTemplates,
                          upNextLeadSec: Math.max(10, Math.min(300, Math.round(Number(e.target.value)) || 10)),
                        })
                      }
                      className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                    />
                  </div>
                </div>

                {vmixConfig && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleTestPngBanner('now')}
                      className="px-3 py-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-200 text-[11px] font-semibold"
                    >
                      Probar Estás viendo
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTestPngBanner('music')}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-200 text-[11px] font-semibold inline-flex items-center gap-1"
                    >
                      <Music className="w-3 h-3" />
                      Probar Espacio Musical
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTestPngBanner('next')}
                      className="px-3 py-1.5 rounded-lg bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-sky-200 text-[11px] font-semibold"
                    >
                      Probar A continuación
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTestPngBanner('hide')}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium"
                    >
                      Ocultar
                    </button>
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleDownloadTitleXaml('nowPlaying')}
                    className="px-3 py-2 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-xs font-medium text-amber-200 inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    XAML Estás viendo
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadTitleXaml('upNext')}
                    className="px-3 py-2 rounded-lg bg-sky-600/20 hover:bg-sky-600/30 border border-sky-500/40 text-xs font-medium text-sky-200 inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" />
                    XAML A continuación
                  </button>
                  {vmixConfig && (
                    <button
                      type="button"
                      disabled={scanningVmixTitles}
                      onClick={() => void handleScanVmixTitleInputs()}
                      className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-xs font-medium text-slate-100 inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${scanningVmixTitles ? 'animate-spin' : ''}`} />
                      {scanningVmixTitles ? 'Leyendo vMix...' : 'Detectar inputs de vMix'}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {(
                    [
                      {
                        key: 'nowPlaying' as const,
                        title: 'Plantilla 1: Estás viendo',
                        desc: 'Se activa una vez al comenzar cada programa y se oculta sola.',
                        timingLabel: 'Mostrar tras iniciar (seg)',
                        timingValue: titleTemplates.nowPlayingDelaySec,
                        onTimingChange: (v: number) =>
                          persistTitleTemplates({
                            ...titleTemplates,
                            nowPlayingDelaySec: Math.max(0, Math.min(180, Math.round(v) || 0)),
                          }),
                      },
                      {
                        key: 'upNext' as const,
                        title: 'Plantilla 2: A continuación',
                        desc: 'Se activa una vez antes de terminar el programa anunciando el siguiente.',
                        timingLabel: 'Anticipación antes de terminar (seg)',
                        timingValue: titleTemplates.upNextLeadSec,
                        onTimingChange: (v: number) =>
                          persistTitleTemplates({
                            ...titleTemplates,
                            upNextLeadSec: Math.max(10, Math.min(300, Math.round(v) || 10)),
                          }),
                      },
                    ]
                  ).map((meta) => {
                    const slot = titleTemplates[meta.key];
                    const selectedInputObj = vmixDetectedInputs.find(
                      (inp) => inp.number === slot.inputNumber
                    );
                    const textFields = selectedInputObj?.textFields || [];
                    return (
                      <div
                        key={meta.key}
                        className="bg-[#0B0F17] border border-slate-800 rounded-xl p-4 space-y-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-xs font-semibold text-white">{meta.title}</div>
                            <div className="text-[11px] text-slate-400 mt-0.5">{meta.desc}</div>
                          </div>
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-200 cursor-pointer shrink-0">
                            <input
                              type="checkbox"
                              checked={slot.enabled}
                              onChange={(e) =>
                                updateTitleSlot(meta.key, { enabled: e.target.checked })
                              }
                              className="accent-amber-500 w-4 h-4"
                            />
                            Activo
                          </label>
                        </div>

                        {vmixDetectedInputs.length > 0 && (
                          <div className="space-y-1">
                            <label className="text-[11px] text-slate-400 block">
                              Elegir input cargado en vMix
                            </label>
                            <select
                              value={slot.inputNumber}
                              onChange={(e) => {
                                const nextNum = Number(e.target.value) || slot.inputNumber;
                                const chosen = vmixDetectedInputs.find((i) => i.number === nextNum);
                                const fields = chosen?.textFields || [];
                                const autoTitle = fields.find((f) =>
                                  /titulo|title|headline|programa/i.test(f.name)
                                )?.name;
                                const autoSub = fields.find(
                                  (f) =>
                                    f.name !== autoTitle &&
                                    /subtitulo|subtitle|hora|description|desc|detalle/i.test(f.name)
                                )?.name;
                                updateTitleSlot(meta.key, {
                                  inputNumber: nextNum,
                                  ...(autoTitle ? { titleField: autoTitle } : {}),
                                  ...(autoSub ? { subtitleField: autoSub } : {}),
                                });
                              }}
                              className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
                            >
                              {vmixDetectedInputs.map((inp) => (
                                <option key={`${meta.key}_${inp.number}`} value={inp.number}>
                                  #{inp.number} — {inp.title} ({inp.type})
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div className="grid grid-cols-3 gap-2.5">
                          <div className="space-y-1">
                            <label className="text-[11px] text-slate-400 block">Input #</label>
                            <input
                              type="number"
                              min={1}
                              max={200}
                              value={slot.inputNumber}
                              onChange={(e) =>
                                updateTitleSlot(meta.key, {
                                  inputNumber: Math.max(1, Math.min(200, Number(e.target.value) || 1)),
                                })
                              }
                              className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-[11px] text-slate-400 block">Overlay Ch.</label>
                            <select
                              value={slot.overlayChannel}
                              onChange={(e) =>
                                updateTitleSlot(meta.key, {
                                  overlayChannel: Number(e.target.value) || 2,
                                })
                              }
                              className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                            >
                              {[1, 2, 3, 4, 5, 6, 7, 8].map((ch) => (
                                <option key={ch} value={ch}>
                                  Ch {ch}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="space-y-1">
                            <label className="text-[11px] text-slate-400 block">Duración (s)</label>
                            <input
                              type="number"
                              min={3}
                              max={60}
                              value={slot.durationSec}
                              onChange={(e) =>
                                updateTitleSlot(meta.key, {
                                  durationSec: Math.max(3, Math.min(60, Number(e.target.value) || 12)),
                                })
                              }
                              className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                            />
                          </div>
                        </div>

                        <div className={`grid gap-2.5 ${meta.key === 'nowPlaying' ? 'grid-cols-2' : 'grid-cols-1'}`}>
                          <div className="space-y-1">
                            <label className="text-[11px] text-slate-400 block">
                              {meta.timingLabel}
                            </label>
                            <input
                              type="number"
                              min={meta.key === 'nowPlaying' ? 0 : 10}
                              max={meta.key === 'nowPlaying' ? 180 : 300}
                              value={meta.timingValue}
                              onChange={(e) => meta.onTimingChange(Number(e.target.value))}
                              className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                            />
                          </div>
                          {meta.key === 'nowPlaying' && (
                            <div className="space-y-1">
                              <label className="text-[11px] text-slate-400 block">
                                Repetir cada (min, 0 = 1 vez)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={120}
                                value={titleTemplates.nowPlayingRepeatMin}
                                onChange={(e) =>
                                  persistTitleTemplates({
                                    ...titleTemplates,
                                    nowPlayingRepeatMin: Math.max(
                                      0,
                                      Math.min(120, Math.round(Number(e.target.value)) || 0)
                                    ),
                                  })
                                }
                                className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white"
                              />
                            </div>
                          )}
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <div className="space-y-1">
                            <label className="text-[11px] text-slate-400 block">
                              Campo título (opcional)
                            </label>
                            <input
                              type="text"
                              list={`fields_${meta.key}`}
                              value={slot.titleField}
                              onChange={(e) =>
                                updateTitleSlot(meta.key, { titleField: e.target.value })
                              }
                              placeholder="Vacío = autodetección"
                              className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white placeholder:text-slate-500"
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-[11px] text-slate-400 block">
                              Campo subtítulo / hora (opcional)
                            </label>
                            <input
                              type="text"
                              list={`fields_${meta.key}`}
                              value={slot.subtitleField}
                              onChange={(e) =>
                                updateTitleSlot(meta.key, { subtitleField: e.target.value })
                              }
                              placeholder="Vacío = autodetección"
                              className="w-full bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs font-mono text-white placeholder:text-slate-500"
                            />
                          </div>
                          {textFields.length > 0 && (
                            <datalist id={`fields_${meta.key}`}>
                              {textFields.map((f) => (
                                <option key={`${f.index}_${f.name}`} value={f.name} />
                              ))}
                            </datalist>
                          )}
                        </div>

                        {selectedInputObj && (
                          <div
                            className={`rounded-lg px-2.5 py-2 text-[11px] border ${
                              textFields.length > 0
                                ? 'bg-emerald-950/20 border-emerald-800/60 text-emerald-200'
                                : 'bg-amber-950/25 border-amber-700/60 text-amber-200'
                            }`}
                          >
                            {textFields.length > 0 ? (
                              <div className="space-y-0.5">
                                <div className="font-medium">
                                  Campos detectados en Input #{selectedInputObj.number}:
                                </div>
                                <div className="font-mono text-[10px] text-emerald-300/90 break-words">
                                  {textFields
                                    .map((f) => `[${f.index}] ${f.name || '(sin nombre)'}="${f.value}"`)
                                    .join(' · ')}
                                </div>
                              </div>
                            ) : (
                              <span>
                                Este Input #{selectedInputObj.number} ({selectedInputObj.type}) no expone campos de texto editables en vMix.
                              </span>
                            )}
                          </div>
                        )}

                        {vmixConfig && (
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => void handleTestTitleSlot(meta.key, true)}
                              className="px-3 py-1.5 rounded-lg bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-200 text-[11px] font-semibold"
                            >
                              Probar IN
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleTestTitleSlot(meta.key, false)}
                              className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-medium"
                            >
                              Ocultar OUT
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={titleTemplates.hideOnAds}
                  onChange={(e) =>
                    persistTitleTemplates({ ...titleTemplates, hideOnAds: e.target.checked })
                  }
                  className="accent-amber-500"
                />
                Ocultar y no activar durante publicidad
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={titleTemplates.hideOnBumpers}
                  onChange={(e) =>
                    persistTitleTemplates({ ...titleTemplates, hideOnBumpers: e.target.checked })
                  }
                  className="accent-amber-500"
                />
                Ocultar en cortinillas / identificadores
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={titleTemplates.showMusicFiller}
                  onChange={(e) =>
                    persistTitleTemplates({ ...titleTemplates, showMusicFiller: e.target.checked })
                  }
                  className="accent-emerald-500"
                />
                En rellenos musicales mostrar:
              </label>
              <input
                type="text"
                maxLength={60}
                value={titleTemplates.musicFillerLabel}
                onChange={(e) =>
                  persistTitleTemplates({ ...titleTemplates, musicFillerLabel: e.target.value })
                }
                placeholder="Espacio Musical"
                className="bg-[#0B0F17] border border-slate-700 rounded-lg px-2.5 py-1 text-xs text-white w-44"
              />
            </div>
          </div>
        </section>
      )}

      {/* 4. Admin PIN Lock */}
      {subTab === 'pin' && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4 max-w-lg">
          <div className="flex items-start gap-3">
            <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                PIN para proteger Modo Administrador
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Cuando la cabina está protegida, se solicitará este PIN para desbloquear la edición
                de parrillas, borrados y configuración de vMix.
              </p>
            </div>
          </div>

          <div className="text-xs px-3.5 py-2.5 rounded-lg bg-[#0B0F17] border border-slate-800 flex items-center justify-between">
            <span className="text-slate-300">Estado actual</span>
            <span className={pinEnabled ? 'text-emerald-400 font-semibold' : 'text-slate-400'}>
              {pinEnabled ? 'PIN Activo' : 'Sin PIN (libre)'}
            </span>
          </div>

          <form onSubmit={(e) => void handleSavePin(e)} className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">Nuevo PIN (4–6 dígitos)</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••"
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-white tracking-widest focus:outline-none focus:border-amber-500"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] text-slate-400">Confirmar PIN</label>
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
                  placeholder="••••"
                  className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-sm font-mono text-white tracking-widest focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            {pinError && <div className="text-xs text-red-400">{pinError}</div>}

            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold"
              >
                {pinEnabled ? 'Cambiar PIN' : 'Activar PIN'}
              </button>
              {pinEnabled && (
                <button
                  type="button"
                  onClick={handleRemovePin}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-red-300 text-xs font-medium"
                >
                  Quitar PIN
                </button>
              )}
            </div>
          </form>
        </section>
      )}

      {/* 5. Activity Log (PC vs Mobile) */}
      {subTab === 'activity' && (
        <section className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <Activity className="w-5 h-5 text-sky-400 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-white">Registro de actividad</h2>
                <p className="text-xs text-slate-400 mt-0.5">
                  Historial reciente de cambios, borrados, restauraciones y órdenes remotas.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              {(['all', 'PC', 'Móvil'] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setActivityFilter(f)}
                  className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border ${
                    activityFilter === f
                      ? 'bg-slate-700 border-slate-600 text-white'
                      : 'bg-[#0B0F17] border-slate-800 text-slate-400'
                  }`}
                >
                  {f === 'all' ? 'Todos' : f}
                </button>
              ))}
              {activity.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    clearActivityLog();
                    setActivity([]);
                  }}
                  className="px-2.5 py-1.5 rounded-lg text-[11px] text-red-300 bg-[#0B0F17] border border-slate-800 hover:bg-slate-800"
                >
                  Limpiar
                </button>
              )}
            </div>
          </div>

          {filteredActivity.length === 0 ? (
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg p-6 text-center text-xs text-slate-400">
              Aún no hay actividad registrada con este filtro.
            </div>
          ) : (
            <div className="bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/80 max-h-[420px] overflow-y-auto">
              {filteredActivity.map((entry) => (
                <div key={entry.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {entry.source === 'Móvil' ? (
                      <Smartphone className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    ) : (
                      <Monitor className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                    )}
                    <div className="min-w-0">
                      <div className="text-white font-medium truncate">
                        {entry.action}{' '}
                        <span className="text-slate-400 font-normal">· {entry.detail}</span>
                      </div>
                    </div>
                  </div>
                  <span className="text-[11px] font-mono text-slate-500 shrink-0 whitespace-nowrap">
                    {formatRelativeTime(entry.timestampMs)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {subTab === 'graphics' && (
        <GraphicsEnginePanel
          vmixConfig={vmixConfig}
          currentBlock={currentBlock}
          nextBlock={nextBlock}
          mediaItems={mediaItems}
          onNotice={(msg) => setNotice(msg)}
        />
      )}
    </div>
  );
};
