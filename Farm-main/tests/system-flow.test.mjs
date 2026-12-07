import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('Auth and routing guards enforce is_active, OTP awaiting, /public/ priority, and /myai route', () => {
  const auth = readRepoFile('src/lib/auth.tsx');
  const authPage = readRepoFile('src/pages/AuthPage.tsx');
  const app = readRepoFile('src/App.tsx');

  assert.ok(
    auth.includes('Promise.resolve(pendingOtpPromise)') &&
      auth.includes('p && p.is_active === false') &&
      auth.indexOf("msg.includes('not confirmed')") < auth.indexOf("msg.includes('email')"),
    'auth.tsx must await OTP link verification, block deactivated sessions, and check not-confirmed before generic email errors',
  );
  assert.ok(
    authPage.includes('needsConfirmation') &&
      authPage.includes('resendVerificationCode') &&
      authPage.includes('pendingVerificationEmail'),
    'AuthPage.tsx must surface confirmation instructions and resend verification link UI',
  );
  assert.ok(
    app.indexOf("location.pathname.startsWith('/public/')") < app.lastIndexOf('if (loading || (user && !role))') &&
      app.includes('<MyAIPage />'),
    'App.tsx must render standalone /public/ QR views without waiting for auth loading and mount MyAIPage on /myai',
  );
});

test('Offline payload preparation skips updated_at on append-only tables and useFarmData hydrates on lie-fi events', () => {
  const offlineStore = readRepoFile('src/lib/offlineStore.ts');
  const useFarmData = readRepoFile('src/lib/useFarmData.tsx');

  assert.ok(
    offlineStore.includes('TABLES_WITHOUT_UPDATED_AT') &&
      offlineStore.includes("'camera_health_screenings'") &&
      offlineStore.includes("case 'correct_animal_death':"),
    'offlineStore.ts must omit updated_at for append-only tables and handle offline correct_animal_death',
  );
  assert.ok(
    !useFarmData.includes('if (navigator.onLine === false) {\n        void hydrateFromCache') &&
      useFarmData.includes('isStandalonePublicRoute'),
    'useFarmData must hydrate offline cache on network-error fallback and hide loadError banner on /public/',
  );
});

test('Lifecycle isolation excludes sold/deceased animals across Dashboard, Breeding, HealthCaseModal, Vaccinations, and AnimalsPage', () => {
  const dashboard = readRepoFile('src/pages/Dashboard.tsx');
  const breeding = readRepoFile('src/pages/BreedingPage.tsx');
  const breedingAlerts = readRepoFile('src/lib/breedingAlertClient.ts');
  const healthCaseModal = readRepoFile('src/components/domain/health/HealthCaseModal.tsx');
  const vaccinations = readRepoFile('src/pages/VaccinationsPage.tsx');
  const animalsPage = readRepoFile('src/pages/AnimalsPage.tsx');
  const profilePage = readRepoFile('src/pages/AnimalProfilePage.tsx');

  assert.ok(dashboard.includes('if (!activeAnimalIds.has(v.animal_id)) continue;') && dashboard.includes('activeAnimalIds.has(r.animal_id)'));
  assert.ok(
    breeding.includes('activeAnimalIds.has(record.animal_id)') &&
      breeding.includes("breeding_status: 'Nursing'") &&
      breeding.includes('mother_animal_id: selectedMother?.id || null') &&
      breedingAlerts.includes('status.eq.Deceased'),
  );
  assert.ok(healthCaseModal.includes('isAnimalActive'));
  assert.ok(vaccinations.includes('activeAnimalIds.has(v.animal_id)') && vaccinations.includes('confirmDelete.id'));
  assert.ok(animalsPage.includes('!isSold && <button onClick={() => handleArchive(a)}>') && !animalsPage.includes('Ibalik\n'));
  assert.ok(
    profilePage.includes('resolveProfileTab') &&
      profilePage.includes('setMortalityModalOpen(true)') &&
      profilePage.includes('resolvedScanMethod'),
  );
});

test('Reports, Admin, AI Chat, and Settings resolve audit gaps cleanly', () => {
  const reports = readRepoFile('src/pages/ReportsPage.tsx');
  const admin = readRepoFile('src/pages/AdminPage.tsx');
  const cloud = readRepoFile('src/components/FloatingAICloud.tsx');
  const aiChatApi = readRepoFile('api/_routes/ai/chat.ts');
  const settings = readRepoFile('src/pages/SettingsPage.tsx');
  const nav = readRepoFile('src/components/layout/navigationConfig.tsx');

  assert.ok(reports.includes('if (stockInTxs.length > 0 || Boolean(dateFrom || dateTo))'));
  assert.ok(admin.includes('if (profileErr) throw profileErr;') && admin.includes('phone: cleanPhone || null'));
  assert.ok(cloud.includes('dailyMetrics: gateMonitoring.dailyMetrics'));
  assert.ok(aiChatApi.includes('llama-4|scout|maverick'));
  assert.ok(settings.includes("params.get('tab') === 'notifications'") && settings.includes('saveQrPrivacySetting'));
  assert.ok(nav.includes('Gamot at Gamit') && !nav.includes('Gamot at Damit'));
});
