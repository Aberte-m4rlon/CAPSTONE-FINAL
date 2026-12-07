import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('1. Duplicate action buttons are removed across farm management pages', () => {
  const inventory = readRepoFile('src/pages/InventoryPage.tsx');
  assert.ok(!inventory.includes('Magdagdag ng Stock'), 'Duplicate Magdagdag ng Stock button should be removed');
  assert.ok(!inventory.includes('+ Kambing / Tupa'), 'Duplicate + Kambing / Tupa shortcut should be removed');
  assert.ok(inventory.includes('Magdagdag ng Gamit'), 'Primary Magdagdag ng Gamit button must remain');

  const breeding = readRepoFile('src/pages/BreedingPage.tsx');
  assert.ok(!/<EmptyState[\s\S]{0,400}action=/.test(breeding), 'Breeding empty state should not duplicate add action button');

  const treatments = readRepoFile('src/pages/TreatmentsPage.tsx');
  assert.ok(!/<EmptyState[\s\S]{0,400}action=/.test(treatments), 'Treatments empty state should not duplicate add action button');
  assert.equal((treatments.match(/Mag-record ng Gamutan/g) || []).length, 1, 'Only header Mag-record ng Gamutan CTA should remain');

  const vaccinations = readRepoFile('src/pages/VaccinationsPage.tsx');
  assert.ok(!/<EmptyState[\s\S]{0,400}action=/.test(vaccinations), 'Vaccinations empty state should not duplicate add action button');

  const sales = readRepoFile('src/pages/SalesPage.tsx');
  assert.ok(!/<EmptyState[\s\S]{0,400}action=/.test(sales), 'Sales empty state should not duplicate add action button');

  const animals = readRepoFile('src/pages/AnimalsPage.tsx');
  assert.ok(!/<EmptyState[\s\S]{0,400}action=/.test(animals), 'Animals empty state should not duplicate add action button');

  const profile = readRepoFile('src/pages/AnimalProfilePage.tsx');
  assert.ok(!profile.includes('Tingnan ang kalusugan at mga tala'), 'Duplicate alert link button should be removed');
  assert.ok(!profile.includes('Magtala ng treatment'), 'Duplicate Health tab treatment button should be removed');
  assert.ok(!profile.includes('Magsagawa ng Scan'), 'Duplicate Health tab scan button should be removed');
  assert.ok(!profile.includes('Buksan ang QR ID card'), 'Duplicate Records tab QR button should be removed');
});

test('2. Animal profile photo upload saves directly without manual AI gate and triggers ReID enrollment', () => {
  const profile = readRepoFile('src/pages/AnimalProfilePage.tsx');
  assert.ok(!profile.includes('photoInspected'), 'Blocking photoInspected gate should be removed');
  assert.ok(!profile.includes('inspectProfilePhoto'), 'Manual inspectProfilePhoto gate should be removed');
  assert.ok(profile.includes('uploadAnimalProfilePhoto'), 'Profile page should upload photo via uploadAnimalProfilePhoto');
  assert.ok(profile.includes('enrollAnimalForRecognition'), 'Profile photo upload should enroll animal into AI recognition');

  const animals = readRepoFile('src/pages/AnimalsPage.tsx');
  assert.ok(animals.includes('uploadAnimalProfilePhoto'), 'Animals add/edit modal should support direct photo upload');
  assert.ok(animals.includes('enrollAnimalForRecognition'), 'Animals modal photo save should enroll animal into AI recognition');
});

test('3. AI Health Scanner removes manual animal dropdown and auto-identifies animals from camera/uploads', () => {
  const scanner = readRepoFile('src/pages/HealthScreeningPage.tsx');
  assert.ok(!scanner.includes('id="top-animal-select"'), 'Manual animal <select> dropdown must be removed');
  assert.ok(!scanner.includes('farmAnimals[0].id'), 'Scanner must not blindly auto-select farmAnimals[0]');
  assert.ok(scanner.includes('identifyAnimalFromImage'), 'Scanner must call identifyAnimalFromImage automatically');
  assert.ok(scanner.includes('enrollAnimalForRecognition'), 'Saving confirmed scan must reinforce AI recognition gallery');
  assert.ok(scanner.includes('Auto-Identify sa Camera'), 'Scanner header should show Auto-ID status indicator');
});

