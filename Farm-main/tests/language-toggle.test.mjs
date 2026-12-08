import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

async function loadI18nModule() {
  const source = readRepoFile('src/lib/i18n.ts');
  const transpiled = ts.transpileModule(source, {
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

  // Exact translations
  assert.equal(i18n.translateUiText('Kalagayan ng Bukid', 'en'), 'Farm Overview');
  assert.equal(i18n.translateUiText('Kalagayan ng Bukid', 'ceb'), 'Kahimtang sa Uma');
  assert.equal(i18n.translateUiText('Kambing at Tupa', 'en'), 'Goats & Sheep');
  assert.equal(i18n.translateUiText('Kambing at Tupa', 'ceb'), 'Kanding ug Karnero');
  assert.equal(i18n.translateUiText('Gamot at Gamit', 'en'), 'Inventory & Supplies');
  assert.equal(i18n.translateUiText('Gamot at Gamit', 'ceb'), 'Tambal ug Gamit');

  // Dynamic numeric patterns
  assert.equal(i18n.translateUiText('5 kambing at tupa sa bukid', 'en'), '5 goats & sheep on the farm');
  assert.equal(i18n.translateUiText('5 kambing at tupa sa bukid', 'ceb'), '5 ka kanding ug karnero sa uma');
  assert.equal(i18n.translateUiText('3 Kambing · 2 Tupa', 'en'), '3 Goats · 2 Sheep');
  assert.equal(i18n.translateUiText('3 Kambing · 2 Tupa', 'ceb'), '3 Kanding · 2 Karnero');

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
    ctxSrc.includes('MutationObserver') && ctxSrc.includes('LANGUAGE_STORAGE_KEY') && ctxSrc.includes('WeakMap'),
    'LanguageContext must persist language choice and safely translate DOM text nodes without breaking React',
  );
});
