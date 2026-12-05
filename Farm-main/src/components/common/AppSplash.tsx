import { useCallback, useEffect, useRef, useState } from 'react';

type SplashPhase = 'visible' | 'leaving' | 'hidden';

const SPLASH_HOLD_MS = 10400;
const SPLASH_FINAL_SETTLE_MS = 750;
const SPLASH_MAX_HOLD_MS = 13500;
const SPLASH_LOAD_FALLBACK_MS = 3500;
const SPLASH_EXIT_MS = 850;
const SPLASH_VIDEO_PLAYBACK_RATE = 0.95;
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
  const finaleReachedRef = useRef(false);
  const settleTimerRef = useRef<number | null>(null);

  const dismissSplash = useCallback(() => {
    setPhase((current) => (current === 'visible' ? 'leaving' : current));
  }, []);

  const syncPlaybackRate = useCallback(() => {
    const el = videoRef.current;
    if (!el || finaleReachedRef.current) return;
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

  const handleVideoTimeUpdate = useCallback(() => {
    const el = videoRef.current;
    if (!el || finaleReachedRef.current || phase !== 'visible') return;
    if (Number.isFinite(el.duration) && el.duration > 1 && el.currentTime >= el.duration - 0.45) {
      finaleReachedRef.current = true;
      el.pause();
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
      settleTimerRef.current = window.setTimeout(dismissSplash, SPLASH_FINAL_SETTLE_MS);
    }
  }, [phase, dismissSplash]);

  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) {
        window.clearTimeout(settleTimerRef.current);
      }
    };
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

  const activeHoldMs = videoFailed ? 3400 : SPLASH_HOLD_MS;

  useEffect(() => {
    if (phase !== 'visible') return;
    if (!videoReady && !videoFailed) return;
    const holdTimer = window.setTimeout(dismissSplash, activeHoldMs);
    return () => window.clearTimeout(holdTimer);
  }, [phase, videoReady, videoFailed, activeHoldMs, dismissSplash]);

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
          <span className={`alpas-splash__preload-ring${videoReady || videoFailed ? ' is-hidden' : ''}`} />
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
              onTimeUpdate={handleVideoTimeUpdate}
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
        <span
          className={videoReady || videoFailed ? 'is-running' : ''}
          style={{ animationDuration: `${activeHoldMs}ms` }}
        />
      </div>
    </div>
  );
}

export default AppSplash;
