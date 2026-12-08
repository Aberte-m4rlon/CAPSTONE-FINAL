import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

async function loadI18nModule() {
  const files = [
    'src/lib/i18n/coreTranslations.ts',
    'src/lib/i18n/farmTranslations.ts',
    'src/lib/i18n/gateAndAdminTranslations.ts',
    'src/lib/i18n.ts',
  ];
  const combined = files
    .map((f) => readRepoFile(f).replace(/^import\s+.*?;?\s*$/gm, ''))
    .join('\n');
  const transpiled = ts.transpileModule(combined, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  return import('data:text/javascript;base64,' + Buffer.from(transpiled).toString('base64'));
}

test('i18n translates Tagalog UI strings accurately into English and Bisaya while preserving brands and IDs', async () => {
  const i18n = await loadI18nModule();

  assert.deepEqual(
    i18n.LANGUAGE_OPTIONS.map((o) => o.code),
    ['tl', 'en', 'ceb'],
  );

  // Tagalog stays unchanged
  assert.equal(i18n.translateUiText('Kalagayan ng Bukid', 'tl'), 'Kalagayan ng Bukid');

  // Exact translations across core, farm, gate camera, settings, MyAI, and admin pages
  assert.equal(i18n.translateUiText('Kalagayan ng Bukid', 'en'), 'Farm Overview');
  assert.equal(i18n.translateUiText('Kalagayan ng Bukid', 'ceb'), 'Kahimtang sa Uma');
  assert.equal(i18n.translateUiText('Kambing at Tupa', 'en'), 'Goats & Sheep');
  assert.equal(i18n.translateUiText('Kambing at Tupa', 'ceb'), 'Kanding ug Karnero');
  assert.equal(i18n.translateUiText('Gamot at Gamit', 'en'), 'Inventory & Supplies');
  assert.equal(i18n.translateUiText('Gamot at Gamit', 'ceb'), 'Tambal ug Gamit');
  assert.equal(i18n.translateUiText('Walang naitalang benta', 'en'), 'No sales recorded');
  assert.equal(i18n.translateUiText('Walang naitalang benta', 'ceb'), 'Walay natala nga halina');
  assert.equal(i18n.translateUiText('Magsimula ng Bagong Bilangan', 'en'), 'Start New Count');
  assert.equal(i18n.translateUiText('Magsimula ng Bagong Bilangan', 'ceb'), 'Sugdi ang Bag-ong Ihap');
  assert.equal(i18n.translateUiText('Privacy ng Pampublikong QR Passport', 'en'), 'Public QR Passport Privacy');
  assert.equal(i18n.translateUiText('Kumusta! Ako si Katulong sa Bukid.', 'en'), 'Hello! I am your AI Farm Assistant.');
  assert.equal(i18n.translateUiText('Kabuuang Kalagayan at Datos ng Platform', 'en'), 'Overall Platform Status & Data');
  assert.equal(i18n.translateUiText('Kailangan ng Aksyon', 'en'), 'Action Required');
  assert.equal(i18n.translateUiText('Malapit nang mapaso', 'en'), 'Expiring Soon');

  // Dynamic numeric patterns & split JSX fragments
  assert.equal(i18n.translateUiText('5 kambing at tupa sa bukid', 'en'), '5 goats & sheep on the farm');
  assert.equal(i18n.translateUiText('5 kambing at tupa sa bukid', 'ceb'), '5 ka kanding ug karnero sa uma');
  assert.equal(i18n.translateUiText('3 Kambing · 2 Tupa', 'en'), '3 Goats · 2 Sheep');
  assert.equal(i18n.translateUiText('3 Kambing · 2 Tupa', 'ceb'), '3 Kanding · 2 Karnero');
  assert.equal(i18n.translateUiText('7 araw ang natitira', 'en'), '7 days left');
  assert.equal(i18n.translateUiText('7 araw ang natitira', 'ceb'), '7 ka adlaw ang nabilin');
  assert.equal(i18n.translateUiText('2 NATITIRA', 'en'), '2 REMAINING');
  assert.equal(i18n.translateUiText('Bambi — Oras na para timbangin muli', 'en'), 'Bambi — Time to weigh again');
  assert.equal(i18n.translateUiText('buntis ·', 'en'), 'pregnant ·');
  assert.equal(i18n.translateUiText('naitalang benta', 'en'), 'recorded sales');

  // Compound segments separated by middot
  assert.equal(i18n.translateUiText('Kambing · Walang lahi', 'en'), 'Goat · No breed specified');
  assert.equal(i18n.translateUiText('Kambing · Walang lahi', 'ceb'), 'Kanding · Walay kaliwat');

  // Preserves surrounding whitespace and leaves IDs/emails/brands untouched
  assert.equal(i18n.translateUiText('  Mga Ulat  ', 'en'), '  Reports  ');
  assert.equal(i18n.translateUiText('ALPAS FARM', 'en'), 'ALPAS FARM');
  assert.equal(i18n.translateUiText('GT-001', 'ceb'), 'GT-001');
  assert.equal(i18n.translateUiText('farmer@alpasfarm.ph', 'en'), 'farmer@alpasfarm.ph');
});

test('LanguageProvider and header LanguageToggle are wired across App, AppHeader, AuthPage, and PublicAnimalPage', () => {
  const appSrc = readRepoFile('src/App.tsx');
  const headerSrc = readRepoFile('src/components/layout/AppHeader.tsx');
  const authSrc = readRepoFile('src/pages/AuthPage.tsx');
  const publicSrc = readRepoFile('src/pages/PublicAnimalPage.tsx');
  const toggleSrc = readRepoFile('src/components/common/LanguageToggle.tsx');
  const ctxSrc = readRepoFile('src/context/LanguageContext.tsx');

  assert.ok(appSrc.includes('<LanguageProvider>') && appSrc.includes('</LanguageProvider>'), 'App.tsx must wrap routes with LanguageProvider');
  assert.ok(headerSrc.includes('<LanguageToggle'), 'AppHeader.tsx must render LanguageToggle in the header');
  assert.ok(
    headerSrc.includes('createPortal(') &&
      headerSrc.includes('profileMenuRef') &&
      headerSrc.includes('zIndex: 20060'),
    'AppHeader.tsx must portal the profile dropdown above the mobile search bar',
  );
  assert.ok(authSrc.includes('<LanguageToggle'), 'AuthPage.tsx must render LanguageToggle in the auth header');
  assert.ok(publicSrc.includes('<LanguageToggle'), 'PublicAnimalPage.tsx must render LanguageToggle in the public QR header');
  assert.ok(
    toggleSrc.includes('data-no-translate="true"') &&
      toggleSrc.includes('createPortal(') &&
      toggleSrc.includes('zIndex: 20060') &&
      toggleSrc.includes('LANGUAGE_OPTIONS') &&
      toggleSrc.includes('lang-toggle-segmented') &&
      toggleSrc.includes('lang-toggle-pill-btn'),
    'LanguageToggle must provide desktop segmented and portaled mobile dropdown toggles above mobile search',
  );
  assert.ok(
    ctxSrc.includes('MutationObserver') &&
      ctxSrc.includes('LANGUAGE_STORAGE_KEY') &&
      ctxSrc.includes('WeakMap') &&
      ctxSrc.includes('SKIP_TEXT_TAGS') &&
      ctxSrc.includes('SKIP_ATTR_TAGS'),
    'LanguageContext must persist language choice, translate textarea attributes safely, and translate DOM text nodes without breaking React',
  );
});
