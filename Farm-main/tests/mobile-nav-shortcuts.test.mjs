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

test('Farmer mobile bottom nav swaps Paalala and Ulat for Camera Gate and AI Health Scanner', () => {
  const nav = readRepoFile('src/components/layout/MobileBottomNav.tsx');

  assert.ok(
    nav.includes("import { Home, ScanLine, Stethoscope, LayoutGrid, Users, Database, ShieldCheck } from 'lucide-react';"),
    'bottom nav must import camera and health-scan icons',
  );
  assert.ok(
    nav.includes('to="/livestock-monitoring"') &&
    nav.includes('label="Camera"') &&
    nav.includes('ariaLabel="Camera Gate"') &&
    nav.includes('<ScanLine size={20} strokeWidth={2.2} />'),
    'the alert slot must become a Camera Gate shortcut',
  );
  assert.ok(
    nav.includes('to="/health-screening"') &&
    nav.includes('label="AI Scan"') &&
    nav.includes('ariaLabel="AI Health Scanner"') &&
    nav.includes('<Stethoscope size={20} strokeWidth={2.2} />'),
    'the report slot must become an AI Health Scanner shortcut',
  );
  assert.ok(
    !nav.includes('label="Paalala"') &&
    !nav.includes('label="Ulat"') &&
    !nav.includes('to="/daily-alerts"') &&
    !nav.includes('to="/reports"'),
    'notification and report shortcuts must no longer occupy the bottom navbar',
  );
  assert.ok(
    nav.includes('label="Iba Pa"') &&
    nav.includes('badge={alertBadgeCount}'),
    'unread alert count must remain visible on the Iba Pa tab',
  );
});

test('Daily alerts and reports stay reachable from the Iba Pa sheet', () => {
  const more = readRepoFile('src/components/layout/MoreMenuSheet.tsx');
  const config = readRepoFile('src/components/layout/navigationConfig.tsx');
  const start = more.indexOf('const PRIMARY_DESTINATIONS = new Set([');
  const end = more.indexOf(']);', start);
  const primaryBlock = more.slice(start, end);

  assert.ok(
    primaryBlock.includes("'/livestock-monitoring'") &&
    primaryBlock.includes("'/health-screening'"),
    'the two new bottom-nav destinations should not be duplicated inside Iba Pa',
  );
  assert.ok(
    !primaryBlock.includes("'/daily-alerts'"),
    'daily alerts must remain available inside Iba Pa after leaving the bottom navbar',
  );
  assert.ok(
    more.includes("'/daily-alerts': 'Mga alerto at paalala sa bukid'") &&
    config.includes("{ to: '/daily-alerts', label: 'Mga Paalala'") &&
    config.includes("{ to: '/reports', label: 'Mga Ulat'"),
    'the More sheet still sources Paalala and Ulat from the shared navigation config',
  );
});

test('Mobile bottom navbar adapts dynamically to 4-tab and 5-tab accounts without leaving an empty right column', () => {
  const theme = readRepoFile('src/alpasfarm-theme.css');
  const mobileFixes = readRepoFile('public/mobile-account-fixes.css');

  assert.ok(
    !theme.includes('grid-template-columns: repeat(5, minmax(0, 1fr))'),
    'alpasfarm-theme.css must not hardcode a 5-column mobile bottom nav grid',
  );
  assert.ok(
    theme.includes('grid-auto-flow: column !important;') &&
    theme.includes('grid-auto-columns: minmax(0, 1fr) !important;') &&
    theme.includes('justify-items: center !important;') &&
    theme.includes('justify-self: center !important;'),
    'alpasfarm-theme.css must size and center mobile bottom nav items dynamically for any tab count',
  );
  assert.ok(
    mobileFixes.includes('nav.mobile-bottom-nav {') &&
    mobileFixes.includes('grid-template-columns: none !important;') &&
    mobileFixes.includes('grid-auto-flow: column !important;') &&
    mobileFixes.includes('grid-auto-columns: minmax(0, 1fr) !important;') &&
    mobileFixes.includes('nav.mobile-bottom-nav .mobile-nav-item {'),
    'public/mobile-account-fixes.css must also enforce dynamic centered bottom nav columns with higher specificity',
  );
});

test('Mobile header dropdowns do not clash in z-index and account avatars fall back cleanly', () => {
  const mobileFixes = readRepoFile('public/mobile-account-fixes.css');
  const header = readRepoFile('src/components/layout/AppHeader.tsx');

  assert.ok(
    !mobileFixes.includes('z-index: 10011') &&
    mobileFixes.includes('.profile-dropdown:not(.notif-dropdown)'),
    'profile menu must not sit above notification/bottom sheets or override notif-dropdown positioning',
  );
  assert.ok(
    header.includes('referrerPolicy="no-referrer"') &&
    header.includes('onError={() => setAvatarLoadFailed(true)}') &&
    header.includes('setProfileOpen(false);') &&
    header.includes('setNotifOpen(false);'),
    'AppHeader must protect OAuth/uploaded avatars with fallback initials and keep bell/profile menus mutually exclusive',
  );
});

