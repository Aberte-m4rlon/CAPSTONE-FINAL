import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('Shared tabular export utility and trigger enforce PDF-only downloads', () => {
  const exporter = readRepoFile('src/lib/reportExport.ts');
  const exportBtn = readRepoFile('src/components/ui/ExportMenuButton.tsx');
  const uiIndex = readRepoFile('src/components/ui/index.ts');

  assert.ok(
    exporter.includes("import { jsPDF } from 'jspdf'") &&
      exporter.includes("export type ExportFormat = 'pdf';") &&
      exporter.includes("format: 'pdf'") &&
      !exporter.includes("extension: 'xls'") &&
      !exporter.includes("extension: 'csv'") &&
      !exporter.includes("extension: 'doc'") &&
      !exporter.includes("extension: 'json'"),
    'reportExport must support PDF-only tabular downloads without XLS/CSV/DOC/JSON',
  );
  assert.ok(
    !exportBtn.includes('createPortal(') &&
      exportBtn.includes("downloadTabularExport('pdf', data)") &&
      exportBtn.includes("label = 'I-download PDF'"),
    'ExportMenuButton must trigger a direct 1-click PDF download without a multi-format dropdown',
  );
  assert.ok(
    uiIndex.includes("export * from './ExportMenuButton'"),
    'ui/index.ts must export ExportMenuButton',
  );
});

test('Tabular PDF downloads exist only on Reports and printable audit pages while keeping important print/QR/receipt dialogs intact', () => {
  const allowedPages = [
    'src/pages/ReportsPage.tsx',
    'src/pages/ActivityLogPage.tsx',
    'src/pages/AdminPage.tsx',
  ];
  for (const relPath of allowedPages) {
    const content = readRepoFile(relPath);
    assert.ok(content.includes('<ExportMenuButton'), `${relPath} must keep PDF ExportMenuButton`);
  }

  const adminPage = readRepoFile('src/pages/AdminPage.tsx');
  assert.ok(
    adminPage.includes('showCsv: false') && adminPage.includes('showCsv: true'),
    'AdminPage must restrict download button only to the system data report section',
  );

  const removedPages = [
    'src/pages/AnimalsPage.tsx',
    'src/pages/SalesPage.tsx',
    'src/pages/InventoryPage.tsx',
    'src/pages/VaccinationsPage.tsx',
    'src/pages/MortalityPage.tsx',
    'src/pages/TreatmentsPage.tsx',
    'src/pages/BreedingPage.tsx',
  ];
  for (const relPath of removedPages) {
    const content = readRepoFile(relPath);
    assert.ok(!content.includes('<ExportMenuButton'), `${relPath} must not render extra header tabular download button`);
  }

  const salesPage = readRepoFile('src/pages/SalesPage.tsx');
  const animalsPage = readRepoFile('src/pages/AnimalsPage.tsx');
  const qrCardModal = readRepoFile('src/components/domain/health/AnimalQRCardModal.tsx');
  assert.ok(
    salesPage.includes('downloadSaleReceiptPdf') &&
      salesPage.includes('printSaleReceipt') &&
      animalsPage.includes('downloadQR') &&
      animalsPage.includes('printQR') &&
      qrCardModal.includes('buildLabeledAnimalQrDataUrl'),
    'Important printable documents (sale receipt PDF/print and QR tag cards) must remain intact',
  );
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
