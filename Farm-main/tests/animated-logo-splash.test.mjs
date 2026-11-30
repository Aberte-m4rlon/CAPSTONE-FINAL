import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('Official AlpasFarm artwork is restored everywhere', () => {
  const logo = readRepoFile('src/components/common/AlpasFarmLogo.tsx');

  assert.ok(
    logo.includes("const LOGO_SRC = '/icons/icon-256.webp?v=4';"),
    'full/emblem logos must use the original official artwork',
  );
  assert.ok(logo.includes('src="/icons/icon-192.png?v=3"'), 'mobile header must use the original official artwork');
  assert.equal((logo.match(/className="alpas-logo-animated-img"/g) || []).length, 2, 'emblem and mobile-header imgs must be animated');
  assert.equal((logo.match(/alpas-logo-animated-img/g) || []).length, 2, 'only compact logo slots animate the image itself');
  assert.ok(logo.includes('className="alpas-logo-art alpas-logo-animated-art"'), 'full logo lockup must animate as one piece');
  assert.ok(!logo.includes('alpas-official-logo-img alpas-logo-animated-img'), 'full image must not float away from its tagline');
  assert.ok(!logo.includes('alpasfarm-logo-animated.svg'), 'hand-drawn replacement logo must be gone');

  const favicon = readRepoFile('public/favicon.svg');
  assert.ok(favicon.includes('#B91C1C'), 'original favicon branding must be restored');
  assert.ok(!fs.existsSync(path.join(ROOT, 'public/alpasfarm-logo-animated.svg')), 'temporary SVG asset must be deleted');
});

test('Animation is applied without altering the official logo artwork', () => {
  const css = readRepoFile('src/alpasfarm-theme.css');

  assert.ok(css.includes('.alpas-logo-animated-art {') && css.includes('.alpas-logo-animated-img {'), 'logo lockup and compact slots must both animate');
  assert.ok(css.includes('alpasLogoFloat') && css.includes('alpasLogoFloatCompact') && css.includes('alpasLogoGlow'), 'smooth continuous keyframes must exist');
  assert.ok(css.includes('animation: alpasLogoFloat 4.8s linear infinite'), 'full logo float must be continuous');
  assert.ok(css.includes('animation: alpasLogoFloatCompact 4.8s linear infinite'), 'compact logo float must be continuous');
  assert.ok(css.includes('.alpas-logo-animated-art::before,') && css.includes('alpasIdleShine'), 'quiet idle shine must exist');
  assert.ok(css.includes("mask: url('/icons/icon-256.webp?v=4') center / contain no-repeat"), 'shine must be masked to the official artwork');
  assert.ok(css.includes('animation: alpasIdleShine 6s linear infinite'), 'shine must stay idle between sweeps');
  assert.ok(css.includes('translate3d') && css.includes('scale3d'), 'motion must use compositor-friendly transforms');
  assert.ok(!css.includes('clip-path: none !important'), 'original tagline crop must stay intact');
  assert.ok(!css.includes('alpasLogoBreathe'), 'old replacement-logo animation must be gone');
});

test('Opening splash uses the official logo with the app name and cleans itself up', () => {
  const splash = readRepoFile('src/components/common/AppSplash.tsx');

  assert.ok(splash.includes('/icons/icon-256.webp?v=4'), 'splash must use the official logo');
  assert.ok(splash.includes("const SPLASH_VIDEO_SRC = '/brand/alpasfarm-intro.mp4';"), 'user-supplied intro animation must be used');
  assert.ok(splash.includes('className="alpas-splash__emblem alpas-splash__emblem--video"'), 'splash emblem must host the animation');
  assert.ok(splash.includes('poster="/icons/icon-256.webp?v=4"'), 'official logo must remain the animation poster');
  assert.ok(
    splash.includes('autoPlay') && splash.includes('muted') && splash.includes('playsInline') && splash.includes('loop'),
    'intro animation must autoplay inline without sound',
  );
  assert.ok(splash.includes('onError={() => setVideoFailed(true)}'), 'video failure must fall back to the official logo');
  assert.ok(splash.includes('className="alpas-splash__emblem-float"'), 'splash logo must have its own continuous float layer');
  assert.ok(!splash.includes('alpasfarm-logo-animated.svg'), 'splash must not use the hand-drawn logo');
  const introVideo = path.join(ROOT, 'public/brand/alpasfarm-intro.mp4');
  assert.ok(fs.existsSync(introVideo) && fs.statSync(introVideo).size > 100000, 'intro animation asset must be committed');
  assert.ok(splash.includes('ALPAS FARM') && splash.includes('SMART LIVESTOCK MANAGEMENT SYSTEM'), 'splash must show app name and system name');
  assert.ok(splash.includes("'(prefers-reduced-motion: reduce)'") && splash.includes("return 'hidden'"), 'reduced motion must skip the splash');
  assert.ok(splash.includes('window.setTimeout') && splash.includes('window.clearTimeout'), 'splash must auto-dismiss and clear timers');
  assert.ok(splash.includes("if (phase === 'hidden') return null;"), 'splash must unmount after exiting');
});

test('Splash is mounted at the app root and styled for light and dark themes', () => {
  const app = readRepoFile('src/App.tsx');
  const css = readRepoFile('src/alpasfarm-theme.css');

  assert.ok(app.includes("import { AppSplash } from './components/common/AppSplash';"), 'App must import the splash');
  assert.ok(app.indexOf('<AppSplash />') < app.indexOf('<ErrorBoundary>'), 'splash must render above the app shell');

  assert.ok(css.includes('.alpas-splash {') && css.includes('z-index: 10000'), 'splash must be a top-level overlay');
  assert.ok(css.includes('[data-theme="dark"] .alpas-splash'), 'splash must follow dark mode');
  assert.ok(css.includes('@keyframes alpasSplashGlow'), 'splash logo must glow gently');
  assert.ok(css.includes('@keyframes alpasTextEnter'), 'splash text must stagger smoothly');
  assert.ok(css.includes('.alpas-splash__name {') && css.includes('0.26s both'), 'app name enters smoothly');
  assert.ok(css.includes('.alpas-splash__tagline {') && css.includes('0.4s both'), 'tagline enters smoothly after the name');
  assert.ok(css.includes('.alpas-splash__emblem--video {') && css.includes('.alpas-splash__video {'), 'splash must be sized for the video intro');
  assert.ok(css.includes('.alpas-splash__emblem--video .alpas-splash__emblem-float::before {'), 'logo-shaped shine must not sit over the video');
  assert.ok(css.includes('.alpas-logo-animated-art::before,'), 'reduced motion must cover the logo shine');
  assert.ok(css.includes('.alpas-logo-animated-art::after,'), 'reduced motion must cover the logo glow');
  assert.ok(css.includes('.alpas-splash__emblem-float::before,'), 'reduced motion must cover the splash shine');
  assert.ok(css.includes('.alpas-splash__video,'), 'reduced motion must cover the video intro');
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'), 'animations must respect reduced motion');

  const html = readRepoFile('index.html');
  assert.ok(html.includes('rel="preload" as="image" href="/icons/icon-256.webp?v=4"'), 'official logo must be preloaded');
  assert.ok(!html.includes('favicon.svg?v=5'), 'temporary SVG favicon link must be removed');
});
