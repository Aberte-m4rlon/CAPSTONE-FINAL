import { useCallback, useEffect, useState } from 'react';

type SplashPhase = 'visible' | 'leaving' | 'hidden';

const SPLASH_HOLD_MS = 5600;
const SPLASH_MAX_HOLD_MS = 6800;
const SPLASH_EXIT_MS = 560;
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
  const [videoReady, setVideoReady] = useState(false);

  const dismissSplash = useCallback(() => {
    setPhase((current) => (current === 'visible' ? 'leaving' : current));
  }, []);

  useEffect(() => {
    if (phase !== 'visible') return;
    const hardCapTimer = window.setTimeout(dismissSplash, SPLASH_MAX_HOLD_MS);
    return () => window.clearTimeout(hardCapTimer);
  }, [phase, dismissSplash]);

  useEffect(() => {
    if (phase !== 'visible') return;
    if (!videoReady && !videoFailed) return;
    const holdDuration = videoFailed ? 2200 : SPLASH_HOLD_MS;
    const holdTimer = window.setTimeout(dismissSplash, holdDuration);
    return () => window.clearTimeout(holdTimer);
  }, [phase, videoReady, videoFailed, dismissSplash]);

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
          <img
            className={`alpas-splash__still${videoReady && !videoFailed ? ' is-hidden' : ''}`}
            src="/icons/icon-256.webp?v=4"
            alt=""
            fetchPriority="high"
          />
          {!videoFailed && (
            <video
              className={`alpas-splash__video${videoReady ? ' is-ready' : ''}`}
              src={SPLASH_VIDEO_SRC}
              poster="/icons/icon-256.webp?v=4"
              autoPlay
              muted
              loop
              playsInline
              preload="auto"
              onPlaying={() => setVideoReady(true)}
              onCanPlayThrough={() => setVideoReady(true)}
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
      <button
        type="button"
        className="alpas-splash__skip"
        onClick={dismissSplash}
        aria-label="Laktawan ang splash screen"
      >
        Laktawan ›
      </button>
    </div>
  );
}

export default AppSplash;
