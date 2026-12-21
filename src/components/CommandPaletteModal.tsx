import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarClock,
  CalendarRange,
  Clapperboard,
  ClipboardCheck,
  Eraser,
  Film,
  ListMusic,
  Megaphone,
  Radio,
  Search,
  Settings,
  Smartphone,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import {
  AppSection,
  MediaItem,
  Playlist,
  ScheduleDay,
  Series,
} from '../types/broadcast';
import { formatDateSpanish, getDateKey } from '../utils/timecode';

interface CommandPaletteModalProps {
  open: boolean;
  onClose: () => void;
  onSelectSection: (section: AppSection) => void;
  onOpenScheduleDate: (dateKey: string) => void;
  onOpenVmixModal: () => void;
  onOpenInstantDay: () => void;
  operatorLocked: boolean;
  scheduleDays: ScheduleDay[];
  seriesList: Series[];
  playlists: Playlist[];
  mediaItems: MediaItem[];
}

interface PaletteResult {
  id: string;
  group: string;
  title: string;
  subtitle: string;
  icon: React.ComponentType<{ className?: string }>;
  onRun: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  open,
  onClose,
  onSelectSection,
  onOpenScheduleDate,
  onOpenVmixModal,
  onOpenInstantDay,
  operatorLocked,
  scheduleDays,
  seriesList,
  playlists,
  mediaItems,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setSelectedIndex(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open]);

  const allResults = useMemo<PaletteResult[]>(() => {
    const out: PaletteResult[] = [];
    const pushNav = (
      id: AppSection,
      title: string,
      subtitle: string,
      icon: React.ComponentType<{ className?: string }>,
      adminOnly = false
    ) => {
      if (operatorLocked && adminOnly) return;
      out.push({
        id: `nav_${id}`,
        group: 'Secciones',
        title,
        subtitle,
        icon,
        onRun: () => {
          onSelectSection(id);
          onClose();
        },
      });
    };

    pushNav('master', 'Control Maestro', 'Emisión en vivo, Al Aire y Siguiente', Radio);
    pushNav('schedule', 'Parrilla y Horarios', 'Línea de tiempo 24h y escaleta por fecha', CalendarClock);
    pushNav('generator', 'Generador Semanal / Mes', 'Plantillas automáticas y bloques', CalendarRange, true);
    pushNav('ads', 'Publicidad y Retorno', 'Tandas, spots y reglas de separación', Megaphone, true);
    pushNav('series', 'Series por Capítulos', 'Días de emisión y orden T/E', Clapperboard, true);
    pushNav('playlists', 'Playlists por Horario', 'Listas secuenciales, aleatorias y relleno', ListMusic, true);
    pushNav('media', 'Catálogo Media', 'Videos, categorías y puntos In/Out', Film, true);
    pushNav('asrun', 'Registro As-Run', 'Auditoría de lo emitido', ClipboardCheck);
    pushNav('cleanup', 'Limpieza y Remanentes', 'Días pasados, referencias rotas y duplicados', Eraser, true);
    pushNav('system', 'Sistema v3', 'Papelera 7 días, Actividad, Rutas, PIN y Logo', Wrench, true);
    pushNav('remote', 'Control Móvil', 'Enlace QR y sincronización con el celular', Smartphone);

    const todayKey = getDateKey(new Date());
    out.push({
      id: 'act_today',
      group: 'Acciones rápidas',
      title: 'Ir a la parrilla de Hoy',
      subtitle: formatDateSpanish(todayKey),
      icon: CalendarClock,
      onRun: () => {
        onOpenScheduleDate(todayKey);
        onClose();
      },
    });
    out.push({
      id: 'act_instant',
      group: 'Acciones rápidas',
      title: 'Programar y Emitir ahora mismo',
      subtitle: 'Abrir Día Instantáneo',
      icon: Zap,
      onRun: () => {
        onOpenInstantDay();
        onClose();
      },
    });
    if (!operatorLocked) {
      out.push({
        id: 'act_vmix',
        group: 'Acciones rápidas',
        title: 'Configurar vMix y Respaldos',
        subtitle: 'Conexión, transiciones, emergencia y auto-inicio',
        icon: Settings,
        onRun: () => {
          onOpenVmixModal();
          onClose();
        },
      });
    }

    scheduleDays.slice(0, 14).forEach((d) => {
      out.push({
        id: `day_${d.dateKey}`,
        group: 'Parrillas guardadas',
        title: `${d.dateKey} · ${formatDateSpanish(d.dateKey)}`,
        subtitle: `${d.blocks.length} bloques programados`,
        icon: CalendarClock,
        onRun: () => {
          onOpenScheduleDate(d.dateKey);
          onClose();
        },
      });
    });

    if (!operatorLocked) {
      seriesList.forEach((s) => {
        out.push({
          id: `ser_${s.id}`,
          group: 'Series',
          title: s.title,
          subtitle: `${s.episodes.length} capítulos`,
          icon: Clapperboard,
          onRun: () => {
            onSelectSection('series');
            onClose();
          },
        });
      });

      playlists.forEach((p) => {
        out.push({
          id: `pl_${p.id}`,
          group: 'Playlists',
          title: p.name,
          subtitle: `${p.mediaIds.length} elementos · ${p.mode === 'shuffle' ? 'Aleatorio' : 'Secuencial'}`,
          icon: ListMusic,
          onRun: () => {
            onSelectSection('playlists');
            onClose();
          },
        });
      });

      mediaItems.slice(0, 120).forEach((m) => {
        out.push({
          id: `med_${m.id}`,
          group: 'Catálogo Media',
          title: m.title,
          subtitle: m.filePath || m.categoryLabel || m.category,
          icon: Film,
          onRun: () => {
            onSelectSection('media');
            onClose();
          },
        });
      });
    }

    return out;
  }, [
    mediaItems,
    onClose,
    onOpenInstantDay,
    onOpenScheduleDate,
    onOpenVmixModal,
    onSelectSection,
    operatorLocked,
    playlists,
    scheduleDays,
    seriesList,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allResults.slice(0, 16);
    return allResults
      .filter(
        (r) =>
          r.title.toLowerCase().includes(q) ||
          r.subtitle.toLowerCase().includes(q) ||
          r.group.toLowerCase().includes(q)
      )
      .slice(0, 18);
  }, [allResults, query]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!open) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => Math.min(Math.max(0, filtered.length - 1), prev + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => Math.max(0, prev - 1));
    } else if (e.key === 'Enter' && filtered[selectedIndex]) {
      e.preventDefault();
      filtered[selectedIndex].onRun();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-start justify-center pt-[12vh] p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-[#0E131D] border border-slate-700/90 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-slate-800">
          <Search className="w-4 h-4 text-amber-400 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Ir a sección, fecha, serie, playlist o video..."
            aria-label="Buscador rápido"
            className="flex-1 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar buscador rápido"
            className="p-1 text-slate-400 hover:text-white rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2 space-y-1">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-500">
              No se encontraron coincidencias para "{query}".
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === selectedIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={item.onRun}
                  className={`w-full text-left flex items-center gap-3 px-3 py-2.5 rounded-xl transition-colors ${
                    active ? 'bg-slate-800 text-white' : 'text-slate-300 hover:bg-slate-800/60'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${active ? 'text-amber-400' : 'text-slate-500'}`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-medium truncate">{item.title}</div>
                    <div className="text-[11px] text-slate-400 truncate">{item.subtitle}</div>
                  </div>
                  <span className="text-[10px] text-slate-500 shrink-0">{item.group}</span>
                </button>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-slate-800 flex items-center justify-between text-[11px] text-slate-500">
          <span>↑↓ mover · Enter abrir · Esc cerrar</span>
          <span className="font-mono">Ctrl + K</span>
        </div>
      </div>
    </div>
  );
};
