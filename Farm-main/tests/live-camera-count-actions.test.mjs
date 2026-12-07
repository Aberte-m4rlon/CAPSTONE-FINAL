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

test('Start Count actions render inside the Live Camera panel, not the history panel', () => {
  const source = readRepoFile('src/pages/LivestockMonitoringPage.tsx');
  const cameraPanel = source.indexOf('<Card className="gate-farmer-camera-section gate-cctv-camera-panel">');
  const summaryPanel = source.indexOf('<Card className="gate-cctv-summary-panel gate-counting-session-panel">');
  const actions = source.indexOf('<div className="gate-farmer-camera-actions gate-counting-actions">', cameraPanel);
  const startButton = source.indexOf('Magsimula ng Bagong Bilangan', cameraPanel);

  assert.ok(cameraPanel > -1, 'the live camera panel must exist');
  assert.ok(summaryPanel > cameraPanel, 'the count/history panel must follow the live camera panel');
  assert.ok(actions > cameraPanel && actions < summaryPanel, 'count actions must be inside the live camera panel');
  assert.ok(startButton > actions && startButton < summaryPanel, 'the Start Count button must be inside the live camera panel');
  assert.ok(
    source.indexOf('<div className="gate-farmer-camera-actions gate-counting-actions">', summaryPanel) === -1,
    'the count/history panel must no longer own the Start Count actions',
  );
  assert.ok(
    source.includes('sa tab na Live Camera upang simulan ang overnight count'),
    'history empty state must redirect the farmer to the Live Camera tab',
  );
});

test('Mobile tabs keep Live Camera and Bilangan & Kasaysayan distinct', () => {
  const source = readRepoFile('src/pages/LivestockMonitoringPage.tsx');
  const tabs = source.indexOf('className="breeding-main-tabs gate-mobile-tabs"');
  const tabBlock = source.slice(tabs, source.indexOf('<section className="gate-cctv-workspace"', tabs));

  assert.ok(
    tabBlock.includes('Live Camera') && tabBlock.includes('Bilangan &amp; Kasaysayan'),
    'mobile tabs must still expose both sections',
  );
  assert.ok(
    tabBlock.includes("setGateMobileTab('camera')") && tabBlock.includes("setGateMobileTab('history')"),
    'each mobile tab must switch the visible workspace panel',
  );
});

test('Count action styling follows the live camera panel', () => {
  const css = readRepoFile('src/pages/LivestockMonitoringPage.css');

  assert.ok(
    css.includes('.gate-cctv-camera-panel .gate-farmer-camera-actions .btn { width: 100%; }') &&
    css.includes('.gate-cctv-camera-panel .gate-farmer-camera-actions button:focus-visible'),
    'full-width buttons and focus rings must be scoped to the camera panel after the move',
  );
  assert.ok(
    !css.includes('.gate-cctv-summary-panel .gate-farmer-camera-actions'),
    'old history-panel action styles must be removed',
  );
});

test('Live CCTV preview exposes mobile expand/fullscreen and rotate controls without unmounting the stream', () => {
  const source = readRepoFile('src/pages/LivestockMonitoringPage.tsx');
  const css = readRepoFile('src/pages/LivestockMonitoringPage.css');

  const frameStart = source.indexOf('gate-video-frame gate-farmer-video-frame${cameraPreviewExpanded');
  const counterStart = source.indexOf('<div className="gate-cctv-counter"', frameStart);
  assert.ok(frameStart > -1 && counterStart > frameStart, 'the farm CCTV video frame must toggle is-expanded in place');

  const frameBlock = source.slice(frameStart, counterStart);
  assert.ok(frameBlock.includes('gate-preview-expand-btn'), 'CCTV preview must render an expand/collapse button');
  assert.ok(frameBlock.includes('gate-preview-rotate-btn'), 'expanded mobile CCTV preview must offer a landscape rotate button');
  assert.ok(frameBlock.includes('Palakihin') && frameBlock.includes('Isara'), 'expand toggle must have clear Tagalog labels');
  assert.ok(source.includes("document.body.classList.add('cctv-preview-expanded')"), 'fullscreen preview must lock chrome via body class');

  assert.ok(
    css.includes('.gate-cctv-camera-panel .gate-farmer-video-frame.is-expanded') &&
    css.includes('position: fixed !important;') &&
    css.includes('height: 100dvh !important;'),
    'expanded CCTV preview must fill the full mobile viewport',
  );
  assert.ok(
    css.includes('.gate-cctv-camera-panel .gate-farmer-video-frame.is-expanded.is-rotated') &&
    css.includes('rotate(90deg) !important;'),
    'rotated fullscreen preview must support mobile landscape orientation',
  );
});

