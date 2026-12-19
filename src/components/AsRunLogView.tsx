import React, { useMemo, useState } from 'react';
import { BarChart3, ClipboardCheck, Download, Search, Trash2 } from 'lucide-react';
import { AsRunEventType, AsRunLogEntry, MediaItem } from '../types/broadcast';
import { formatDurationCompact, getDateKey } from '../utils/timecode';
import { getSpotRule, TrafficConfig } from '../utils/trafficConfig';

interface AsRunLogViewProps {
  logs: AsRunLogEntry[];
  mediaItems?: MediaItem[];
  trafficConfig?: TrafficConfig;
  onClearLogs: () => void;
}

const EVENT_LABELS: Record<AsRunEventType, string> = {
  PROGRAM_START: 'Inicio Programa',
  LIVE_START: 'Señal EN VIVO',
  FIXED_START: 'Horario Fijo',
  AD_BREAK_START: 'Corte Publicitario',
  AD_SPOT_AIRED: 'Spot Emitido',
  PROGRAM_RESUME: 'Retorno Programa',
  OVERLAY_TOGGLE: 'Overlay / Logo',
  VMIX_SYNC: 'Sincronía vMix',
  DAILY_REFRESH: 'Videos Diarios',
  EMERGENCY_FALLBACK: 'Cortinilla Emergencia',
};

