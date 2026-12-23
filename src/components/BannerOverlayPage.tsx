import React, { useEffect, useState } from 'react';

type BannerMode = 'now' | 'music' | 'next';
type BannerPosition = 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

interface BannerData {
  visible: boolean;
  mode: BannerMode;
  label: string;
  title: string;
  sub: string;
  position: BannerPosition;
}

function readParamsFromLocation(): BannerData {
  const params = new URLSearchParams(window.location.search);
  const rawMode = params.get('mode') || 'now';
  const mode: BannerMode = rawMode === 'music' || rawMode === 'next' ? rawMode : 'now';
  const rawPos = params.get('pos') || 'bottom-left';
  const position: BannerPosition =
    rawPos === 'bottom-right' || rawPos === 'top-left' || rawPos === 'top-right'
      ? rawPos
      : 'bottom-left';
  return {
    visible: params.get('show') !== '0',
    mode,
    label: (params.get('label') || (mode === 'next' ? 'A CONTINUACIÓN' : 'ESTÁS VIENDO')).slice(0, 60),
    title: (params.get('title') || '').slice(0, 140),
    sub: (params.get('sub') || '').slice(0, 120),
    position,
  };
}

const POSITION_CLASSES: Record<BannerPosition, string> = {
  'bottom-left': 'bottom-[82px] left-[74px]',
  'bottom-right': 'bottom-[82px] right-[74px]',
  'top-left': 'top-[72px] left-[74px]',
  'top-right': 'top-[72px] right-[74px]',
};

export const BannerOverlayPage: React.FC = () => {
  const [data, setData] = useState<BannerData>(() => readParamsFromLocation());

  useEffect(() => {
    document.documentElement.classList.add('banner-transparent');
    const prevHtmlBg = document.documentElement.style.background;
    const prevBodyBg = document.body.style.background;
    document.documentElement.style.background = 'rgba(0,0,0,0)';
    document.body.style.background = 'rgba(0,0,0,0)';
    document.body.style.margin = '0';
    document.body.style.overflow = 'hidden';

    const params = new URLSearchParams(window.location.search);
    const bridgeBase = (params.get('bridge') || '').replace(/\/+$/, '');
    let timer: ReturnType<typeof setInterval> | null = null;
    let cancelled = false;

    if (bridgeBase) {
      const poll = async () => {
        try {
          const res = await fetch(`${bridgeBase}/api/banner`, { cache: 'no-store' });
          if (!res.ok || cancelled) return;
          const json = (await res.json()) as Partial<BannerData>;
          const mode: BannerMode =
            json.mode === 'music' || json.mode === 'next' ? json.mode : 'now';
          const position: BannerPosition =
            json.position === 'bottom-right' ||
            json.position === 'top-left' ||
            json.position === 'top-right'
              ? json.position
              : 'bottom-left';
          setData({
            visible: Boolean(json.visible),
            mode,
            label: String(json.label || (mode === 'next' ? 'A CONTINUACIÓN' : 'ESTÁS VIENDO')).slice(0, 60),
            title: String(json.title || '').slice(0, 140),
            sub: String(json.sub || '').slice(0, 120),
            position,
          });
        } catch {
          // Keep last state silently if bridge is temporarily unreachable
        }
      };
      void poll();
      timer = setInterval(() => void poll(), 300);
    }

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
      document.documentElement.style.background = prevHtmlBg;
      document.body.style.background = prevBodyBg;
    };
  }, []);

  const accentBar =
    data.mode === 'next'
      ? 'from-sky-400 to-sky-600'
      : data.mode === 'music'
      ? 'from-emerald-400 to-teal-600'
      : 'from-amber-400 to-amber-600';

  const labelColor =
    data.mode === 'next'
      ? 'text-sky-400'
      : data.mode === 'music'
      ? 'text-emerald-400'
      : 'text-amber-400';

  const dotColor =
    data.mode === 'next'
      ? 'bg-sky-400 rounded-sm'
      : data.mode === 'music'
      ? 'bg-emerald-400 rounded-full animate-pulse'
      : 'bg-red-500 rounded-full';

  const showCard = data.visible && Boolean(data.title.trim());

  return (
    <div className="fixed inset-0 bg-transparent overflow-hidden pointer-events-none select-none font-sans">
      <div
        className={`absolute ${POSITION_CLASSES[data.position]} max-w-[1080px] transition-all duration-500 ease-out ${
          showCard ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-6'
        }`}
      >
        <div className="flex items-stretch rounded-xl overflow-hidden bg-[#0B0F17]/92 border border-white/20 shadow-[0_14px_38px_rgba(0,0,0,0.62)] backdrop-blur-md">
          <div className={`w-2.5 shrink-0 bg-gradient-to-b ${accentBar}`} />
          <div className="px-7 py-4 flex flex-col justify-center min-w-[320px]">
            <div className="flex items-center gap-2.5 mb-1">
              <span className={`w-2.5 h-2.5 shrink-0 ${dotColor}`} />
              <span className={`text-[18px] font-bold tracking-[0.08em] uppercase ${labelColor}`}>
                {data.label}
              </span>
            </div>
            <div className="text-[36px] leading-tight font-bold text-white truncate max-w-[980px]">
              {data.title}
            </div>
            {data.sub.trim() && (
              <div
                className={`text-[21px] leading-snug mt-0.5 truncate max-w-[980px] ${
                  data.mode === 'next' ? 'text-amber-300 font-semibold' : 'text-slate-300'
                }`}
              >
                {data.sub}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
