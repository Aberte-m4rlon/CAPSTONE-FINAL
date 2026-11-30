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

test('Animated AlpasFarm logo asset is present and self-animating', () => {
  const svg = readRepoFile('public/alpasfarm-logo-animated.svg');

  assert.ok(svg.includes('<svg') && svg.includes('viewBox="0 0 256 256"'), 'logo must be a square SVG emblem');
  assert.ok(svg.includes('goat') && svg.includes('sheep'), 'logo must depict both supported species');
  assert.ok(svg.includes('<animateTransform'), 'logo must animate ears/orbits/blinks via transform');
  assert.ok(svg.includes('<animate attributeName="ry"'), 'eyes must blink');
  assert.ok(svg.includes('repeatCount="indefinite"'), 'brand motion must loop');

  const favicon = readRepoFile('public/favicon.svg');
  assert.equal(favicon, svg, 'favicon must use the same animated brand emblem');
});

test('Every logo slot uses the animated emblem', () => {
  const logo = readRepoFile('src/components/common/AlpasFarmLogo.tsx');

  assert.ok(
    logo.includes("const LOGO_SRC = '/alpasfarm-logo-animated.svg?v=1';"),
    'shared logo source must point to the animated SVG',
  );
  assert.equal((logo.match(/src=\{LOGO_SRC\}/g) || []).length, 3, 'emblem, full, and mobile-header logos must all use it');
  assert.ok(!logo.includes('icon-256.webp') && !logo.includes('icon-192.png'), 'static logo images must be removed');
  assert.ok(logo.includes('alpas-official-logo-img--animated'), 'full logo must opt into the animation class');
});

test('Opening splash shows animated logo with the app name and cleans itself up', () => {
  const splash = readRepoFile('src/components/common/AppSplash.tsx');

  assert.ok(splash.includes('alpas-splash__emblem') && splash.includes('/alpasfarm-logo-animated.svg'), 'splash must show the animated logo');
  assert.ok(splash.includes('ALPAS FARM') && splash.includes('SMART LIVESTOCK MANAGEMENT SYSTEM'), 'splash must show app name and system name');
  assert.ok(splash.includes("'(prefers-reduced-motion: reduce)'") && splash.includes("setPhase('hidden')"), 'reduced motion must skip the splash');
  assert.ok(splash.includes('setTimeout') && splash.includes('window.clearTimeout'), 'splash must auto-dismiss and clear timers');
  assert.ok(splash.includes("if (phase === 'hidden') return null;"), 'splash must unmount after exiting');
});

test('Splash is mounted at the app root and styled for light and dark themes', () => {
  const app = readRepoFile('src/App.tsx');
  const css = readRepoFile('src/alpasfarm-theme.css');

  assert.ok(app.includes("import { AppSplash } from './components/common/AppSplash';"), 'App must import the splash');
  assert.ok(app.indexOf('<AppSplash />') < app.indexOf('<ErrorBoundary>'), 'splash must render above the app shell');

  assert.ok(css.includes('.alpas-splash {') && css.includes('position: fixed') && css.includes('z-index: 10000'), 'splash must be a top-level overlay');
  assert.ok(css.includes('[data-theme="dark"] .alpas-splash'), 'splash must follow dark mode');
  assert.ok(css.includes('.alpas-official-logo-img--animated'), 'header logo must use breathing animation');
  assert.ok(css.includes('@media (prefers-reduced-motion: reduce)'), 'animations must respect reduced motion');

  const html = readRepoFile('index.html');
  assert.ok(html.includes('rel="icon" type="image/svg+xml" href="/favicon.svg?v=5"'), 'browser tab must use animated favicon');
  assert.ok(html.includes('rel="preload" as="image" href="/alpasfarm-logo-animated.svg?v=1"'), 'opening logo must be preloaded');
});
