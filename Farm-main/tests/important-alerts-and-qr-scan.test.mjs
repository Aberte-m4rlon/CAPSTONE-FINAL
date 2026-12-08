import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as nodeCrypto from 'node:crypto';
import * as https from 'node:https';
import * as supabaseJs from '@supabase/supabase-js';
import { createRequire } from 'node:module';
import ts from 'typescript';

const requireCjs = createRequire(import.meta.url);
const webPushPkg = requireCjs('web-push');
const ROOT = process.cwd();
const readRepoFile = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

function loadApiModuleGraph(entryRelPath, mocks = {}) {
  const cache = new Map();
  function compileAndLoad(absPath) {
    const normalized = path.normalize(absPath);
    if (cache.has(normalized)) return cache.get(normalized).exports;
    const source = fs.readFileSync(normalized, 'utf8');
    const transpiled = ts.transpileModule(source, {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    const mod = { exports: {} };
    cache.set(normalized, mod);
    const localRequire = (specifier) => {
      if (specifier in mocks) return mocks[specifier];
      if (specifier === 'node:crypto') return nodeCrypto;
      if (specifier === 'https') return https;
      if (specifier === '@supabase/supabase-js') return supabaseJs;
      if (specifier === 'web-push') return webPushPkg;
      if (specifier.startsWith('.')) {
        const base = path.resolve(path.dirname(normalized), specifier);
        const target = fs.existsSync(`${base}.ts`)
          ? `${base}.ts`
          : fs.existsSync(`${base}.mjs`)
            ? `${base}.mjs`
            : path.join(base, 'index.ts');
        return compileAndLoad(target);
      }
      throw new Error(`Unexpected external require "${specifier}" from ${normalized}`);
    };
    new Function('require', 'module', 'exports', transpiled)(localRequire, mod, mod.exports);
    return mod.exports;
  }
  return compileAndLoad(path.join(ROOT, entryRelPath));
}

test('isImportantExternalAlert allows only urgent alerts (birth due, missing in pen, QR scan, critical health) and skips routine chatter', () => {
  const emailMod = loadApiModuleGraph('api/_lib/emailNotifications.ts', {
    './supabaseServer': { getSupabaseServiceRole: () => null },
  });

  // Important alerts -> MUST notify via Email + Background Push
  assert.equal(
    emailMod.isImportantExternalAlert({
      type: 'Breeding',
      relatedType: 'breeding',
      eventKey: 'breeding_due:brd-1',
      priority: 'Critical',
      title: 'May manganganak ngayon: Bambi',
      message: 'Inaasahang panganganak ngayon.',
    }),
    true,
  );
  assert.equal(
    emailMod.isImportantExternalAlert({
      type: 'Livestock Monitoring',
      relatedType: 'monitoring',
      eventKey: 'camera-count-missing:sess-9',
      priority: 'Critical',
      title: 'May kulang sa kulungan!',
      message: '1 kambing ang hindi pa nakakabalik.',
    }),
    true,
  );
  assert.equal(
    emailMod.isImportantExternalAlert({
      type: 'Livestock Monitoring',
      relatedType: 'qr_scan',
      eventKey: 'qr_scan:animal-1:abc:123:gps',
      priority: 'Critical',
      title: 'May nag-scan ng QR code: Bambi (GT-001)',
      message: 'Lokasyon ng phone: GPS: Calapan, Oriental Mindoro',
    }),
    true,
  );

  // Routine / non-urgent chatter -> MUST stay in-app only (no external Email/Push spam)
  assert.equal(
    emailMod.isImportantExternalAlert({
      type: 'Weight',
      eventKey: 'alert_weight-animal-1_2026-12-08',
      priority: 'Normal',
      title: 'Bambi — Oras na para timbangin muli',
      message: 'Mahigit isang buwan nang walang bagong tala ng timbang.',
    }),
    false,
  );
  assert.equal(
    emailMod.isImportantExternalAlert({
      type: 'Sales',
      relatedType: 'sale',
      priority: 'Normal',
      title: 'Naitala ang benta ni Milo',
      message: 'Nabenta sa halagang ₱6,500.',
    }),
    false,
  );
  assert.equal(
    emailMod.isImportantExternalAlert({
      type: 'Inventory',
      eventKey: 'alert_inventory-inv-1_2026-12-08',
      priority: 'Warning',
      title: 'Ivermectin — Mababa na ang stock',
      message: 'Natitira: 2 bottle',
    }),
    false,
  );
});

test('QR scan location resolver builds built-in ALPASFARM /qr-location map links (no Google Maps) and falls back to Vercel IP geolocation', async () => {
  const qrMod = loadApiModuleGraph('api/_routes/animals/qr-scan.ts', {
    '../../_lib/supabaseServer': { getSupabaseServiceRole: () => null },
  });
  const senderMod = loadApiModuleGraph('api/_lib/sender.ts');

  const gpsLoc = await qrMod.resolveScannerLocation(
    { headers: {} },
    { latitude: 13.4115, longitude: 121.1803, accuracyMeters: 14.4 },
    { reverseGeocodeFn: async () => 'Brgy. San Isidro, Calapan, Oriental Mindoro' },
  );
  assert.equal(gpsLoc.precision, 'gps');
  assert.equal(gpsLoc.accuracyMeters, 14);
  assert.ok(gpsLoc.mapPath.startsWith('/qr-location?'));
  assert.ok(gpsLoc.mapPath.includes('lat=13.411500') && gpsLoc.mapPath.includes('lng=121.180300'));
  assert.ok(!gpsLoc.mapPath.includes('google.com/maps'));
  assert.ok(gpsLoc.locationLabel.includes('Brgy. San Isidro, Calapan, Oriental Mindoro'));

  const ipLoc = await qrMod.resolveScannerLocation(
    {
      headers: {
        'x-vercel-ip-city': 'Calapan%20City',
        'x-vercel-ip-country-region': 'Oriental%20Mindoro',
        'x-vercel-ip-country': 'PH',
        'x-vercel-ip-latitude': '13.4117',
        'x-vercel-ip-longitude': '121.1803',
      },
    },
    {},
  );
  assert.equal(ipLoc.precision, 'ip');
  assert.ok(ipLoc.locationLabel.includes('Calapan City, Oriental Mindoro, PH'));
  assert.ok(ipLoc.mapPath.startsWith('/qr-location?'));
  assert.ok(ipLoc.mapPath.includes('lat=13.411700') && ipLoc.mapPath.includes('lng=121.180300'));

  // Verify email template renders phone location row and built-in ALPASFARM Map button (never Google Maps)
  const tpl = senderMod.buildEmailTemplate({
    title: 'May nag-scan ng QR code: Bambi (GT-001)',
    message: 'Lokasyon ng phone: GPS: Calapan, Oriental Mindoro',
    severity: 'critical',
    actionUrl: gpsLoc.mapPath,
    animalId: 'animal-1',
    locationLabel: gpsLoc.locationLabel,
    mapsUrl: gpsLoc.mapPath,
  });
  assert.ok(tpl.html.includes('Phone Location') && tpl.html.includes('Buksan sa ALPASFARM Map'));
  assert.ok(tpl.html.includes('/qr-location?lat=13.411500'));
  assert.ok(tpl.html.includes('Profile ng Hayop') && tpl.html.includes('/animals/animal-1'));
  assert.ok(!tpl.html.includes('google.com/maps'));

  // External Google Maps URLs must be rejected by sanitizeMapsUrl
  const rejectedGoogleTpl = senderMod.buildEmailTemplate({
    title: 'Test',
    message: 'Test',
    mapsUrl: 'https://www.google.com/maps?q=13.411500,121.180300',
  });
  assert.ok(!rejectedGoogleTpl.html.includes('google.com/maps'));
  assert.ok(!rejectedGoogleTpl.html.includes('Buksan sa ALPASFARM Map'));
});

test('Built-in ALPASFARM map page, Leaflet component, PublicAnimalPage, DailyAlertsPage, router, and push cron are wired end-to-end with zero Google Maps links', () => {
  const publicPage = readRepoFile('src/pages/PublicAnimalPage.tsx');
  const mapComponent = readRepoFile('src/components/common/AlpasLocationMap.tsx');
  const mapPage = readRepoFile('src/pages/ScanLocationMapPage.tsx');
  const appTsx = readRepoFile('src/App.tsx');
  const alertsPage = readRepoFile('src/pages/DailyAlertsPage.tsx');
  const qrScanRoute = readRepoFile('api/_routes/animals/qr-scan.ts');
  const router = readRepoFile('api/router.ts');
  const vercelJson = readRepoFile('vercel.json');
  const pushRoute = readRepoFile('api/_routes/push.ts');

  assert.ok(
    publicPage.includes('/api/animals/qr-scan')
      && publicPage.includes('navigator.geolocation.getCurrentPosition')
      && publicPage.includes('Ibahagi ang Eksaktong Lokasyon (GPS)')
      && publicPage.includes('AlpasLocationMap'),
    'PublicAnimalPage must notify owner on QR scan and show built-in ALPASFARM map',
  );
  assert.ok(
    mapComponent.includes("from 'leaflet'")
      && mapComponent.includes('openstreetmap.org')
      && mapComponent.includes('World_Imagery')
      && !mapComponent.includes('google.com/maps'),
    'AlpasLocationMap must use built-in Leaflet with Street/Satellite layers and zero Google Maps',
  );
  assert.ok(
    mapPage.includes('AlpasLocationMap') && appTsx.includes('path="/qr-location"'),
    'ScanLocationMapPage must be mounted at /qr-location',
  );
  assert.ok(alertsPage.includes('Buksan sa Mapa'), 'DailyAlertsPage must provide a direct built-in map button for QR scan alerts');
  assert.ok(!qrScanRoute.includes('google.com/maps'), 'qr-scan.ts must not generate Google Maps URLs');
  assert.ok(router.includes("'/api/animals/qr-scan'"), 'router.ts must register /api/animals/qr-scan');
  assert.ok(vercelJson.includes('/api/animals/qr-scan'), 'vercel.json must rewrite /api/animals/qr-scan');
  assert.ok(
    pushRoute.includes('syncBreedingDueAlertsIfNeeded'),
    'push cron sweep must sync breeding due-today alerts before flushing email and push queue',
  );
});
