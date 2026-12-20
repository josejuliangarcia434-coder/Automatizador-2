import React, { useEffect, useState } from 'react';
import { GraphicsLiveSnapshot, OverlayGraphicsConfig } from '../types/broadcast';
import {
  DEFAULT_GRAPHICS_CONFIG,
  fetchGraphicsStateFromServer,
  loadGraphicsConfig,
  readGraphicsSnapshot,
} from '../utils/graphicsConfig';

interface BroadcastOverlayPageProps {
  mode: 'now' | 'next' | 'all';
}

function hexToRgba(hex: string, alpha: number): string {
  const m = (hex || '').trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return `rgba(11, 18, 32, ${alpha})`;
  const r = parseInt(m[1].slice(0, 2), 16);
  const g = parseInt(m[1].slice(2, 4), 16);
  const b = parseInt(m[1].slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export const BroadcastOverlayPage: React.FC<BroadcastOverlayPageProps> = ({ mode }) => {
  const [config, setConfig] = useState<OverlayGraphicsConfig>(() => loadGraphicsConfig());
  const [snapshot, setSnapshot] = useState<GraphicsLiveSnapshot | null>(() => readGraphicsSnapshot());

  const urlBgParam =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('bg')?.toLowerCase()
      : undefined;
  const resolvedKeyMode =
    urlBgParam === 'green' || urlBgParam === 'blue' || urlBgParam === 'transparent'
      ? urlBgParam
      : config.overlayKeyMode || 'transparent';
  const keyBgCss =
    resolvedKeyMode === 'green'
      ? '#00FF00'
      : resolvedKeyMode === 'blue'
      ? '#0000FF'
      : 'transparent';

  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const root = document.getElementById('root');
    const prevHtmlBg = html.style.background;
    const prevBodyBg = body.style.background;
    const prevRootBg = root ? root.style.background : '';
    const prevColorScheme = html.style.colorScheme;

    html.style.setProperty('background', keyBgCss, 'important');
    html.style.setProperty('background-color', keyBgCss, 'important');
    html.style.colorScheme = 'light';
    body.style.setProperty('background', keyBgCss, 'important');
    body.style.setProperty('background-color', keyBgCss, 'important');
    body.style.margin = '0';
    body.style.overflow = 'hidden';
    if (root) {
      root.style.setProperty('background', keyBgCss, 'important');
      root.style.setProperty('background-color', keyBgCss, 'important');
    }

    return () => {
      html.style.background = prevHtmlBg;
      body.style.background = prevBodyBg;
      html.style.colorScheme = prevColorScheme;
      if (root) root.style.background = prevRootBg;
    };
  }, [keyBgCss]);

  useEffect(() => {
    let active = true;
    const sync = async () => {
      const localCfg = loadGraphicsConfig();
      const localSnap = readGraphicsSnapshot();
      if (localSnap && active) {
        setConfig(localCfg);
        setSnapshot(localSnap);
      }
      const remote = await fetchGraphicsStateFromServer();
      if (active && remote) {
        if (remote.config) setConfig({ ...DEFAULT_GRAPHICS_CONFIG, ...remote.config });
        if (remote.snapshot) setSnapshot(remote.snapshot);
      }
    };
    void sync();
    const timer = window.setInterval(() => void sync(), 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  const showNow =
    (mode === 'now' || mode === 'all') &&
    Boolean(snapshot?.nowVisible && snapshot?.nowTitle && !snapshot?.isAdBreak);
  const showNext =
    (mode === 'next' || mode === 'all') &&
    Boolean(snapshot?.nextVisible && snapshot?.nextTitle && !snapshot?.isAdBreak);

  const stationPrefix =
    config.showStationBadge && snapshot?.stationName
      ? `${snapshot.stationName.split('·')[0].trim()} · `
      : '';

  return (
    <div
      className="fixed inset-0 overflow-hidden pointer-events-none select-none"
      style={{ backgroundColor: keyBgCss }}
    >
      {/* Estás viendo */}
      {showNow && snapshot && (
        <div
          className="absolute left-12 bottom-14 flex items-stretch rounded-xl overflow-hidden border border-white/15 shadow-2xl max-w-[820px]"
          style={{ backgroundColor: hexToRgba(config.bgColor, 0.92) }}
        >
          <div className="w-2 shrink-0" style={{ backgroundColor: config.accentColor }} />
          <div className="px-6 py-3.5 min-w-[320px]">
            <div
              className="text-xs font-extrabold tracking-[0.2em] uppercase"
              style={{ color: config.accentColor }}
            >
              {stationPrefix}
              {config.nowPlayingLabel || 'ESTÁS VIENDO'}
            </div>
            <div
              className="text-[30px] font-extrabold leading-tight mt-0.5 truncate"
              style={{ color: config.textColor }}
            >
              {snapshot.nowTitle}
            </div>
            {snapshot.nowSubtitle && (
              <div className="text-sm text-slate-200/90 truncate mt-0.5">
                {snapshot.nowSubtitle}
              </div>
            )}
          </div>
        </div>
      )}

      {/* A continuación */}
      {showNext && snapshot && (
        <div
          className={`absolute bottom-14 flex items-stretch rounded-xl overflow-hidden border border-white/15 shadow-2xl max-w-[820px] ${
            mode === 'next' ? 'left-12' : 'right-12'
          }`}
          style={{ backgroundColor: hexToRgba(config.bgColor, 0.92) }}
        >
          <div className="w-2 shrink-0 bg-emerald-500" />
          <div className="px-6 py-3.5 min-w-[320px]">
            <div className="text-xs font-extrabold tracking-[0.2em] uppercase text-emerald-400 flex items-center justify-between gap-4">
              <span>{config.upNextLabel || 'A CONTINUACIÓN'}</span>
              {snapshot.nextStartTime && (
                <span className="font-mono text-xs font-bold text-white bg-white/15 px-2 py-0.5 rounded">
                  {snapshot.nextStartTime.slice(0, 5)}
                </span>
              )}
            </div>
            <div
              className="text-[30px] font-extrabold leading-tight mt-0.5 truncate"
              style={{ color: config.textColor }}
            >
              {snapshot.nextTitle}
            </div>
            {snapshot.nextSubtitle && (
              <div className="text-sm text-slate-200/90 truncate mt-0.5">
                {snapshot.nextSubtitle}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Títulos personalizados adicionales */}
      {!snapshot?.isAdBreak &&
        (snapshot?.customTitles || [])
          .filter((ct) => ct.visible && (ct.title.trim() || ct.badge.trim()))
          .map((ct) => {
            const posClass =
              ct.position === 'bottom-right'
                ? 'right-12 bottom-36'
                : ct.position === 'top-left'
                  ? 'left-12 top-12'
                  : ct.position === 'top-right'
                    ? 'right-12 top-12'
                    : 'left-12 bottom-36';
            return (
              <div
                key={ct.id}
                className={`absolute ${posClass} flex items-stretch rounded-xl overflow-hidden border border-white/15 shadow-2xl max-w-[820px]`}
                style={{ backgroundColor: hexToRgba(config.bgColor, 0.92) }}
              >
                <div
                  className="w-2 shrink-0"
                  style={{ backgroundColor: ct.accentColor || config.accentColor }}
                />
                <div className="px-6 py-3 min-w-[280px]">
                  {ct.badge && (
                    <div
                      className="text-xs font-extrabold tracking-[0.2em] uppercase"
                      style={{ color: ct.accentColor || config.accentColor }}
                    >
                      {ct.badge}
                    </div>
                  )}
                  {ct.title && (
                    <div
                      className="text-[28px] font-extrabold leading-tight mt-0.5 truncate"
                      style={{ color: config.textColor }}
                    >
                      {ct.title}
                    </div>
                  )}
                  {ct.subtitle && (
                    <div className="text-sm text-slate-200/90 truncate mt-0.5">
                      {ct.subtitle}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
    </div>
  );
};
