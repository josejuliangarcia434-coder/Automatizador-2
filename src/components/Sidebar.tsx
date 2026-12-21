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
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Radio,
  ShieldCheck,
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
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  hasPin?: boolean;
}

interface NavGroup {
  label: string;
  items: {
    id: AppSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    operatorAllowed?: boolean;
  }[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Emisión',
    items: [
      { id: 'master', label: 'Control Maestro', icon: Radio, operatorAllowed: true },
      { id: 'schedule', label: 'Parrilla y Horarios', icon: CalendarClock, operatorAllowed: true },
      { id: 'asrun', label: 'Registro As-Run', icon: ClipboardCheck, operatorAllowed: true },
    ],
  },
  {
    label: 'Programación',
    items: [
      { id: 'generator', label: 'Generador Mensual', icon: CalendarRange },
      { id: 'ads', label: 'Publicidad y Retorno', icon: Megaphone },
      { id: 'series', label: 'Series por Capítulos', icon: Clapperboard },
      { id: 'playlists', label: 'Playlists por Horario', icon: ListMusic },
    ],
  },
  {
    label: 'Biblioteca',
    items: [{ id: 'media', label: 'Catálogo Media', icon: Film }],
  },
  {
    label: 'Sistema',
    items: [
      { id: 'cleanup', label: 'Limpieza y Remanentes', icon: Eraser },
      { id: 'system', label: 'Sistema y Audio', icon: ShieldCheck },
      { id: 'remote', label: 'Control Móvil', icon: Smartphone, operatorAllowed: true },
    ],
  },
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
  collapsed = false,
  onToggleCollapse,
  hasPin = false,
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
    <aside
      className={`${
        collapsed ? 'w-[72px]' : 'w-[244px]'
      } shrink-0 bg-[#0C0E13] border-r border-white/[0.07] flex flex-col justify-between select-none transition-all duration-200`}
    >
      <div className="flex-1 min-h-0 overflow-y-auto">
        {/* Station Identity & Master Clock */}
        <div
          className={`${
            collapsed ? 'px-2.5 py-4' : 'px-4 py-4'
          } border-b border-white/[0.07] space-y-3`}
        >
          {collapsed ? (
            <div className="flex flex-col items-center gap-2.5">
              <button
                type="button"
                onClick={onToggleCollapse}
                title="Expandir menú lateral"
                aria-label="Expandir menú lateral"
                className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.06] transition-colors"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
              <div
                className={`w-2.5 h-2.5 rounded-full ${
                  isOnAir ? 'bg-rose-500 animate-pulse' : 'bg-slate-700'
                }`}
                title={isOnAir ? 'Al Aire' : 'En Espera'}
              />
            </div>
          ) : (
            <>
              {editingName ? (
                <form onSubmit={(e) => void handleSaveStationName(e)} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    autoFocus
                    maxLength={80}
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    aria-label="Nombre del canal"
                    className="min-w-0 flex-1 bg-[#08090C] border border-amber-500/70 rounded px-2 py-1 text-xs font-medium text-white focus:outline-none"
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
                  <div className="flex items-center gap-2 min-w-0">
                    <Tv className="w-4 h-4 text-amber-500 shrink-0" />
                    <span className="font-display font-semibold text-sm tracking-tight truncate">
                      {stationName}
                    </span>
                  </div>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setNameDraft(stationName);
                        setEditingName(true);
                      }}
                      title="Cambiar nombre del canal"
                      aria-label="Cambiar nombre del canal"
                      className="p-1 text-slate-500 hover:text-amber-400 rounded transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {onToggleCollapse && (
                      <button
                        type="button"
                        onClick={onToggleCollapse}
                        title="Contraer menú lateral"
                        aria-label="Contraer menú lateral"
                        className="hidden lg:inline-flex p-1 text-slate-500 hover:text-white rounded transition-colors"
                      >
                        <PanelLeftClose className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="bg-[#090A0D] border border-white/[0.07] rounded-lg px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-slate-500">
                  <span>Reloj Maestro</span>
                  <span
                    className={`flex items-center gap-1.5 font-semibold ${
                      isOnAir
                        ? isAdBreak
                          ? 'text-amber-400'
                          : 'text-rose-400'
                        : 'text-slate-500'
                    }`}
                  >
                    {isOnAir && (
                      <span
                        className={`inline-block w-1.5 h-1.5 rounded-full ${
                          isAdBreak ? 'bg-amber-400' : 'bg-rose-500 animate-pulse'
                        }`}
                      />
                    )}
                    {isOnAir ? (isAdBreak ? 'Tanda' : 'On Air') : 'Listo'}
                  </span>
                </div>
                <div className="font-mono text-[26px] leading-tight font-semibold tracking-wider text-white tabular-nums mt-0.5">
                  {clockStr}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Grouped Navigation Links */}
        <nav className={collapsed ? 'p-2 space-y-2' : 'p-3 space-y-4'} aria-label="Secciones del automatizador">
          {NAV_GROUPS.map((group) => {
            const visibleItems = group.items.filter((item) => !operatorLocked || item.operatorAllowed);
            if (visibleItems.length === 0) return null;
            return (
              <div key={group.label} className="space-y-1">
                {!collapsed && (
                  <div className="px-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-500">
                    {group.label}
                  </div>
                )}
                <div className="space-y-0.5">
                  {visibleItems.map((item) => {
                    const Icon = item.icon;
                    const active = activeSection === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onSelectSection(item.id)}
                        title={collapsed ? item.label : undefined}
                        className={`w-full flex items-center ${
                          collapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3 py-2'
                        } rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 text-left ${
                          active
                            ? 'bg-white/[0.07] text-white border border-white/[0.1]'
                            : 'text-slate-400 hover:text-slate-100 hover:bg-white/[0.04] border border-transparent'
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 ${active ? 'text-amber-400' : 'text-slate-500'}`}
                        />
                        {!collapsed && <span className="truncate">{item.label}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>
      </div>

      {/* Operator Mode & vMix Connection Summary */}
      <div className="p-2.5 border-t border-white/[0.07] space-y-2">
        {onToggleOperatorLock && (
          <button
            type="button"
            onClick={onToggleOperatorLock}
            title={
              operatorLocked
                ? hasPin
                  ? 'Desbloquear cabina (requiere PIN)'
                  : 'Desbloquear modo administrador'
                : 'Activar modo Cabina Protegida'
            }
            className={`w-full flex items-center ${
              collapsed ? 'justify-center px-2 py-2' : 'justify-between px-3 py-2'
            } rounded-lg text-xs font-medium border transition-colors whitespace-nowrap shrink-0 ${
              operatorLocked
                ? 'bg-amber-950/35 border-amber-500/40 text-amber-200'
                : 'bg-[#101218] hover:bg-white/[0.05] border-white/[0.07] text-slate-300'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              {operatorLocked ? (
                <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              ) : (
                <Unlock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
              {!collapsed && (
                <span className="truncate">
                  {operatorLocked ? 'Cabina Protegida' : 'Modo Admin'}
                </span>
              )}
            </span>
            {!collapsed && (
              <span className="text-[10px] font-mono text-slate-500 shrink-0">
                {operatorLocked ? (hasPin ? 'PIN' : 'ON') : 'OFF'}
              </span>
            )}
          </button>
        )}

        <button
          type="button"
          onClick={onOpenVmixModal}
          title={collapsed ? `Salida vMix · ${vmixConfig.host}:${vmixConfig.port}` : undefined}
          className={`w-full ${
            collapsed ? 'p-2 flex justify-center' : 'text-left px-3 py-2.5 space-y-0.5'
          } rounded-lg bg-[#101218] hover:bg-white/[0.05] border border-white/[0.07] transition-colors`}
        >
          {collapsed ? (
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                vmixConnected ? 'bg-emerald-500' : 'bg-amber-500'
              }`}
            />
          ) : (
            <>
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-medium text-slate-200 whitespace-nowrap">Salida vMix</span>
                <span
                  className={`whitespace-nowrap shrink-0 font-medium ${
                    vmixConnected ? 'text-emerald-400' : 'text-amber-400'
                  }`}
                >
                  {vmixConfig.connectionMode === 'simulator'
                    ? 'Simulador'
                    : vmixConnected
                    ? 'Conectado'
                    : 'Sin enlace'}
                </span>
              </div>
              <div className="font-mono text-[11px] text-slate-500 truncate">
                {vmixConfig.host}:{vmixConfig.port}
              </div>
            </>
          )}
        </button>
      </div>
    </aside>
  );
};
