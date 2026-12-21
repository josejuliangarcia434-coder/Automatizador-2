import React, { useMemo, useRef, useState } from 'react';
import { FolderPlus, ListMusic, Plus, Trash2 } from 'lucide-react';
import { MediaItem, Playlist, PlaylistCutMode, PlaylistMode } from '../types/broadcast';
import {
  isElectronDesktop,
  scanBrowserFolderFiles,
  scanDesktopFolderWithMeta,
} from '../utils/localMediaScanner';
import { getItemCategoryLabel, inferBaseCategoryFromLabel } from '../utils/mediaCategories';
import { formatDurationCompact, generateId } from '../utils/timecode';

interface PlaylistsViewProps {
  playlists: Playlist[];
  mediaItems: MediaItem[];
  mediaCategories: string[];
  ownerId: string;
  onSavePlaylist: (pl: Playlist, isNew: boolean) => Promise<void>;
  onDeletePlaylist: (
    id: string,
    options?: { deleteExclusiveMedia?: boolean }
  ) => Promise<void>;
  onImportFolderMedia: (items: MediaItem[]) => Promise<MediaItem[]>;
}

export const PlaylistsView: React.FC<PlaylistsViewProps> = ({
  playlists,
  mediaItems,
  mediaCategories,
  ownerId,
  onSavePlaylist,
  onDeletePlaylist,
  onImportFolderMedia,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [mode, setMode] = useState<PlaylistMode>('sequential');
  const [cutMode, setCutMode] = useState<PlaylistCutMode>('hard_cut');
  const [targetSlotStart, setTargetSlotStart] = useState('14:00');
  const [targetSlotEnd, setTargetSlotEnd] = useState('16:00');
  const [isFillerOnly, setIsFillerOnly] = useState(false);
  const [mediaIds, setMediaIds] = useState<string[]>([]);
  const [checklistCategory, setChecklistCategory] = useState<string>('all');
  const [importingFolder, setImportingFolder] = useState(false);
  const [importCategoryLabel, setImportCategoryLabel] = useState<string>(
    mediaCategories[0] || 'Música'
  );
  const [importMsg, setImportMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const inDesktop = isElectronDesktop();

  const mediaMap = useMemo(() => new Map(mediaItems.map((m) => [m.id, m])), [mediaItems]);
  const allCategoryOptions = useMemo(() => {
    const set = new Set<string>(mediaCategories);
    mediaItems.forEach((m) => set.add(getItemCategoryLabel(m)));
    return Array.from(set);
  }, [mediaCategories, mediaItems]);

  const filteredChecklistItems = useMemo(() => {
    if (checklistCategory === 'all') return mediaItems;
    return mediaItems.filter((m) => getItemCategoryLabel(m) === checklistCategory);
  }, [checklistCategory, mediaItems]);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setMode('sequential');
    setCutMode('hard_cut');
    setTargetSlotStart('14:00');
    setTargetSlotEnd('16:00');
    setIsFillerOnly(false);
    setMediaIds([]);
  };

  const handleEdit = (pl: Playlist) => {
    setEditingId(pl.id);
    setName(pl.name);
    setMode(pl.mode);
    setCutMode(pl.cutMode);
    setTargetSlotStart(pl.targetSlotStart);
    setTargetSlotEnd(pl.targetSlotEnd);
    setIsFillerOnly(Boolean(pl.isFillerOnly));
    setMediaIds(pl.mediaIds.filter((id) => mediaMap.has(id)));
  };

  const handleToggleItem = (id: string) => {
    setMediaIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id].slice(0, 200)
    );
  };

  const createPlaylistFromScanned = async (
    folderName: string,
    scanned: { title: string; filePath: string; durationSec: number }[]
  ) => {
    const baseCategory = inferBaseCategoryFromLabel(importCategoryLabel);
    const mediaToSave: MediaItem[] = scanned.map((f) => ({
      id: generateId('med'),
      ownerId,
      title: f.title,
      category: baseCategory,
      categoryLabel: importCategoryLabel,
      filePath: f.filePath,
      durationSec: Math.max(1, f.durationSec),
      vmixInputName: 'Auto',
      allowAdInterrupt: baseCategory === 'program' || baseCategory === 'movie',
    }));

    const resolved = await onImportFolderMedia(mediaToSave);
    const ids = resolved.map((m) => m.id).slice(0, 200);
    const plName = name.trim() || folderName;
    const fillerFlag =
      isFillerOnly || importCategoryLabel.trim().toLowerCase() === 'relleno';

    await onSavePlaylist(
      {
        id: editingId || generateId('pl'),
        ownerId,
        name: plName,
        mode: fillerFlag ? 'shuffle' : mode,
        cutMode,
        targetSlotStart,
        targetSlotEnd,
        mediaIds: ids,
        isFillerOnly: fillerFlag,
      },
      !editingId
    );
    setImportMsg(
      `Playlist "${plName}" creada con ${ids.length} videos importados de la carpeta${fillerFlag ? ' (marcada como Relleno)' : ''}.`
    );
    resetForm();
  };

  const handleImportFolderClick = async () => {
    setImportMsg(null);
    if (inDesktop) {
      setImportingFolder(true);
      try {
        const res = await scanDesktopFolderWithMeta();
        if (res && res.files.length > 0) {
          await createPlaylistFromScanned(res.folderName, res.files);
        }
      } finally {
        setImportingFolder(false);
      }
      return;
    }
    folderInputRef.current?.click();
  };

  const handleBrowserFolderChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    setImportingFolder(true);
    try {
      const res = await scanBrowserFolderFiles(files, 'C:\\vMixMedia\\');
      if (res && res.files.length > 0) {
        await createPlaylistFromScanned(res.folderName, res.files);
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
    await onSavePlaylist(
      {
        id: editingId || generateId('pl'),
        ownerId,
        name: name.trim(),
        mode,
        cutMode,
        targetSlotStart,
        targetSlotEnd,
        mediaIds,
        isFillerOnly,
      },
      isNew
    );
    resetForm();
  };

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">
            Playlists por Horarios Específicos
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Agrupa música, películas, infantil, prédicas o videos cortos manualmente o importa una carpeta completa en 1 clic.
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
            onChange={(e) => void handleBrowserFolderChange(e)}
            className="hidden"
          />
          <select
            value={importCategoryLabel}
            onChange={(e) => setImportCategoryLabel(e.target.value)}
            aria-label="Categoría para carpeta"
            className="bg-[#111827] border border-slate-700 rounded-lg px-2.5 py-2 text-xs text-white"
          >
            {mediaCategories.map((cat) => (
              <option key={cat} value={cat}>
                Categoría: {cat}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={importingFolder}
            onClick={() => void handleImportFolderClick()}
            className="px-3.5 py-2 bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            {importingFolder ? 'Escaneando carpeta...' : 'Importar Carpeta como Playlist'}
          </button>
        </div>
      </div>

      {importMsg && (
        <div className="bg-emerald-950/30 border border-emerald-700/60 rounded-lg px-4 py-2.5 text-xs text-emerald-300">
          {importMsg}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-4"
        >
          <h2 className="font-display text-sm font-semibold text-white">
            {editingId ? 'Editar Playlist' : 'Nueva Playlist Horaria'}
          </h2>

          <div className="space-y-1">
            <label className="text-xs text-slate-300 block">Nombre</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej. Bloque Musical Vespertino"
              className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Hora Inicio Franja</label>
              <input
                type="time"
                value={targetSlotStart}
                onChange={(e) => setTargetSlotStart(e.target.value)}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
              />
            </div>
            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Hora Fin Franja</label>
              <input
                type="time"
                value={targetSlotEnd}
                onChange={(e) => setTargetSlotEnd(e.target.value)}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Orden</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as PlaylistMode)}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
              >
                <option value="sequential">Secuencial</option>
                <option value="shuffle">Aleatorio</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-xs text-slate-300 block">Al llegar hora fin</label>
              <select
                value={cutMode}
                onChange={(e) => setCutMode(e.target.value as PlaylistCutMode)}
                className="w-full bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-2 text-xs text-white"
              >
                <option value="hard_cut">Corte exacto en hora fin</option>
                <option value="finish_current">Terminar clip actual</option>
              </select>
            </div>
          </div>

          <label className="flex items-start gap-2.5 bg-[#0B0F17] border border-slate-800 rounded-lg px-3 py-2.5 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={isFillerOnly}
              onChange={(e) => setIsFillerOnly(e.target.checked)}
              className="accent-amber-500 mt-0.5"
            />
            <span>
              <strong className="text-amber-300 font-medium block">
                Solo usar como Carpeta de Relleno
              </strong>
              <span className="text-[11px] text-slate-400">
                Se usará únicamente para completar los minutos faltantes cuando una programación o bloque no cubra el día completo.
              </span>
            </span>
          </label>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs text-slate-300 block">
                Contenidos en la Playlist ({mediaIds.length})
              </label>
              <div className="flex items-center gap-1.5">
                <select
                  value={checklistCategory}
                  onChange={(e) => setChecklistCategory(e.target.value)}
                  className="bg-[#0B0F17] border border-slate-700 rounded px-2 py-1 text-[11px] text-slate-200"
                >
                  <option value="all">Todas ({mediaItems.length})</option>
                  {allCategoryOptions.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
                {checklistCategory !== 'all' && filteredChecklistItems.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setMediaIds((prev) =>
                        Array.from(
                          new Set([...prev, ...filteredChecklistItems.map((m) => m.id)])
                        ).slice(0, 200)
                      )
                    }
                    className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-amber-300 rounded text-[11px] whitespace-nowrap"
                  >
                    + Todos
                  </button>
                )}
              </div>
            </div>
            <div className="max-h-52 overflow-y-auto bg-[#0B0F17] border border-slate-800 rounded-lg divide-y divide-slate-800/60">
              {filteredChecklistItems.map((m) => (
                <label
                  key={m.id}
                  className="flex items-center justify-between px-3 py-2 text-xs cursor-pointer hover:bg-slate-800/30"
                >
                  <span className="flex items-center gap-2 text-slate-200 truncate">
                    <input
                      type="checkbox"
                      checked={mediaIds.includes(m.id)}
                      onChange={() => handleToggleItem(m.id)}
                      className="accent-amber-500"
                    />
                    <span className="truncate">{m.title}</span>
                  </span>
                  <span className="font-mono text-slate-400 tabular-nums ml-2 shrink-0">
                    {formatDurationCompact(m.durationSec)}
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button
              type="submit"
              className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold rounded-lg flex items-center gap-1.5"
            >
              <Plus className="w-3.5 h-3.5" />
              {editingId ? 'Guardar Cambios' : 'Crear Playlist'}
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
          {playlists.map((pl) => {
            const validMedia = pl.mediaIds
              .map((id) => mediaMap.get(id))
              .filter((m): m is MediaItem => Boolean(m));
            const ghostCount = pl.mediaIds.length - validMedia.length;
            const totalDuration = validMedia.reduce((acc, m) => acc + m.durationSec, 0);
            const otherUsedIds = new Set<string>();
            playlists.forEach((other) => {
              if (other.id === pl.id) return;
              other.mediaIds.forEach((id) => otherUsedIds.add(id));
            });
            const exclusiveCount = validMedia.filter((m) => !otherUsedIds.has(m.id)).length;
            const isConfirmingDel = confirmDeleteId === pl.id;

            return (
              <div
                key={pl.id}
                className="bg-[#111827] border border-slate-800 rounded-xl p-5 space-y-3"
              >
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <ListMusic className="w-4 h-4 text-amber-400" />
                      <h3 className="font-display text-base font-semibold text-white">
                        {pl.name}
                      </h3>
                      {pl.isFillerOnly && (
                        <span className="text-[10px] font-mono uppercase tracking-wide px-2 py-0.5 rounded bg-amber-950/60 border border-amber-700/60 text-amber-300">
                          Solo Relleno
                        </span>
                      )}
                      {ghostCount > 0 && (
                        <span className="text-[10px] px-2 py-0.5 rounded bg-red-950/60 border border-red-700/60 text-red-300">
                          {ghostCount} remanente{ghostCount === 1 ? '' : 's'} borrado{ghostCount === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400 mt-1 font-mono tabular-nums">
                      Franja {pl.targetSlotStart} – {pl.targetSlotEnd} ·{' '}
                      {pl.mode === 'shuffle' ? 'Aleatorio' : 'Secuencial'} ·{' '}
                      {pl.cutMode === 'hard_cut' ? 'Corte exacto' : 'Terminar clip'} ·{' '}
                      {validMedia.length} ítems · {formatDurationCompact(totalDuration)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleEdit(pl)}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs rounded-lg"
                    >
                      Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(isConfirmingDel ? null : pl.id)}
                      aria-label={`Eliminar ${pl.name}`}
                      className="p-1.5 text-slate-500 hover:text-red-400"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {isConfirmingDel && (
                  <div className="bg-red-950/30 border border-red-700/60 rounded-lg p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="text-red-200">
                      ¿Eliminar <strong>{pl.name}</strong>?
                      {exclusiveCount > 0 && ` Tiene ${exclusiveCount} video(s) que no están en otra playlist.`}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          setConfirmDeleteId(null);
                          if (editingId === pl.id) resetForm();
                          await onDeletePlaylist(pl.id, { deleteExclusiveMedia: false });
                          setImportMsg(`Playlist "${pl.name}" eliminada (los archivos se conservan en Catálogo Media).`);
                        }}
                        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg font-medium"
                      >
                        Solo playlist
                      </button>
                      {exclusiveCount > 0 && (
                        <button
                          type="button"
                          onClick={async () => {
                            setConfirmDeleteId(null);
                            if (editingId === pl.id) resetForm();
                            await onDeletePlaylist(pl.id, { deleteExclusiveMedia: true });
                            setImportMsg(`Playlist "${pl.name}" y ${exclusiveCount} archivos exclusivos eliminados.`);
                          }}
                          className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg font-semibold"
                        >
                          Playlist + {exclusiveCount} videos
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2.5 py-1.5 text-slate-300 hover:text-white"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                )}

                <div className="pt-2 border-t border-slate-800/80 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-300">
                  {validMedia.map((m, idx) => (
                    <span key={`${m.id}_${idx}`}>
                      {idx + 1}. {m.title}
                    </span>
                  ))}
                  {validMedia.length === 0 && (
                    <span className="text-slate-500 italic">Sin videos vigentes.</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
