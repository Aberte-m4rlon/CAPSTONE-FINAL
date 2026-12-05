import { useCallback, useEffect, useState } from 'react';

type SplashPhase = 'visible' | 'leaving' | 'hidden';

const SPLASH_HOLD_MS = 6200;
const SPLASH_EXIT_MS = 900;
const OFFICIAL_CREST_SRC = '/icons/icon-256.webp?v=4';
const OFFICIAL_CREST_2X_SRC = '/icons/icon-512.webp';

const SPARK_DOTS = [
  { id: 'sp-1', style: { top: '12%', left: '16%', animationDelay: '0.2s', animationDuration: '4.6s' } },
  { id: 'sp-2', style: { top: '20%', right: '14%', animationDelay: '0.9s', animationDuration: '5.2s' } },
  { id: 'sp-3', style: { bottom: '22%', left: '12%', animationDelay: '1.4s', animationDuration: '4.8s' } },
  { id: 'sp-4', style: { bottom: '14%', right: '18%', animationDelay: '0.5s', animationDuration: '5.4s' } },
  { id: 'sp-5', style: { top: '48%', left: '6%', animationDelay: '1.8s', animationDuration: '4.4s' } },
  { id: 'sp-6', style: { top: '44%', right: '6%', animationDelay: '1.1s', animationDuration: '5.0s' } },
];

/**
 * Branded opening animation seamlessly blended into the app emerald backdrop.
 * Route changes do not replay it because App stays mounted.
 */
export function AppSplash() {
  const [phase, setPhase] = useState<SplashPhase>(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return 'hidden';
    }
    return 'visible';
  });

  const dismissSplash = useCallback(() => {
    setPhase((current) => (current === 'visible' ? 'leaving' : current));
  }, []);

  useEffect(() => {
    if (phase !== 'visible') return;
    const holdTimer = window.setTimeout(dismissSplash, SPLASH_HOLD_MS);
    return () => window.clearTimeout(holdTimer);
  }, [phase, dismissSplash]);

  useEffect(() => {
    if (phase !== 'visible') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismissSplash();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [phase, dismissSplash]);

  useEffect(() => {
    if (phase !== 'leaving') return;
    const finishTimer = window.setTimeout(() => setPhase('hidden'), SPLASH_EXIT_MS);
    return () => window.clearTimeout(finishTimer);
  }, [phase]);

  if (phase === 'hidden') return null;

  return (
    <div
      className={`alpas-splash${phase === 'leaving' ? ' alpas-splash--leaving' : ''}`}
      role="status"
      aria-live="polite"
      aria-label="ALPASFARM is opening"
    >
      <div className="alpas-splash__aura" aria-hidden="true" />
      <div className="alpas-splash__aura alpas-splash__aura--secondary" aria-hidden="true" />

      <button
        type="button"
        className="alpas-splash__skip"
        onClick={dismissSplash}
        aria-label="Laktawan ang splash screen"
      >
        Laktawan ›
      </button>

      <div className="alpas-splash__stage" aria-hidden="true">
        <span className="alpas-splash__ripple alpas-splash__ripple--outer" />
        <span className="alpas-splash__ripple alpas-splash__ripple--inner" />

        {SPARK_DOTS.map((dot) => (
          <span key={dot.id} className="alpas-splash__spark" style={dot.style} />
        ))}

        <svg className="alpas-splash__orbit-svg" viewBox="0 0 320 320" fill="none">
          <defs>
            <linearGradient id="alpasRingGrad" x1="28" y1="28" x2="292" y2="292" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#A7F3D0" stopOpacity="0.92" />
              <stop offset="48%" stopColor="#FDE68A" stopOpacity="0.95" />
              <stop offset="100%" stopColor="#4ADE80" stopOpacity="0.72" />
            </linearGradient>
            <linearGradient id="alpasCometGrad" x1="0" y1="0" x2="320" y2="320" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FEF08A" stopOpacity="0" />
              <stop offset="55%" stopColor="#FDE047" stopOpacity="0.85" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="1" />
            </linearGradient>
            <radialGradient id="alpasCrestHalo" cx="50%" cy="50%" r="50%">
              <stop offset="0%" stopColor="#86EFAC" stopOpacity="0.45" />
              <stop offset="65%" stopColor="#22C55E" stopOpacity="0.16" />
              <stop offset="100%" stopColor="#22C55E" stopOpacity="0" />
            </radialGradient>
          </defs>

          <circle cx="160" cy="160" r="144" fill="url(#alpasCrestHalo)" className="alpas-splash__halo-disc" />

          <circle
            cx="160"
            cy="160"
            r="134"
            stroke="url(#alpasRingGrad)"
            strokeWidth="2.2"
            strokeDasharray="842"
            strokeLinecap="round"
            className="alpas-splash__ring-draw"
          />

          <circle
            cx="160"
            cy="160"
            r="146"
            stroke="rgba(187, 247, 208, 0.28)"
            strokeWidth="1.2"
            strokeDasharray="6 10"
            className="alpas-splash__ring-dashes"
          />

          <g className="alpas-splash__comet-group">
            <path
              d="M 160 22 A 138 138 0 0 1 290 112"
              stroke="url(#alpasCometGrad)"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <circle cx="290" cy="112" r="4.8" fill="#FEF9C3" />
            <circle cx="290" cy="112" r="10" fill="rgba(254, 240, 138, 0.36)" />
          </g>

          <g className="alpas-splash__comet-group alpas-splash__comet-group--counter">
            <path
              d="M 160 298 A 138 138 0 0 1 30 208"
              stroke="rgba(167, 243, 208, 0.72)"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <circle cx="30" cy="208" r="3.6" fill="#D1FAE5" />
          </g>
        </svg>

        <div className="alpas-splash__emblem alpas-splash__crest">
          <span className="alpas-splash__emblem-float">
            <span className="alpas-splash__crest-clip">
              <img
                className="alpas-splash__still"
                src={OFFICIAL_CREST_SRC}
                srcSet={`${OFFICIAL_CREST_SRC} 1x, ${OFFICIAL_CREST_2X_SRC} 2x`}
                alt=""
                fetchPriority="high"
                decoding="async"
              />
              <span className="alpas-splash__crest-shine" />
            </span>
          </span>
        </div>
      </div>

      <div className="alpas-splash__brand">
        <span className="alpas-splash__name">ALPAS FARM</span>
        <span className="alpas-splash__tagline">SMART LIVESTOCK MANAGEMENT SYSTEM</span>
      </div>

      <div className="alpas-splash__track" aria-hidden="true">
        <span style={{ animationDuration: `${SPLASH_HOLD_MS}ms` }} />
      </div>
    </div>
  );
}

export default AppSplash;