test('Start Count uses a styled confirmation modal and no native browser alert/confirm/prompt calls remain in src/', () => {
  const source = readRepoFile('src/pages/LivestockMonitoringPage.tsx');
  assert.ok(
    source.includes('showFarmStartCountConfirm') && source.includes('gate-count-start-title'),
    'Start Count must render a styled confirmation modal dialog',
  );
  assert.ok(
    !source.includes('window.confirm('),
    'LivestockMonitoringPage must not use native window.confirm',
  );

  const srcRoot = path.join(ROOT, 'src');
  const violations = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) {
        const text = fs.readFileSync(full, 'utf8');
        if (/\bwindow\.(alert|confirm|prompt)\s*\(/.test(text)) {
          violations.push(path.relative(ROOT, full));
        }
      }
    }
  };
  walk(srcRoot);
  assert.deepEqual(violations, [], 'No native window.alert/confirm/prompt dialogs should remain in src/');
});

test('Live CCTV records gate crossings, persists CameraCrossing fallback logs, and loads crossing history across sessions', () => {
  const gateway = readRepoFile('api/_lib/cameraGateway.ts');
  const route = readRepoFile('api/_routes/camera/counting-sessions.ts');
  const countingClient = readRepoFile('src/lib/cameraCounting.ts');
  const page = readRepoFile('src/pages/LivestockMonitoringPage.tsx');

  assert.ok(
    route.includes("body.action === 'record-crossing'") &&
    route.includes('persistCameraCountingCrossingsWithStatus'),
    'counting-sessions API must support record-crossing action',
  );
  assert.ok(
    countingClient.includes('export async function recordFarmCameraCrossing') &&
    countingClient.includes("action: 'record-crossing'"),
    'cameraCounting client must export recordFarmCameraCrossing',
  );
  assert.ok(
    gateway.includes('0.035') &&
    gateway.includes("module: 'CameraCrossing'") &&
    gateway.includes("action: 'crossing_detected'") &&
    gateway.includes(".eq('module', 'CameraCrossing')"),
    'cameraGateway must use float-safe 0.035 centroid margin and CameraCrossing activity_logs fallback',
  );
  assert.ok(
    page.includes('recordFarmCameraCrossing') &&
    page.includes('farmTrackCrossingRef') &&
    page.includes('farmResult.recent_crossings'),
    'LivestockMonitoringPage must detect Live CCTV crossings and merge recent_crossings',
  );
});

test('Zero-missing alert banner is suppressed and camera counting labels use consistent Taglish', () => {
  const gateway = readRepoFile('api/_lib/cameraGateway.ts');
  const page = readRepoFile('src/pages/LivestockMonitoringPage.tsx');

  assert.ok(
    gateway.includes("missingTotal === 0 && session.status === 'MISSING'") &&
    gateway.includes('status: normalizedStatus'),
    'clampCountingProgress must normalize stale MISSING status to COMPLETE when missingTotal is 0',
  );
  assert.ok(
    !gateway.includes('pagmamay-aring hayop'),
    'cameraGateway must use natural alagang hayop wording instead of pagmamay-aring hayop',
  );
  assert.ok(
    page.includes('(farmRemainingTotal ?? 0) > 0') &&
    page.includes("selectedFarmCountingSession.status !== 'COMPLETE'"),
    'Missing-animal alert banner must only render when remaining count is strictly greater than 0',
  );
  assert.ok(
    page.includes('NAKAPASOK / INAASAHAN') &&
    page.includes('Mga Sesyon') &&
    page.includes('Kasaysayan ng Tawid') &&
    page.includes('speciesLabel(event.animal_type)'),
    'LivestockMonitoringPage must display consistent Taglish labels and localized crossing species',
  );
});

