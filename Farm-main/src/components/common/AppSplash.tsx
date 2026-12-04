import { useCallback, useEffect, useRef, useState } from 'react';

type SplashPhase = 'visible' | 'leaving' | 'hidden';

const SPLASH_HOLD_MS = 4800;
const SPLASH_MAX_HOLD_MS = 6200;
const SPLASH_LOAD_FALLBACK_MS = 1800;
const SPLASH_EXIT_MS = 500;
const SPLASH_VIDEO_PLAYBACK_RATE = 1.65;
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
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const dismissSplash = useCallback(() => {
    setPhase((current) => (current === 'visible' ? 'leaving' : current));
  }, []);

  const syncPlaybackRate = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.playbackRate !== SPLASH_VIDEO_PLAYBACK_RATE) {
      el.playbackRate = SPLASH_VIDEO_PLAYBACK_RATE;
    }
    if (el.paused) {
      const playAttempt = el.play?.();
      if (playAttempt && typeof playAttempt.catch === 'function') {
        playAttempt.catch(() => setVideoFailed(true));
      }
    }
  }, []);

  useEffect(() => {
    if (phase !== 'visible') return;
    const hardCapTimer = window.setTimeout(dismissSplash, SPLASH_MAX_HOLD_MS);
    return () => window.clearTimeout(hardCapTimer);
  }, [phase, dismissSplash]);

  useEffect(() => {
    if (phase !== 'visible' || videoReady || videoFailed) return;
    const fallbackTimer = window.setTimeout(() => setVideoFailed(true), SPLASH_LOAD_FALLBACK_MS);
    return () => window.clearTimeout(fallbackTimer);
  }, [phase, videoReady, videoFailed]);

  useEffect(() => {
    if (phase !== 'visible') return;
    if (!videoReady && !videoFailed) return;
    const holdDuration = videoFailed ? 2200 : SPLASH_HOLD_MS;
    const holdTimer = window.setTimeout(dismissSplash, holdDuration);
    return () => window.clearTimeout(holdTimer);
  }, [phase, videoReady, videoFailed, dismissSplash]);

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
      <button
        type="button"
        className="alpas-splash__skip"
        onClick={dismissSplash}
        aria-label="Laktawan ang splash screen"
      >
        Laktawan ›
      </button>
      <div className="alpas-splash__emblem alpas-splash__emblem--video" aria-hidden="true">
        <span className="alpas-splash__emblem-float">
          <img
            className={`alpas-splash__still${videoFailed ? '' : ' is-hidden'}`}
            src="/icons/icon-256.webp?v=4"
            alt=""
            fetchPriority="high"
          />
          {!videoFailed && (
            <video
              ref={videoRef}
              className={`alpas-splash__video${videoReady ? ' is-ready' : ''}`}
              src={SPLASH_VIDEO_SRC}
              poster="/icons/icon-256.webp?v=4"
              autoPlay
              muted
              loop
              playsInline
              preload="auto"
              onLoadedMetadata={syncPlaybackRate}
              onPlaying={() => {
                syncPlaybackRate();
                setVideoReady(true);
              }}
              onCanPlay={syncPlaybackRate}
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
