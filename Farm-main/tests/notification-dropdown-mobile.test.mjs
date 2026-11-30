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

test('Header notification dropdown is a mobile-friendly sheet, not a bell-anchored 340px popup', () => {
  const header = readRepoFile('src/components/layout/AppHeader.tsx');
  assert.ok(
    header.includes('<div id="notification-dropdown" className="profile-dropdown notif-dropdown"') &&
    header.includes('<div className="notif-dropdown-list"'),
    'the notification panel must expose a dedicated list element for mobile scrolling',
  );
  assert.ok(
    header.includes('notifRef.current   && !notifRef.current.contains(target)'),
    'the fixed sheet must stay inside the notification ref so outside taps still close it',
  );

  const theme = readRepoFile('src/alpasfarm-theme.css');
  const mobileStart = theme.lastIndexOf('@media (max-width: 767px)');
  assert.ok(mobileStart > -1, 'a mobile breakpoint must exist for the header dropdown');
  const mobileCss = theme.slice(mobileStart);

  assert.ok(
    mobileCss.includes('.notif-dropdown {') &&
    mobileCss.includes('position: fixed !important;') &&
    mobileCss.includes('width: auto !important;') &&
    mobileCss.includes('min-width: 0 !important;') &&
    mobileCss.includes('max-width: none !important;'),
    'phones must use a fixed full-width notification sheet instead of the anchored desktop popup',
  );
  assert.ok(
    mobileCss.includes('top: calc(68px + env(safe-area-inset-top, 0px)) !important;') &&
    mobileCss.includes('left: max(8px, env(safe-area-inset-left, 8px)) !important;') &&
    mobileCss.includes('right: max(8px, env(safe-area-inset-right, 8px)) !important;'),
    'the sheet must sit below the sticky mobile header with safe-area aware gutters',
  );
  assert.ok(
    mobileCss.includes('max-height: calc(100dvh - 84px') &&
    mobileCss.includes('.notif-dropdown .notif-dropdown-list {') &&
    mobileCss.includes('max-height: none !important;') &&
    mobileCss.includes('overflow-y: auto !important;'),
    'the sheet must scroll internally on short phone viewports',
  );
  assert.ok(
    mobileCss.includes('.notif-dropdown .pd-header {') &&
    mobileCss.includes('flex-wrap: wrap !important;'),
    'the notification header actions must wrap on narrow screens',
  );
});
