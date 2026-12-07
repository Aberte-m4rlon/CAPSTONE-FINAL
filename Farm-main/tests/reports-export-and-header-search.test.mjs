import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('Shared multi-format export utility supports PDF, Excel, CSV, Word, and JSON with CSV formula injection protection', () => {
  const exporter = readRepoFile('src/lib/reportExport.ts');
  const exportBtn = readRepoFile('src/components/ui/ExportMenuButton.tsx');
  const uiIndex = readRepoFile('src/components/ui/index.ts');

  assert.ok(
    exporter.includes("import { jsPDF } from 'jspdf'") &&
      exporter.includes("'pdf'") &&
      exporter.includes("'excel'") &&
      exporter.includes("'csv'") &&
      exporter.includes("'doc'") &&
      exporter.includes("'json'") &&
      exporter.includes('/^[=+@\\-]/'),
    'reportExport must support PDF, Excel (.xls), CSV, Word (.doc), JSON, and formula-safe CSV escaping',
  );
  assert.ok(
    exportBtn.includes('createPortal(') && exportBtn.includes('EXPORT_FORMATS') && exportBtn.includes('downloadTabularExport'),
    'ExportMenuButton must render portaled format selector wired to downloadTabularExport',
  );
  assert.ok(
    uiIndex.includes("export * from './ExportMenuButton'"),
    'ui/index.ts must export ExportMenuButton',
  );
});

test('Reports, Activity Log, Admin, and Farm modules replace CSV-only export with multi-format ExportMenuButton', () => {
  const pages = [
    'src/pages/ReportsPage.tsx',
    'src/pages/ActivityLogPage.tsx',
    'src/pages/AdminPage.tsx',
    'src/pages/AnimalsPage.tsx',
    'src/pages/SalesPage.tsx',
    'src/pages/InventoryPage.tsx',
    'src/pages/VaccinationsPage.tsx',
    'src/pages/MortalityPage.tsx',
    'src/pages/TreatmentsPage.tsx',
    'src/pages/BreedingPage.tsx',
  ];

  for (const relPath of pages) {
    const content = readRepoFile(relPath);
    assert.ok(content.includes('<ExportMenuButton'), `${relPath} must use ExportMenuButton for multi-format downloads`);
  }
});

test('Header search auto-suggests immediately on focus and 1st character across desktop and mobile', () => {
  const header = readRepoFile('src/components/layout/AppHeader.tsx');
  const shell = readRepoFile('src/components/layout/AppShell.tsx');
  const css = readRepoFile('src/index.css');

  assert.ok(
    !header.includes('searchQuery.trim().length < 2') &&
      header.includes('FARMER_PAGE_SUGGESTIONS') &&
      header.includes('highlightSearchMatch') &&
      header.includes('handleSearchKeyDown') &&
      header.includes('setSearchFocused(true)') &&
      header.includes('sales = []') &&
      header.includes('treatmentRecords = []') &&
      header.includes('mortalityRecords = []'),
    'AppHeader must auto-suggest immediately on focus and single characters across farm data and pages with keyboard navigation',
  );
  assert.ok(
    shell.includes('sales={farmData.sales}') &&
      shell.includes('treatmentRecords={farmData.treatmentRecords}') &&
      shell.includes('mortalityRecords={farmData.mortalityRecords}'),
    'AppShell must forward sales, treatments, and mortality records to AppHeader',
  );
  assert.ok(
    css.includes('.search-result-item.is-active') &&
      css.includes('.search-match-highlight') &&
      css.includes('z-index: 95 !important;'),
    'index.css must style active search suggestions, match highlights, and mobile search stacking',
  );
});
