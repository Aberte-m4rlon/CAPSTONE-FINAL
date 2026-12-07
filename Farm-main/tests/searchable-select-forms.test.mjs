import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('SearchableSelect portals cleanly, supports multi-token filtering, mobile viewport resize, and JSX option children', () => {
  const searchableSelect = readRepoFile('src/components/ui/SearchableSelect.tsx');
  const inputUi = readRepoFile('src/components/ui/Input.tsx');
  const uiIndex = readRepoFile('src/components/ui/index.ts');

  assert.ok(
    searchableSelect.includes('export function extractSelectOptions') &&
      searchableSelect.includes("child.type === 'option'") &&
      searchableSelect.includes('tokens.every((token) => opt.searchText.includes(token))') &&
      searchableSelect.includes('createPortal(') &&
      searchableSelect.includes('window.visualViewport?.addEventListener') &&
      searchableSelect.includes('stopImmediatePropagation()'),
    'SearchableSelect must support options + children parsing, multi-token filtering, portal, mobile visualViewport, and modal-safe Escape handling',
  );
  assert.ok(
    inputUi.includes('<SearchableSelect') && inputUi.includes('searchable = true'),
    'ui/Input Select component must render SearchableSelect with searchable enabled by default',
  );
  assert.ok(
    uiIndex.includes("export * from './SearchableSelect'"),
    'ui/index.ts must export SearchableSelect',
  );
});

test('Form dropdowns across Sales, Mortality, Breeding, Health, Vaccinations, Inventory, Admin, Support, and Notifications support search-and-select', () => {
  const sales = readRepoFile('src/pages/SalesPage.tsx');
  const healthCase = readRepoFile('src/components/domain/health/HealthCaseModal.tsx');
  const inventory = readRepoFile('src/pages/InventoryPage.tsx');
  const mortality = readRepoFile('src/pages/MortalityPage.tsx');
  const breeding = readRepoFile('src/pages/BreedingPage.tsx');
  const vaccinations = readRepoFile('src/pages/VaccinationsPage.tsx');
  const medication = readRepoFile('src/components/domain/health/MedicationTreatmentModal.tsx');
  const support = readRepoFile('src/components/auth/HelpSupportModal.tsx');
  const notifPrefs = readRepoFile('src/components/domain/notifications/NotificationPreferencesCard.tsx');

  // Animal picker forms must use searchable <Select>, not raw <select>
  assert.ok(!sales.includes('<select\n                  className="form-select"\n                  value={selectedAnimalId}'));
  assert.ok(
    sales.includes('<Select\n                  value={selectedAnimalId}') &&
      sales.includes('searchPlaceholder="Maghanap ng pangalan, tag ID, o lahi..."'),
    'SalesPage sellForm animal selector must use searchable Select',
  );
  assert.ok(
    !healthCase.includes('<select') &&
      healthCase.includes('value={selectedAnimalId}') &&
      healthCase.includes('searchPlaceholder="Maghanap ng pangalan, tag ID, o lahi..."'),
    'HealthCaseModal must use searchable Select for animal, severity, and status',
  );
  assert.ok(
    inventory.includes('value={consumeAnimalId}') &&
      !inventory.includes('<select\n                  className="form-select"\n                  value={consumeAnimalId}'),
    'InventoryPage consume modal animal selector must use searchable Select',
  );
  assert.ok(
    mortality.includes('searchPlaceholder="Maghanap ng pangalan, tag ID, o eartag..."'),
    'MortalityPage animal selector must provide animal search placeholder and searchText',
  );
  assert.ok(
    breeding.includes('searchPlaceholder="Maghanap ng inahin') &&
      breeding.includes('searchPlaceholder="Maghanap ng barako'),
    'BreedingPage must provide search placeholders for female and male parent selectors',
  );
  assert.ok(
    vaccinations.includes('searchPlaceholder="Maghanap ng bakuna sa imbentaryo..."') &&
      vaccinations.includes('searchPlaceholder="Maghanap ng pangalan, tag ID, o lahi..."'),
    'VaccinationsPage must support searching both animals and inventory vaccines',
  );
  assert.ok(
    medication.includes('searchPlaceholder="Maghanap ng pangalan, tag ID, o lahi..."') &&
      medication.includes('searchPlaceholder="Maghanap ng gamot o kategorya..."'),
    'MedicationTreatmentModal must support searching both animals and medications',
  );
  assert.ok(
    !support.includes('<select') && support.includes('searchPlaceholder="Maghanap ng paksa..."'),
    'HelpSupportModal category picker must use searchable Select',
  );
  assert.ok(
    !notifPrefs.includes('<select') && notifPrefs.includes('<Select'),
    'NotificationPreferencesCard form dropdowns must use searchable Select',
  );
});

test('HealthScreeningPage animal profile modal includes live search filtering and CSS themes SearchableSelect', () => {
  const screening = readRepoFile('src/pages/HealthScreeningPage.tsx');
  const css = readRepoFile('src/index.css');

  assert.ok(
    screening.includes('const [animalPickerSearch, setAnimalPickerSearch] = useState') &&
      screening.includes('filteredCandidates.map') &&
      screening.includes('placeholder="Maghanap ng pangalan, tag ID, eartag, o lahi..."'),
    'HealthScreeningPage animal selector modal must allow searching animals',
  );
  assert.ok(
    css.includes('.alpas-select-menu') &&
      css.includes('[data-theme="dark"] .alpas-select-menu') &&
      css.includes('.alpas-select-search-input') &&
      css.includes('.alpas-select-option.is-selected'),
    'index.css must style SearchableSelect menu, search input, and options in light and dark themes',
  );
});