test('4. Backend ReID endpoints and ML server routes are wired cleanly', () => {
  const apiServer = readRepoFile('deploy/hostinger/api-server.mjs');
  assert.ok(apiServer.includes('/api/animals/enroll'), 'api-server.mjs must expose /api/animals/enroll');
  assert.ok(apiServer.includes('/api/animals/identify'), 'api-server.mjs must expose /api/animals/identify');
  assert.ok(apiServer.includes('/api/animals/upload-photo'), 'api-server.mjs must expose /api/animals/upload-photo');

  const routeFiles = [...apiServer.matchAll(/\['(\/api\/[^']+)',\s*'([^']+)\.mjs'\]/g)];
  assert.ok(routeFiles.length >= 30, 'api-server.mjs should register the expected route map');
  const resolveApiSourcePath = (file) => {
    const direct = path.join(ROOT, 'api', `${file}.ts`);
    if (fs.existsSync(direct)) return `api/${file}.ts`;
    const consolidated = path.join(ROOT, 'api', '_routes', `${file}.ts`);
    if (fs.existsSync(consolidated)) return `api/_routes/${file}.ts`;
    return null;
  };
  for (const [, route, file] of routeFiles) {
    assert.ok(
      resolveApiSourcePath(file),
      `${route} must have api/${file}.ts (or api/_routes/${file}.ts) source for the Hostinger build`,
    );
  }
  for (const route of ['upload-photo', 'enroll', 'identify']) {
    const resolved = resolveApiSourcePath(`animals/${route}`);
    assert.ok(resolved, `animals/${route} source must exist`);
    const source = readRepoFile(resolved);
    assert.ok(source.includes('authorizeAnimalReidRequest'), `${route} must verify ownership via Supabase auth`);
  }
  assert.ok(
    readRepoFile('api/animals/enroll.ts').includes("callReidApi('enroll'"),
    'enroll must proxy to the private ML Re-ID service',
  );
  assert.ok(
    readRepoFile('api/animals/identify.ts').includes("callReidApi('identify'"),
    'identify must proxy to the private ML Re-ID service',
  );
  assert.ok(
    readRepoFile('compose.hostinger.yml').includes('reid_gallery_data:/app/runs/reid_gallery'),
    'Hostinger deployment must persist the ML Re-ID gallery across container recreation',
  );

  const mlMain = readRepoFile('ml-server/app/main.py');
  assert.ok(mlMain.includes('/api/v1/reid/status'), 'ML server must expose /api/v1/reid/status');
  assert.ok(mlMain.includes('/api/v1/reid/enroll'), 'ML server must expose /api/v1/reid/enroll');
  assert.ok(mlMain.includes('/api/v1/reid/identify'), 'ML server must expose /api/v1/reid/identify');
  assert.ok(mlMain.includes('/api/v1/reid/remove'), 'ML server must expose /api/v1/reid/remove');

  const animalReIdPy = readRepoFile('ml-server/app/animal_reid.py');
  assert.ok(animalReIdPy.includes('BACKBONE_FEATURE_LAYERS'), 'animal_reid.py must extract YOLO backbone embeddings');
  assert.ok(animalReIdPy.includes('enroll_animal_image'), 'animal_reid.py must implement enroll_animal_image');
  assert.ok(animalReIdPy.includes('identify_animal_from_image'), 'animal_reid.py must implement identify_animal_from_image');
});