export const AsRunLogView: React.FC<AsRunLogViewProps> = ({
  logs,
  mediaItems = [],
  trafficConfig,
  onClearLogs,
}) => {
  const [dateFilter, setDateFilter] = useState<string>(getDateKey(new Date()));
  const [showAllDates, setShowAllDates] = useState<boolean>(false);
  const [search, setSearch] = useState('');
  const [onlyAds, setOnlyAds] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((entry) => {
      if (!showAllDates && entry.dateKey !== dateFilter) return false;
      if (onlyAds && entry.eventType !== 'AD_SPOT_AIRED' && entry.eventType !== 'AD_BREAK_START') {
        return false;
      }
      if (
        q &&
        !entry.title.toLowerCase().includes(q) &&
        !entry.subtitle.toLowerCase().includes(q) &&
        !entry.notes.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [dateFilter, logs, onlyAds, search, showAllDates]);

  const spotCount = useMemo(
    () => filtered.filter((e) => e.eventType === 'AD_SPOT_AIRED').length,
    [filtered]
  );

  // Commercial Traffic Reconciliation (As-Run vs configured caps/advertisers)
  const reconciliationRows = useMemo(() => {
    const pathToMedia = new Map<string, MediaItem>();
    mediaItems.forEach((m) => pathToMedia.set(m.filePath.trim().toLowerCase(), m));

    const map = new Map<
      string,
      {
        key: string;
        title: string;
        advertiser: string;
        sector: string;
        plays: number;
        totalSec: number;
        dailyCap: number;
      }
    >();

    for (const entry of filtered) {
      if (entry.eventType !== 'AD_SPOT_AIRED') continue;
      const pKey = entry.filePath.trim().toLowerCase() || entry.title.toLowerCase();
      const matched = pathToMedia.get(pKey);
      const rule = matched && trafficConfig ? getSpotRule(trafficConfig, matched.id) : null;
      const existing = map.get(pKey) || {
        key: pKey,
        title: entry.title,
        advertiser: rule?.advertiser || 'Sin asignar',
        sector: rule?.sector || 'General',
        plays: 0,
        totalSec: 0,
        dailyCap: rule?.maxPlaysPerDay || 0,
      };
      existing.plays += 1;
      existing.totalSec += Math.max(0, entry.durationSec || 0);
      map.set(pKey, existing);
    }

    return Array.from(map.values()).sort((a, b) => b.plays - a.plays);
  }, [filtered, mediaItems, trafficConfig]);

  const totalCommercialSec = useMemo(
    () => reconciliationRows.reduce((acc, r) => acc + r.totalSec, 0),
    [reconciliationRows]
  );

  const handleExportCsv = () => {
    const header = 'Fecha,Hora,Evento,Titulo,Detalle,Categoria,DuracionSeg,InputVmix,Archivo,Notas';
    const rows = filtered.map((e) => {
      const esc = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      return [
        esc(e.dateKey),
        esc(e.timestamp),
        esc(EVENT_LABELS[e.eventType]),
        esc(e.title),
        esc(e.subtitle),
        esc(e.category),
        e.durationSec,
        esc(e.vmixInput),
        esc(e.filePath),
        esc(e.notes),
      ].join(',');
    });
    const csv = [header, ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `canalflow_asrun_${showAllDates ? 'completo' : dateFilter}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-semibold text-white">
            Registro Certificado de Emisión (As-Run Log)
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Auditoría con fecha y hora exacta de cada programa, disparo fijo, spot comercial y conciliación publicitaria · {filtered.length} eventos · {spotCount} spots ({formatDurationCompact(totalCommercialSec)})
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-semibold rounded-lg flex items-center gap-2 whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Exportar Certificado CSV
          </button>
          <button
            type="button"
            onClick={onClearLogs}
            disabled={logs.length === 0}
            className="px-3 py-2 bg-[#111827] hover:bg-slate-800 border border-slate-700 disabled:opacity-40 text-slate-300 text-xs rounded-lg flex items-center gap-1.5 whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Limpiar
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar spot, programa o nota..."
              className="bg-[#0B0F17] border border-slate-700 rounded-lg pl-8 pr-3 py-2 text-xs text-white focus:outline-none focus:border-amber-500"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={onlyAds}
              onChange={(e) => setOnlyAds(e.target.checked)}
              className="accent-amber-500"
            />
            Solo Publicidad / Spots
          </label>
        </div>

        <div className="flex items-center gap-3">
          <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={showAllDates}
              onChange={(e) => setShowAllDates(e.target.checked)}
              className="accent-amber-500"
            />
            Todas las fechas
          </label>
          {!showAllDates && (
            <input
              type="date"
              value={dateFilter}
              onChange={(e) => setDateFilter(e.target.value)}
              className="bg-[#0B0F17] border border-slate-700 rounded-lg px-3 py-1.5 text-xs font-mono text-white"
            />
          )}
        </div>
      </div>

      {/* Commercial Reconciliation Summary */}
      {reconciliationRows.length > 0 && (
        <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
            <h2 className="font-display text-sm font-semibold text-white flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-amber-400" />
              Conciliación Publicitaria ({showAllDates ? 'Histórico' : dateFilter})
            </h2>
            <span className="text-[11px] font-mono text-slate-400">
              {reconciliationRows.length} spots distintos · {formatDurationCompact(totalCommercialSec)} al aire
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                  <th className="py-2 px-4">Spot</th>
                  <th className="py-2 px-3">Anunciante</th>
                  <th className="py-2 px-3">Rubro</th>
                  <th className="py-2 px-3 text-right">Emisiones</th>
                  <th className="py-2 px-3 text-right">Tope Diario</th>
                  <th className="py-2 px-4 text-right">Tiempo Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {reconciliationRows.map((row) => (
                  <tr key={row.key}>
                    <td className="py-2 px-4 font-medium text-white">{row.title}</td>
                    <td className="py-2 px-3 text-slate-300">{row.advertiser}</td>
                    <td className="py-2 px-3 text-slate-400">{row.sector}</td>
                    <td className="py-2 px-3 text-right font-mono text-amber-300 tabular-nums">
                      {row.plays}
                    </td>
                    <td className="py-2 px-3 text-right font-mono text-slate-400 tabular-nums">
                      {row.dailyCap > 0 && !showAllDates ? `${row.plays}/${row.dailyCap}` : 'Libre'}
                    </td>
                    <td className="py-2 px-4 text-right font-mono text-slate-200 tabular-nums">
                      {formatDurationCompact(row.totalSec)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="bg-[#111827] border border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-800 text-[11px] text-slate-400">
                <th className="py-3 px-4">Fecha y Hora</th>
                <th className="py-3 px-4">Evento</th>
                <th className="py-3 px-4">Contenido / Spot</th>
                <th className="py-3 px-4">Input</th>
                <th className="py-3 px-4">Notas de Emisión</th>
                <th className="py-3 px-4 text-right">Duración</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    <div className="inline-flex flex-col items-center gap-2">
                      <ClipboardCheck className="w-5 h-5 text-slate-600" />
                      <span>
                        Aún no hay eventos registrados para este filtro. Inicia la emisión o lanza un corte publicitario para generar registros certificados.
                      </span>
                    </div>
                  </td>
                </tr>
              ) : (
                filtered.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-800/30">
                    <td className="py-2.5 px-4 font-mono text-slate-200 tabular-nums whitespace-nowrap">
                      {entry.dateKey} · {entry.timestamp}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <span
                        className={
                          entry.eventType === 'AD_SPOT_AIRED' || entry.eventType === 'AD_BREAK_START'
                            ? 'text-amber-400 font-medium'
                            : entry.eventType === 'PROGRAM_RESUME'
                            ? 'text-emerald-400 font-medium'
                            : entry.eventType === 'FIXED_START'
                            ? 'text-red-400 font-medium'
                            : 'text-slate-300'
                        }
                      >
                        {EVENT_LABELS[entry.eventType]}
                      </span>
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-medium text-white">{entry.title}</div>
                      <div className="text-[11px] text-slate-400">{entry.subtitle}</div>
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-400 whitespace-nowrap">
                      {entry.vmixInput}
                    </td>
                    <td className="py-2.5 px-4 text-slate-300">{entry.notes}</td>
                    <td className="py-2.5 px-4 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                      {entry.durationSec > 0 ? formatDurationCompact(entry.durationSec) : '—'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
