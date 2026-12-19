import React, { useEffect, useMemo, useState } from 'react';
import { GraphicsLiveSnapshot, TickerGraphicsConfig } from '../types/broadcast';
import {
  fetchAllRssFeeds,
  fetchGraphicsStateFromServer,
  GRAPHICS_CHANNEL_NAME,
  GRAPHICS_CONFIG_KEY,
  GRAPHICS_LIVE_KEY,
  GraphicsBusMessage,
  loadGraphicsConfig,
  loadGraphicsLiveSnapshot,
} from '../utils/graphicsConfig';
import { pad2 } from '../utils/timecode';

interface BroadcastOverlayPageProps {
  mode: 'ticker' | 'now' | 'next' | 'all';
}

export const BroadcastOverlayPage: React.FC<BroadcastOverlayPageProps> = ({ mode }) => {
  const [config, setConfig] = useState<TickerGraphicsConfig>(() => loadGraphicsConfig());
  const [live, setLive] = useState<GraphicsLiveSnapshot | null>(() => loadGraphicsLiveSnapshot());
  const [polledHeadlines, setPolledHeadlines] = useState<
    { title: string; source: string; link?: string }[]
  >([]);
  const [clock, setClock] = useState<Date>(() => new Date());

  // Make body strictly transparent (or chroma key green/blue if ?bg=green|blue) for vMix Web Browser Input
  useEffect(() => {
    const rootEl = document.getElementById('root');
    const params = new URLSearchParams(window.location.search);
    const bgParam = (params.get('bg') || '').toLowerCase();
    const keyMode =
      bgParam === 'green' || bgParam === 'blue'
        ? bgParam
        : config.overlayKeyMode || 'transparent';
    const bgValue =
      keyMode === 'green'
        ? '#00FF00'
        : keyMode === 'blue'
          ? '#0000FF'
          : 'rgba(0, 0, 0, 0)';

    const hadBgClass = document.body.classList.contains('bg-[#0B0F17]');
    const hadDarkClass = document.documentElement.classList.contains('dark');
    if (hadBgClass) document.body.classList.remove('bg-[#0B0F17]');
    if (hadDarkClass) document.documentElement.classList.remove('dark');

    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    const prevRootBg = rootEl?.style.background || '';
    document.documentElement.style.setProperty('color-scheme', 'light', 'important');
    document.documentElement.style.setProperty('background', 'none', 'important');
    document.documentElement.style.setProperty('background-color', bgValue, 'important');
    document.body.style.setProperty('background', 'none', 'important');
    document.body.style.setProperty('background-color', bgValue, 'important');
    if (rootEl) {
      rootEl.style.setProperty('background', 'none', 'important');
      rootEl.style.setProperty('background-color', 'rgba(0, 0, 0, 0)', 'important');
    }
    return () => {
      if (hadBgClass) document.body.classList.add('bg-[#0B0F17]');
      if (hadDarkClass) document.documentElement.classList.add('dark');
      document.documentElement.style.removeProperty('color-scheme');
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
      if (rootEl) rootEl.style.background = prevRootBg;
    };
  }, [config.overlayKeyMode]);

  // Clock tick
  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Live sync via BroadcastChannel + localStorage events
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === GRAPHICS_CONFIG_KEY) {
        setConfig(loadGraphicsConfig());
      } else if (e.key === GRAPHICS_LIVE_KEY) {
        setLive(loadGraphicsLiveSnapshot());
      }
    };
    window.addEventListener('storage', onStorage);

    let channel: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        channel = new BroadcastChannel(GRAPHICS_CHANNEL_NAME);
        channel.onmessage = (ev: MessageEvent<GraphicsBusMessage>) => {
          if (ev.data?.type === 'CONFIG_UPDATE') {
            setConfig(ev.data.config);
          } else if (ev.data?.type === 'LIVE_UPDATE') {
            setLive(ev.data.snapshot);
          }
        };
      }
    } catch {
      // Ignore
    }

    return () => {
      window.removeEventListener('storage', onStorage);
      channel?.close();
    };
  }, []);

  // Poll server-side live graphics state so vMix's isolated Chromium Browser Input stays synced
  useEffect(() => {
    let cancelled = false;
    const syncFromServer = async () => {
      const data = await fetchGraphicsStateFromServer();
      if (cancelled || !data) return;
      if (data.config) {
        setConfig(data.config);
      }
      if (data.snapshot) {
        setLive(data.snapshot);
      }
    };
    void syncFromServer();
    const timer = window.setInterval(() => void syncFromServer(), 1500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  // Independent RSS fetch so standalone vMix Browser Input always stays fresh
  useEffect(() => {
    if (mode !== 'ticker' && mode !== 'all') return;
    let cancelled = false;
    const load = async () => {
      const results = await fetchAllRssFeeds(config.rssFeeds, 10);
      if (cancelled) return;
      const merged: { title: string; source: string; link?: string }[] = [];
      results.forEach((r) => {
        if (r.ok) merged.push(...r.items);
      });
      if (merged.length > 0) setPolledHeadlines(merged);
    };
    void load();
    const mins = Math.max(2, Math.min(120, config.tickerRefreshMin || 15));
    const timer = setInterval(() => void load(), mins * 60 * 1000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [config.rssFeeds, config.tickerRefreshMin, mode]);

  const tickerEntries = useMemo(() => {
    const manual = (config.tickerManualMessages || [])
      .map((t) => t.trim())
      .filter(Boolean)
      .map((title) => ({ title, source: live?.stationName || 'Canal' }));
    const rss =
      polledHeadlines.length > 0
        ? polledHeadlines
        : live?.headlines && live.headlines.length > 0
        ? live.headlines
        : [];
    const combined = [...manual, ...rss];
    if (combined.length === 0) {
      return [
        {
          title: 'Señal en vivo · Agrega feeds RSS católicos en Cortinillas y Ticker',
          source: 'CANAL',
        },
      ];
    }
    return combined;
  }, [config.tickerManualMessages, live?.headlines, live?.stationName, polledHeadlines]);

  const tickerText = useMemo(() => {
    const sep = config.tickerSeparator || '   ✦   ';
    return tickerEntries
      .map((item) => `${item.title}`)
      .join(sep);
  }, [tickerEntries, config.tickerSeparator]);

  const showTicker =
    (mode === 'ticker' || mode === 'all') &&
    Boolean(live?.tickerVisible ?? config.tickerEnabled);

  const showNow =
    (mode === 'now' || (mode === 'all' && Boolean(live?.nowVisible))) &&
    Boolean(live?.nowTitle);

  const showNext =
    (mode === 'next' || (mode === 'all' && Boolean(live?.nextVisible))) &&
    Boolean(live?.nextTitle);

  const clockStr = `${pad2(clock.getHours())}:${pad2(clock.getMinutes())}`;

  const speedSec = Math.max(20, Math.min(240, config.tickerSpeedSec || 65));

  return (
    <div className="fixed inset-0 overflow-hidden bg-transparent select-none pointer-events-none font-sans">
      {/* "ESTÁS VIENDO" Lower-Third Card */}
      {showNow && (
        <div
          className={`absolute left-12 ${
            mode === 'now' ? 'bottom-14' : 'bottom-24'
          } flex items-stretch shadow-2xl rounded-lg overflow-hidden border border-white/15`}
          style={{ backgroundColor: `${config.tickerBgColor}EB` }}
        >
          <div className="w-2" style={{ backgroundColor: config.tickerAccentColor }} />
          <div className="px-6 py-3.5 min-w-[320px] max-w-[780px]">
            <div
              className="text-xs font-extrabold uppercase tracking-[0.2em]"
              style={{ color: config.tickerAccentColor }}
            >
              {config.nowPlayingLabel || 'ESTÁS VIENDO'}
            </div>
            <div
              className="text-2xl font-bold leading-tight mt-0.5 truncate"
              style={{ color: config.tickerTextColor }}
            >
              {live?.nowTitle}
            </div>
            {live?.nowSubtitle && (
              <div className="text-sm text-slate-300/90 mt-0.5 truncate">{live.nowSubtitle}</div>
            )}
          </div>
        </div>
      )}

      {/* "A CONTINUACIÓN" Lower-Third / Corner Card */}
      {showNext && (
        <div
          className={`absolute ${
            mode === 'next' ? 'left-12 bottom-14' : 'right-12 bottom-24'
          } flex items-stretch shadow-2xl rounded-lg overflow-hidden border border-white/15`}
          style={{ backgroundColor: `${config.tickerBgColor}EB` }}
        >
          <div className="w-2" style={{ backgroundColor: '#10B981' }} />
          <div className="px-6 py-3.5 min-w-[300px] max-w-[680px]">
            <div className="flex items-center justify-between gap-4">
              <span className="text-xs font-extrabold uppercase tracking-[0.2em] text-emerald-400">
                {config.upNextLabel || 'A CONTINUACIÓN'}
              </span>
              {live?.nextStartTime && (
                <span className="font-mono text-xs font-bold text-slate-200 bg-white/10 px-2 py-0.5 rounded">
                  {live.nextStartTime.slice(0, 5)}
                </span>
              )}
            </div>
            <div
              className="text-2xl font-bold leading-tight mt-0.5 truncate"
              style={{ color: config.tickerTextColor }}
            >
              {live?.nextTitle}
            </div>
            {live?.nextSubtitle && (
              <div className="text-sm text-slate-300/90 mt-0.5 truncate">{live.nextSubtitle}</div>
            )}
          </div>
        </div>
      )}

      {/* Always-on Catholic News RSS Ticker Bar at the Bottom */}
      {showTicker && (
        <div
          className="absolute bottom-0 inset-x-0 flex items-stretch border-t-2 shadow-2xl"
          style={{
            backgroundColor: config.tickerBgColor,
            borderColor: config.tickerAccentColor,
            height: Math.max(46, Math.round((config.tickerFontSizePx || 22) * 2.25)),
          }}
        >
          {/* Station / News Category Badge */}
          <div
            className="px-5 flex items-center gap-2.5 shrink-0 font-extrabold uppercase tracking-[0.14em] text-white"
            style={{
              backgroundColor: config.tickerAccentColor,
              fontSize: Math.max(12, Math.round((config.tickerFontSizePx || 22) * 0.62)),
            }}
          >
            {config.showStationBadge && live?.stationName && (
              <span className="opacity-85 hidden sm:inline">{live.stationName.split('·')[0].trim()} ·</span>
            )}
            <span>{config.tickerLabel || 'NOTICIAS CATÓLICAS'}</span>
          </div>

          {/* Scrolling Headlines Track */}
          <div className="flex-1 min-w-0 overflow-hidden relative flex items-center">
            <div
              className="cf-ticker-track whitespace-nowrap font-semibold"
              style={{
                color: config.tickerTextColor,
                fontSize: `${config.tickerFontSizePx || 22}px`,
                animationDuration: `${speedSec}s`,
              }}
            >
              <span className="pr-16">{tickerText}{config.tickerSeparator || '   ✦   '}</span>
              <span className="pr-16" aria-hidden="true">{tickerText}{config.tickerSeparator || '   ✦   '}</span>
            </div>
          </div>

          {/* Optional Live Clock on the right */}
          {config.showClockInTicker && (
            <div
              className="px-5 flex items-center justify-center font-mono font-bold tabular-nums shrink-0 border-l border-white/15"
              style={{
                color: config.tickerTextColor,
                backgroundColor: 'rgba(0,0,0,0.3)',
                fontSize: `${Math.max(15, Math.round((config.tickerFontSizePx || 22) * 0.88))}px`,
              }}
            >
              {clockStr}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
