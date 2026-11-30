import { useEffect, useState } from 'react';

type SplashPhase = 'visible' | 'leaving' | 'hidden';

const SPLASH_HOLD_MS = 1750;
const SPLASH_EXIT_MS = 520;
const SPLASH_VIDEO_SRC = '/brand/alpasfarm-intro.mp4';

/**
 * Branded opening animation shown once on a full app load.
 * Route changes do not replay it because App stays mounted.
 */
export function AppSplash() {
  const [phase, setPhase] = useState<SplashPhase>(() => {
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return 'hidden';
    }
    return 'visible';
  });
  const [videoFailed, setVideoFailed] = useState(false);

  useEffect(() => {
    if (phase !== 'visible') return;
    const holdTimer = window.setTimeout(() => setPhase('leaving'), SPLASH_HOLD_MS);
    return () => window.clearTimeout(holdTimer);
  }, [phase]);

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
      <div className="alpas-splash__emblem alpas-splash__emblem--video" aria-hidden="true">
        <span className="alpas-splash__emblem-float">
          <img className="alpas-splash__still" src="/icons/icon-256.webp?v=4" alt="" fetchPriority="high" />
          {!videoFailed && (
            <video
              className="alpas-splash__video"
              src={SPLASH_VIDEO_SRC}
              poster="/icons/icon-256.webp?v=4"
              autoPlay
              muted
              loop
              playsInline
              preload="metadata"
              onError={() => setVideoFailed(true)}
            />
          )}
        </span>
      </div>
      <div className="alpas-splash__brand">
        <span className="alpas-splash__name">ALPAS FARM</span>
        <span className="alpas-splash__tagline">SMART LIVESTOCK MANAGEMENT SYSTEM</span>
      </div>
      <div className="alpas-splash__track" aria-hidden="true">
        <span />
      </div>
    </div>
  );
}

export default AppSplash;