test('5. Dark neumorphic design tokens, theme switcher, and chart theming are configured', () => {
  const themeCss = readRepoFile('src/alpasfarm-theme.css');
  for (const token of ['#171C24', '#1C232D', '#222B36', '#273340', '#F1F5F2', '#A6B3BD', '#778794', '#20B86A', '#158A50']) {
    assert.ok(themeCss.includes(token), `alpasfarm-theme.css must define dark neumorphic token ${token}`);
  }
  assert.ok(themeCss.includes('[data-theme="dark"] .dash-stat-card'), 'Dashboard stat cards must have dark neumorphic rules');

  const themeContext = readRepoFile('src/context/ThemeContext.tsx');
  assert.ok(themeContext.includes('prefers-color-scheme: dark'), 'ThemeContext must sync with system color scheme when unset');
  assert.ok(themeContext.includes('meta[name="theme-color"]'), 'ThemeContext must keep browser theme-color meta tag in sync');

  const header = readRepoFile('src/components/layout/AppHeader.tsx');
  assert.ok(header.includes('useTheme') && header.includes('toggleTheme') && header.includes('Dark Mode') && header.includes('Light Mode'), 'AppHeader must expose the single consolidated Light/Dark theme switcher');

  const profilePage = readRepoFile('src/pages/AnimalProfilePage.tsx');
  assert.ok(
    profilePage.includes('useTheme') &&
    !profilePage.includes("ticks: { color: 'var(--text-secondary)'") &&
    profilePage.includes("ticks: { color: darkMode ? '#A6B3BD' : '#4C6959' }"),
    'AnimalProfilePage Chart.js scales must resolve real colors for dark/light mode',
  );

  const mobileHideRegex = /@media \(max-width: 767px\)\s*\{[\s\S]{0,400}\.topbar-menu-btn\s*\{\s*display:\s*none\s*!important;/;
  assert.ok(mobileHideRegex.test(themeCss), 'alpasfarm-theme.css must hide .topbar-menu-btn on mobile (<= 767px)');

  const indexCss = readRepoFile('src/index.css');
  assert.ok(themeCss.includes('--neu-shadow-inset') && indexCss.includes('--neu-shadow-sm'), 'Buttons, filter controls, and mobile sheet items must apply soft neumorphic shadows');
  const comboBox = readRepoFile('src/components/ComboBox.tsx');
  assert.ok(comboBox.includes('--neu-surface-raised') && comboBox.includes('--neu-shadow-raised'), 'ComboBox dropdown must use soft neumorphic surface and shadow tokens');
  assert.ok(/\.alpas-card\s+\.alpas-empty-state,\s*\.card\s+\.alpas-empty-state/.test(themeCss), 'EmptyState inside Card must flatten nested border and shadow');
  assert.ok(indexCss.includes('grid-column: 1 / -1') && !/sales-stats-grid\s*\{\s*display:\s*flex/.test(indexCss.slice(-800)), 'Mobile sales KPI grid must use compact 2-column grid instead of horizontal clipping');

  const superAdmin = readRepoFile('src/pages/SuperAdminPage.tsx');
  assert.ok(!superAdmin.includes('--alpafarm-surface-muted') && superAdmin.includes('--neu-surface-soft'), 'SuperAdminPage roleBadge must use themed --neu-surface-soft token');
  const adminPage = readRepoFile('src/pages/AdminPage.tsx');
  assert.ok(!adminPage.includes('#F4FAF5') && adminPage.includes('--neu-surface-soft'), 'AdminPage roleBadgeStyle must use themed --neu-surface-soft token');
});

test('6. Modal feedback lifecycle handles smooth animations for save success, error shake, and warning messages', () => {
  const mfSrc = readRepoFile('src/lib/modalFeedback.ts');
  assert.ok(mfSrc.includes('useModalFeedbackLifecycle') && mfSrc.includes('consumeRecentModalSuccess'), 'modalFeedback.ts must expose lifecycle and recent-success consumer');

  const uiModalSrc = readRepoFile('src/components/ui/Modal.tsx');
  const legacyModalSrc = readRepoFile('src/components/Modal.tsx');
  const statusFeedbackSrc = readRepoFile('src/components/ui/ModalStatusFeedback.tsx');
  const toastSrc = readRepoFile('src/components/ui/Toast.tsx');
  const inputSrc = readRepoFile('src/components/ui/Input.tsx');
  const themeCss = readRepoFile('src/alpasfarm-theme.css');

  assert.ok(uiModalSrc.includes('ModalStatusContext') && uiModalSrc.includes('ModalSuccessOverlay') && uiModalSrc.includes('alpas-confirm-icon-pulse'), 'ui/Modal.tsx must render contextual banners, animated success overlay, and warning confirm icon');
  assert.ok(legacyModalSrc.includes('useModalFeedbackLifecycle') && legacyModalSrc.includes('ModalSuccessOverlay'), 'components/Modal.tsx must reuse shared modal outcome animations');
  assert.ok(statusFeedbackSrc.includes('useModalValidationFeedback') && inputSrc.includes('alpas-field-error-text'), 'FormField validation errors must automatically trigger error shake and summary banner in modals');
  assert.ok(toastSrc.includes('publishModalFeedback'), 'ToastProvider must publish feedback events to active open modals');
  for (const kf of ['alpasModalEnter', 'alpasModalShakeA', 'alpasModalWarnPulseA', 'alpasModalSuccessExit', 'alpasCheckStrokeDraw', 'alpasWarningIconPulse']) {
    assert.ok(themeCss.includes(kf), `alpasfarm-theme.css must define @keyframes ${kf}`);
  }
  assert.ok(mfSrc.includes('registerOpenModal') && mfSrc.includes('publishModalFeedback'), 'modalFeedback.ts must track modal stack safely');
});

test('7. LandingPage is removed and root redirects unauthenticated users cleanly to /login', () => {
  const appTsx = readRepoFile('src/App.tsx');
  assert.ok(!appTsx.includes('LandingPage'), 'App.tsx must not import or render LandingPage');
  assert.ok(appTsx.includes('<Route path="/" element={<RootLoginRedirect />} />') && appTsx.includes("pathname: '/login'"), 'App.tsx root route must redirect unauthenticated users to /login while preserving URL params');
  assert.ok(!fs.existsSync(path.join(ROOT, 'src/pages/LandingPage.tsx')), 'LandingPage.tsx must be removed');
  assert.ok(!fs.existsSync(path.join(ROOT, 'src/pages/LandingPage.css')), 'LandingPage.css must be removed');
});

test('8. AuthPage and SecurityCaptcha use Soft Neumorphic UI, theme sync, query routing, and animations without blur', () => {
  const authTsx = readRepoFile('src/pages/AuthPage.tsx');
  const authCss = readRepoFile('src/pages/AuthPage.css');
  const themeCss = readRepoFile('src/alpasfarm-theme.css');
  const captchaTsx = readRepoFile('src/components/auth/SecurityCaptcha.tsx');
  const combinedAuthCss = `${authCss}\n${themeCss}`;

  assert.ok(authTsx.includes('resolveViewFromLocation'), 'AuthPage must resolve view from both pathname and query string');
  assert.ok(authTsx.includes('switchView') && authTsx.includes('auth-form-stage'), 'AuthPage must wire animated stage switches and view routing');
  assert.ok(authTsx.includes('auth-topbar') && authTsx.includes('auth-theme-pill'), 'AuthPage must include utility header with theme toggle');
  assert.ok(!authTsx.includes('Bumalik sa Home'), 'AuthPage must not keep dead Home link after LandingPage removal');
  assert.ok(authTsx.includes('auth-brand-panel') && authTsx.includes('auth-input'), 'AuthPage must use Desktop split showcase and Soft Neumorphic inputs');

  assert.ok(captchaTsx.includes('useTheme'), 'SecurityCaptcha must subscribe to ThemeContext so Turnstile matches dark/light mode');
  assert.ok(!captchaTsx.includes('backdropFilter'), 'SecurityCaptcha must not use backdropFilter glassmorphism');
  assert.ok(captchaTsx.includes('auth-captcha-box'), 'SecurityCaptcha must use Soft Neumorphic .auth-captcha-box styling');

  for (const cls of ['.auth-shell', '.auth-workspace', '.auth-card', '.auth-tabs', '.auth-submit-btn', '.auth-alert-error']) {
    assert.ok(authCss.includes(cls), `AuthPage.css must define ${cls}`);
  }
  for (const kf of ['authCardEnter', 'authShowcaseSettle', 'authViewEnter', 'authErrorShake', 'authHeroPan', 'authFloatY', 'authPulseDot', 'authSpin']) {
    assert.ok(combinedAuthCss.includes(kf), `AuthPage stylesheets must define @keyframes ${kf}`);
  }
  assert.ok(authCss.includes('prefers-reduced-motion: reduce'), 'AuthPage.css must respect reduced motion preferences');
  assert.ok(!authCss.includes('backdrop-filter'), 'AuthPage.css must stay pure Soft Neumorphic without backdrop-filter blur');
});

test('9. Breed is optional when adding or editing an animal in AnimalsPage and AnimalProfilePage', () => {
  const animals = readRepoFile('src/pages/AnimalsPage.tsx');
  const profile = readRepoFile('src/pages/AnimalProfilePage.tsx');

  assert.ok(
    animals.includes('label="Lahi (Breed · Opsyonal)"') &&
    animals.includes('breed: form.breed.trim() || null') &&
    !animals.includes('!form.breed'),
    'AnimalsPage must keep Breed optional and allow saving blank breed as null',
  );
  const optionalIdx = animals.indexOf('<summary>Iba pang detalye (opsyonal)</summary>');
  const breedIdx = animals.indexOf('label="Lahi (Breed · Opsyonal)"');
  assert.ok(optionalIdx > 0 && breedIdx > optionalIdx, 'Breed field must be inside Iba pang detalye (opsyonal)');
  assert.ok(
    profile.includes('label="Breed (Optional)"') &&
    profile.includes('breed: editForm.breed.trim() || null'),
    'AnimalProfilePage must label Breed as optional and save blank breed as null',
  );
});

