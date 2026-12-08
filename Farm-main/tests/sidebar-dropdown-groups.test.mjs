import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('navigationConfig groups related farmer modules into collapsible sidebar dropdowns while preserving flat list', () => {
  const navSrc = readRepoFile('src/components/layout/navigationConfig.tsx');

  assert.ok(
    navSrc.includes('export function getNavItemsForRole(') &&
      navSrc.includes('export function getSidebarNavGroupsForRole(') &&
      navSrc.includes("makeGroup('herd', 'Mga Hayop'") &&
      navSrc.includes("makeGroup('health', 'Kalusugan'") &&
      navSrc.includes("makeGroup('operations', 'Operasyon'") &&
      navSrc.includes("makeGroup('records', 'Mga Ulat at Tala'"),
    'navigationConfig must organize farmer links into Herd, Health, Operations, and Reports & Records dropdown groups',
  );
});

test('AppSidebar renders accordion dropdown groups with active-route auto-expand and aggregated badges', () => {
  const sidebarSrc = readRepoFile('src/components/layout/AppSidebar.tsx');
  const cssSrc = readRepoFile('src/index.css');
  const i18nSrc = readRepoFile('src/lib/i18n.ts') + '\n' + readRepoFile('src/lib/i18n/coreTranslations.ts');

  assert.ok(
    sidebarSrc.includes('getSidebarNavGroupsForRole(role)') &&
      sidebarSrc.includes('alpas-nav-group-trigger') &&
      sidebarSrc.includes('alpas-nav-group-children') &&
      sidebarSrc.includes('aria-expanded={isExpanded}') &&
      sidebarSrc.includes('activeGroupId') &&
      sidebarSrc.includes('groupBadgeCount'),
    'AppSidebar must render accessible collapsible dropdown groups with active-route expansion and badge rollups',
  );
  assert.ok(
    cssSrc.includes('.alpas-nav-group-children') && cssSrc.includes('.alpas-nav-group-trigger.is-group-active'),
    'index.css must style collapsible sidebar dropdown groups cleanly',
  );
  assert.ok(
    i18nSrc.includes("'Operasyon'") && i18nSrc.includes("'Mga Ulat at Tala'"),
    'i18n dictionary must include English and Bisaya translations for sidebar group headings',
  );
});
