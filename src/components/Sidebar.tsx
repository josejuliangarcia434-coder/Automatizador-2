import React, { useState } from 'react';
import {
  CalendarClock,
  CalendarRange,
  Check,
  Clapperboard,
  ClipboardCheck,
  Eraser,
  Film,
  ListMusic,
  Lock,
  Megaphone,
  Pencil,
  Radio,
  Smartphone,
  Tv,
  Unlock,
  X,
} from 'lucide-react';
import { AppSection, VmixConfig } from '../types/broadcast';
import { pad2 } from '../utils/timecode';

interface SidebarProps {
  activeSection: AppSection;
  onSelectSection: (section: AppSection) => void;
  stationName: string;
  onUpdateStationName: (newName: string) => Promise<void>;
  now: Date;
  isOnAir: boolean;
  isAdBreak: boolean;
  vmixConfig: VmixConfig;
  vmixConnected: boolean;
  onOpenVmixModal: () => void;
  operatorLocked?: boolean;
  onToggleOperatorLock?: () => void;
}

const NAV_ITEMS: { id: AppSection; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'master', label: 'Control Maestro', icon: Radio },
  { id: 'schedule', label: 'Parrilla y Horarios', icon: CalendarClock },
  { id: 'generator', label: 'Generador Semanal/Mes', icon: CalendarRange },
  { id: 'ads', label: 'Publicidad y Retorno', icon: Megaphone },
  { id: 'series', label: 'Series por Capítulos', icon: Clapperboard },
  { id: 'playlists', label: 'Playlists por Horario', icon: ListMusic },
  { id: 'media', label: 'Catálogo Media', icon: Film },
  { id: 'asrun', label: 'Registro As-Run', icon: ClipboardCheck },
  { id: 'cleanup', label: 'Limpieza y Remanentes', icon: Eraser },
  { id: 'remote', label: 'Control Móvil', icon: Smartphone },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeSection,
  onSelectSection,
  stationName,
  onUpdateStationName,
  now,
  isOnAir,
  isAdBreak,
  vmixConfig,
  vmixConnected,
  onOpenVmixModal,
  operatorLocked = false,
  onToggleOperatorLock,
}) => {
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(stationName);
  const clockStr = `${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;

  const handleSaveStationName = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const cleaned = nameDraft.trim();
    if (cleaned) {
      await onUpdateStationName(cleaned);
    }
    setEditingName(false);
  };

  return (
    <aside className="w-[244px] shrink-0 bg-[#0E131D] border-r border-slate-800/80 flex flex-col justify-between select-none">
      <div>
        {/* Station Identity & Master Clock */}
        <div className="px-5 py-5 border-b border-slate-800/80 space-y-3">
          {editingName ? (
            <form onSubmit={(e) => void handleSaveStationName(e)} className="flex items-center gap-1.5">
              <input
                type="text"
                autoFocus
                maxLength={80}
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                aria-label="Nombre del canal"
                className="min-w-0 flex-1 bg-[#080B12] border border-amber-500/70 rounded px-2 py-1 text-xs font-medium text-white focus:outline-none"
              />
              <button
                type="submit"
                aria-label="Guardar nombre del canal"
                className="p-1 text-emerald-400 hover:text-emerald-300"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Cancelar edición"
                onClick={() => {
                  setNameDraft(stationName);
                  setEditingName(false);
                }}
                className="p-1 text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-2 text-slate-100">
              <div className="flex items-center gap-2.5 min-w-0">
                <Tv className="w-5 h-5 text-amber-500 shrink-0" />
                <span className="font-display font-semibold text-base tracking-tight truncate">
                  {stationName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setNameDraft(stationName);
                  setEditingName(true);
                }}
                title="Cambiar nombre del canal"
                aria-label="Cambiar nombre del canal"
                className="p-1 text-slate-400 hover:text-amber-400 rounded transition-colors shrink-0"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="bg-[#080B12] border border-slate-800/90 rounded-lg px-3.5 py-2.5">
            <div className="text-[11px] text-slate-400">Reloj Maestro Local</div>
            <div className="font-mono text-2xl font-semibold tracking-wider text-white tabular-nums mt-0.5">
              {clockStr}
            </div>
            <div className="mt-1.5 flex items-center gap-2 text-xs">
              {isOnAir ? (
                <span className="text-red-400 font-medium flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                  {isAdBreak ? 'Al Aire · Tanda Publicitaria' : 'Al Aire · Emisión Activa'}
                </span>
              ) : (
                <span className="text-slate-400">En Espera · Listo</span>
              )}
            </div>
          </div>
        </div>

        {/* Navigation Links */}
        <nav className="p-3 space-y-1" aria-label="Secciones del automatizador">
          {NAV_ITEMS.filter(
            (item) =>
              !operatorLocked ||
              item.id === 'master' ||
              item.id === 'schedule' ||
              item.id === 'asrun' ||
              item.id === 'remote'
          ).map((item) => {
            const Icon = item.icon;
            const active = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectSection(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap text-left ${
                  active
                    ? 'bg-slate-800/90 text-white border border-slate-700/80'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/40 border border-transparent'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${active ? 'text-amber-400' : 'text-slate-500'}`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      {/* Operator Mode & vMix Connection Summary */}
      <div className="p-3 border-t border-slate-800/80 space-y-2">
        {onToggleOperatorLock && (
          <button
            type="button"
            onClick={onToggleOperatorLock}
            className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-xs font-medium border transition-colors ${
              operatorLocked
                ? 'bg-amber-950/40 border-amber-600/60 text-amber-200'
                : 'bg-[#111827] hover:bg-slate-800/80 border-slate-800 text-slate-300'
            }`}
          >
            <span className="flex items-center gap-2">
              {operatorLocked ? <Lock className="w-3.5 h-3.5 text-amber-400" /> : <Unlock className="w-3.5 h-3.5 text-slate-400" />}
              {operatorLocked ? 'Cabina Protegida' : 'Modo Administrador'}
            </span>
            <span className="text-[10px] font-mono opacity-80">
              {operatorLocked ? 'ON' : 'OFF'}
            </span>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenVmixModal}
          className="w-full text-left px-3.5 py-3 rounded-lg bg-[#111827] hover:bg-slate-800/80 border border-slate-800 transition-colors space-y-1"
        >
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-slate-200">Salida vMix</span>
            <span className={vmixConnected ? 'text-emerald-400 font-medium' : 'text-amber-400'}>
              {vmixConfig.connectionMode === 'simulator'
                ? 'Simulador'
                : vmixConnected
                ? 'Conectado'
                : 'Sin enlace'}
            </span>
          </div>
          <div className="font-mono text-xs text-slate-400 truncate">
            {vmixConfig.host}:{vmixConfig.port} · {vmixConfig.defaultTransition}
          </div>
        </button>
      </div>
    </aside>
  );
};
