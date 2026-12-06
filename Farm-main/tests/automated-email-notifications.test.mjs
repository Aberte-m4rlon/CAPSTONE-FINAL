import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as nodeCrypto from 'node:crypto';
import * as https from 'node:https';
import * as supabaseJs from '@supabase/supabase-js';
import { createRequire } from 'node:module';
import ts from 'typescript';

const requireCjs = createRequire(import.meta.url);
const webPushPkg = requireCjs('web-push');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function createFakeSupabase(seed = {}) {
  const db = {
    notifications: [...(seed.notifications || [])],
    notification_deliveries: [...(seed.notification_deliveries || [])],
    notification_preferences: [...(seed.notification_preferences || [])],
    system_service_health_states: [...(seed.system_service_health_states || [])],
    profiles: [...(seed.profiles || [])],
  };
  const usersById = new Map(Object.entries(seed.usersById || {}));
  let idSeq = 1;

  function applyFilters(rows, filters) {
    return rows.filter((row) =>
      filters.every((f) => {
        if (f.op === 'eq') return row[f.col] === f.val;
        if (f.op === 'neq') return row[f.col] !== f.val;
        if (f.op === 'gte') return String(row[f.col] || '') >= String(f.val);
        if (f.op === 'in') return Array.isArray(f.val) && f.val.includes(row[f.col]);
        return true;
      }),
    );
  }

  function makeBuilder(table) {
    const state = {
      op: 'select',
      filters: [],
      orderCol: null,
      asc: true,
      limitCount: null,
      payload: null,
    };

    const builder = {
      select() { return builder; },
      insert(data) {
        state.op = 'insert';
        state.payload = Array.isArray(data) ? data : [data];
        return builder;
      },
      update(data) {
        state.op = 'update';
        state.payload = data;
        return builder;
      },
      upsert(data, opts = {}) {
        state.op = 'upsert';
        state.payload = { data: Array.isArray(data) ? data[0] : data, opts };
        return builder;
      },
      eq(col, val) { state.filters.push({ op: 'eq', col, val }); return builder; },
      neq(col, val) { state.filters.push({ op: 'neq', col, val }); return builder; },
      gte(col, val) { state.filters.push({ op: 'gte', col, val }); return builder; },
      in(col, val) { state.filters.push({ op: 'in', col, val }); return builder; },
      order(col, { ascending = true } = {}) { state.orderCol = col; state.asc = ascending; return builder; },
      limit(n) { state.limitCount = n; return builder; },
      async single() {
        const res = await exec();
        const first = Array.isArray(res.data) ? res.data[0] : res.data;
        return { data: first || null, error: res.error };
      },
      async maybeSingle() {
        const res = await exec();
        const first = Array.isArray(res.data) ? res.data[0] : res.data;
        return { data: first || null, error: res.error };
      },
      then(resolve, reject) {
        return exec().then(resolve, reject);
      },
    };

    async function exec() {
      const tableRows = db[table] || [];
      if (state.op === 'insert') {
        const inserted = [];
        for (const item of state.payload) {
          if (table === 'notifications' && item.event_key) {
            const dup = tableRows.find((r) => r.user_id === item.user_id && r.event_key === item.event_key);
            if (dup) return { data: null, error: { code: '23505', message: 'duplicate event_key' } };
          }
          if (table === 'notification_deliveries' && item.idempotency_key) {
            const dup = tableRows.find(
              (r) => r.user_id === item.user_id && r.channel === item.channel && r.idempotency_key === item.idempotency_key,
            );
            if (dup) return { data: null, error: { code: '23505', message: 'duplicate idempotency_key' } };
          }
          const row = {
            id: item.id || `${table}-${idSeq++}`,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            ...item,
          };
          tableRows.push(row);
          inserted.push(row);
        }
        return { data: inserted, error: null };
      }

      if (state.op === 'upsert') {
        const { data: item, opts } = state.payload;
        let existing = null;
        if (table === 'notification_preferences') {
          existing = tableRows.find((r) => r.user_id === item.user_id);
        } else if (table === 'notification_deliveries' && item.idempotency_key) {
          existing = tableRows.find(
            (r) => r.user_id === item.user_id && r.channel === item.channel && r.idempotency_key === item.idempotency_key,
          );
        } else if (opts?.onConflict === 'service_key,user_id') {
          existing = tableRows.find((r) => r.service_key === item.service_key && r.user_id === item.user_id);
        }
        if (existing) {
          Object.assign(existing, item, { updated_at: new Date().toISOString() });
          return { data: [existing], error: null };
        }
        const row = {
          id: item.id || `${table}-${idSeq++}`,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          ...item,
        };
        tableRows.push(row);
        return { data: [row], error: null };
      }

      if (state.op === 'update') {
        const matched = applyFilters(tableRows, state.filters);
        for (const r of matched) Object.assign(r, state.payload);
        return { data: matched, error: null };
      }

      let resRows = applyFilters(tableRows, state.filters);
      if (state.orderCol) {
        resRows = [...resRows].sort((a, b) => {
          const av = String(a[state.orderCol] || '');
          const bv = String(b[state.orderCol] || '');
          return state.asc ? av.localeCompare(bv) : bv.localeCompare(av);
        });
      }
      if (typeof state.limitCount === 'number') {
        resRows = resRows.slice(0, state.limitCount);
      }
      return { data: resRows, error: null };
    }

    return builder;
  }

  return {
    db,
    from(table) { return makeBuilder(table); },
    auth: {
      admin: {
        async getUserById(userId) {
          return { data: { user: usersById.get(userId) || null }, error: null };
        },
      },
    },
  };
}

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

    const fn = new Function('require', 'module', 'exports', transpiled);
    fn(localRequire, mod, mod.exports);
    return mod.exports;
  }

  return compileAndLoad(path.join(ROOT, entryRelPath));
}

function createMockRes() {
  const headers = new Map();
  const res = {
    statusCode: 200,
    body: null,
    headers,
    setHeader(k, v) { headers.set(String(k).toLowerCase(), v); return res; },
    getHeader(k) { return headers.get(String(k).toLowerCase()); },
    status(c) { res.statusCode = c; return res; },
    json(v) { res.body = v; return res; },
    end(v) { if (v !== undefined) res.body = v; return res; },
  };
  return res;
}

const FARMER_A = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', email: 'farmerA@alpasfarm.tech', email_confirmed_at: '2026-10-01T00:00:00Z' };
const FARMER_B = { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', email: 'farmerB@alpasfarm.tech', email_confirmed_at: '2026-10-01T00:00:00Z' };

test('1 & 2 & 4. Sends rich HTML alerts for Animal Health, Low Feed Inventory, and Missing Livestock with XSS escaping', async () => {
  const sentEmails = [];
  const fakeSb = createFakeSupabase({
    usersById: { [FARMER_A.id]: FARMER_A },
  });

  const emailMod = loadApiModuleGraph('api/_lib/emailNotifications.ts', {
    './supabaseServer': { getSupabaseServiceRole: () => fakeSb },
  });

  const mockSend = async (to, subject, html, text) => {
    sentEmails.push({ to, subject, html, text });
    return { success: true, provider: 'Resend', messageId: `msg_${sentEmails.length}` };
  };

  // Scenario 1: Animal Health Alert (including HTML escape payload test)
  const healthRes = await emailMod.recordAndSendAutomatedNotification(
    fakeSb,
    {
      userId: FARMER_A.id,
      type: 'Health',
      title: 'Kritikal na Kalusugan: GOAT-014 <script>alert(1)</script>',
      message: 'Mataas ang lagnat (41.2 °C) at mahina ang paghinga.',
      priority: 'Critical',
      severity: 'critical',
      link: '/animals/animal-14',
      animalId: 'animal-14',
      eventKey: 'health_crit_14',
      metadata: {
        animalTag: 'GOAT-014',
        animalName: 'Bantay',
        species: 'Kambing',
        condition: 'High Fever & Respiratory Distress',
        recommendedAction: 'Ihiwalay ang hayop at tumawag ng beterinaryo agad.',
      },
    },
    { sendEmailFn: mockSend },
  );
  assert.equal(healthRes.emailStatus, 'sent');

  // Scenario 2: Low-Feed Inventory Alert
  const invRes = await emailMod.recordAndSendAutomatedNotification(
    fakeSb,
    {
      userId: FARMER_A.id,
      type: 'Inventory',
      title: 'Mababang Stock: Goat Grower Pellets',
      message: 'Ang Feed stock ay bumaba sa 8 kg (Minimum: 20 kg).',
      priority: 'Warning',
      severity: 'warning',
      link: '/inventory',
      eventKey: 'inv_low_feed_1',
    },
    { sendEmailFn: mockSend },
  );
  assert.equal(invRes.emailStatus, 'sent');

  // Scenario 4: Missing Animal Livestock Monitoring Alert
  const missingRes = await emailMod.recordAndSendAutomatedNotification(
    fakeSb,
    {
      userId: FARMER_A.id,
      type: 'Livestock Monitoring',
      title: 'May kulang pang hayop sa kulungan!',
      message: 'May 1 tupa ang hindi pa nakakabalik sa kulungan (19/20).',
      priority: 'Critical',
      severity: 'critical',
      link: '/livestock-monitoring',
      eventKey: 'camera-count-missing:sess-1',
    },
    { sendEmailFn: mockSend },
  );
  assert.equal(missingRes.emailStatus, 'sent');

  assert.equal(sentEmails.length, 3);
  assert.equal(sentEmails[0].to, FARMER_A.email);
  assert.ok(sentEmails[0].html.includes('GOAT-014'));
  assert.ok(sentEmails[0].html.includes('Kambing'));
  assert.ok(sentEmails[0].html.includes('High Fever &amp; Respiratory Distress'));
  assert.ok(sentEmails[0].html.includes('https://alpasfarm.tech/animals/animal-14'));
  assert.ok(!sentEmails[0].html.includes('<script>alert(1)</script>'), 'Dynamic email values must be HTML-escaped');
  assert.ok(sentEmails[1].html.includes('Goat Grower Pellets'));
  assert.ok(sentEmails[2].html.includes('https://alpasfarm.tech/livestock-monitoring'));
});

test('3. Camera Offline outage transition triggers critical alert and sends recovery notice upon reconnect', async () => {
  const prevUrl = process.env.ML_BACKEND_URL;
  const sentMessages = [];
  process.env.ML_BACKEND_URL = '';

  const fakeSb = createFakeSupabase({
    usersById: { [FARMER_A.id]: FARMER_A },
  });

  const emailMod = loadApiModuleGraph('api/_lib/emailNotifications.ts', {
    './supabaseServer': { getSupabaseServiceRole: () => fakeSb },
    './sender': {
      ...loadApiModuleGraph('api/_lib/sender.ts'),
      dispatchEmail: async (to, subject) => {
        sentMessages.push({ to, subject });
        return { success: true, provider: 'Resend', messageId: `sys_${sentMessages.length}` };
      },
    },
  });

  // 1st failure does not flap immediately; 2nd consecutive failure transitions service offline
  await emailMod.reportSystemServiceState({
    serviceKey: 'cctv_camera_test',
    userId: FARMER_A.id,
    healthy: false,
    errorDetail: 'Frame timeout',
    offlineTitle: 'Offline ang CCTV Camera',
    offlineMessage: 'Walang natanggap na live frame mula sa CCTV camera.',
    recoveryTitle: 'Bumalik Online ang CCTV Camera',
    recoveryMessage: 'Nakakatanggap na muli ng frame ang CCTV camera.',
  });
  await emailMod.reportSystemServiceState({
    serviceKey: 'cctv_camera_test',
    userId: FARMER_A.id,
    healthy: false,
    errorDetail: 'Frame timeout',
    offlineTitle: 'Offline ang CCTV Camera',
    offlineMessage: 'Walang natanggap na live frame mula sa CCTV camera.',
    recoveryTitle: 'Bumalik Online ang CCTV Camera',
    recoveryMessage: 'Nakakatanggap na muli ng frame ang CCTV camera.',
  });
  // 3rd failure while already offline should NOT spam duplicates
  await emailMod.reportSystemServiceState({
    serviceKey: 'cctv_camera_test',
    userId: FARMER_A.id,
    healthy: false,
    errorDetail: 'Frame timeout',
    offlineTitle: 'Offline ang CCTV Camera',
    offlineMessage: 'Walang natanggap na live frame mula sa CCTV camera.',
    recoveryTitle: 'Bumalik Online ang CCTV Camera',
    recoveryMessage: 'Nakakatanggap na muli ng frame ang CCTV camera.',
  });

  assert.equal(fakeSb.db.notifications.filter((n) => n.title.includes('Offline')).length, 1);

  // Recovery emits Reconnected alert
  await emailMod.reportSystemServiceState({
    serviceKey: 'cctv_camera_test',
    userId: FARMER_A.id,
    healthy: true,
    offlineTitle: 'Offline ang CCTV Camera',
    offlineMessage: 'Walang natanggap na live frame mula sa CCTV camera.',
    recoveryTitle: 'Bumalik Online ang CCTV Camera',
    recoveryMessage: 'Nakakatanggap na muli ng frame ang CCTV camera.',
  });
  assert.equal(fakeSb.db.notifications.filter((n) => n.title.includes('Bumalik Online')).length, 1);
  assert.equal(sentMessages.length, 2);

  if (prevUrl !== undefined) process.env.ML_BACKEND_URL = prevUrl;
});

test('5 & 6. Disabling a category skips emails safely and duplicate eventKeys never send duplicate emails', async () => {
  const sentEmails = [];
  const fakeSb = createFakeSupabase({
    usersById: { [FARMER_A.id]: FARMER_A },
    notification_preferences: [
      {
        user_id: FARMER_A.id,
        email_enabled: true,
        inventory_email: false,
        health_email: true,
        min_email_severity: 'all',
        email_frequency: 'immediate',
        critical_bypass: false,
      },
    ],
  });

  const emailMod = loadApiModuleGraph('api/_lib/emailNotifications.ts', {
    './supabaseServer': { getSupabaseServiceRole: () => fakeSb },
  });

  const mockSend = async (to, subject) => {
    sentEmails.push({ to, subject });
    return { success: true, provider: 'Resend', messageId: `msg_${sentEmails.length}` };
  };

  // Disabled Inventory category -> skipped cleanly
  const invRes = await emailMod.recordAndSendAutomatedNotification(
    fakeSb,
    {
      userId: FARMER_A.id,
      type: 'Inventory',
      title: 'Mababang Stock: Mineral Block',
      message: 'Natitira: 2 pcs',
      priority: 'Warning',
      severity: 'warning',
      eventKey: 'inv_disabled_cat_1',
    },
    { sendEmailFn: mockSend },
  );
  assert.equal(invRes.emailStatus, 'skipped');
  assert.equal(sentEmails.length, 0);
  assert.equal(fakeSb.db.notification_deliveries[0].status, 'skipped');

  // Duplicate idempotency test for enabled Health category
  const first = await emailMod.recordAndSendAutomatedNotification(
    fakeSb,
    {
      userId: FARMER_A.id,
      type: 'Health',
      title: 'Health Scan Result',
      message: 'Needs checkup',
      priority: 'Warning',
      severity: 'warning',
      eventKey: 'dup_key_123',
    },
    { sendEmailFn: mockSend },
  );
  const second = await emailMod.recordAndSendAutomatedNotification(
    fakeSb,
    {
      userId: FARMER_A.id,
      type: 'Health',
      title: 'Health Scan Result',
      message: 'Needs checkup',
      priority: 'Warning',
      severity: 'warning',
      eventKey: 'dup_key_123',
    },
    { sendEmailFn: mockSend },
  );
  assert.equal(first.emailStatus, 'sent');
  assert.equal(second.emailStatus, 'duplicate');
  assert.equal(sentEmails.length, 1);
});

test('7. Retries failed transient deliveries with exponential backoff and logs permanent failures cleanly', async () => {
  const fakeSb = createFakeSupabase({
    usersById: { [FARMER_A.id]: FARMER_A },
  });

  const emailMod = loadApiModuleGraph('api/_lib/emailNotifications.ts', {
    './supabaseServer': { getSupabaseServiceRole: () => fakeSb },
  });

  // Temporary 503 failure -> transitions to retrying
  const transientFailSend = async () => ({
    success: false,
    provider: 'Resend',
    statusCode: 503,
    retryable: true,
    error: 'Resend HTTP 503: Temporary upstream outage',
  });

  const initial = await emailMod.recordAndSendAutomatedNotification(
    fakeSb,
    {
      userId: FARMER_A.id,
      type: 'Health',
      title: 'Retryable Health Alert',
      message: 'Check temperature',
      priority: 'Warning',
      severity: 'warning',
      eventKey: 'retry_test_1',
    },
    { sendEmailFn: transientFailSend },
  );

  assert.equal(initial.emailStatus, 'retrying');
  assert.equal(fakeSb.db.notification_deliveries.length, 1);
  assert.equal(fakeSb.db.notification_deliveries[0].status, 'retrying');
  assert.equal(fakeSb.db.notification_deliveries[0].attempt_count, 1);
  assert.ok(fakeSb.db.notification_deliveries[0].next_retry_at);

  // Before next_retry_at: queue worker respects backoff delay and leaves status retrying
  const tooEarly = await emailMod.processEmailDeliveryQueue(fakeSb, {
    sendEmailFn: async () => ({ success: true, provider: 'Resend', messageId: 'should_not_fire' }),
    now: new Date(Date.now() + 10_000),
  });
  assert.equal(tooEarly.sent, 0);

  // After backoff expires: queue worker succeeds on retry!
  const recovered = await emailMod.processEmailDeliveryQueue(fakeSb, {
    sendEmailFn: async () => ({ success: true, provider: 'Resend', messageId: 'resend_retry_ok' }),
    now: new Date(Date.now() + 120_000),
  });
  assert.equal(recovered.sent, 1);
  assert.equal(fakeSb.db.notification_deliveries[0].status, 'sent');
  assert.equal(fakeSb.db.notification_deliveries[0].attempt_count, 2);
  assert.equal(fakeSb.db.notification_deliveries[0].provider_message_id, 'resend_retry_ok');
});

test('8. Isolates Email History per farmer and redacts secrets in security notifications', async () => {
  const fakeSb = createFakeSupabase({
    usersById: {
      [FARMER_A.id]: FARMER_A,
      [FARMER_B.id]: FARMER_B,
    },
    notification_deliveries: [
      {
        id: 'deliv-a1',
        user_id: FARMER_A.id,
        channel: 'email',
        recipient: FARMER_A.email,
        subject: 'ALPASFARM - Private Farm A Health Alert',
        category: 'Health',
        status: 'sent',
        created_at: '2026-11-27T01:00:00Z',
      },
      {
        id: 'deliv-b1',
        user_id: FARMER_B.id,
        channel: 'email',
        recipient: FARMER_B.email,
        subject: 'ALPASFARM - Private Farm B Inventory Alert',
        category: 'Inventory',
        status: 'failed',
        error_message: 'Temporary error',
        attempt_count: 1,
        created_at: '2026-11-27T01:05:00Z',
      },
    ],
  });

  // Load history handler authenticating cleanly as Farmer A
  const historyHandler = loadApiModuleGraph('api/notifications/history.ts', {
    '../_lib/cors': { applyApiCors: () => {} },
    '../_lib/supabaseAuth': {
      authenticateSupabaseRequest: async () => ({
        ok: true,
        user: FARMER_A,
        client: fakeSb,
      }),
    },
    '../_lib/supabaseServer': { getSupabaseServiceRole: () => fakeSb },
  }).default;

  // Farmer A GET history -> must ONLY see Farmer A's email record, never Farmer B's
  const listReq = { method: 'GET', query: {}, headers: { authorization: 'Bearer test' } };
  const listRes = createMockRes();
  await historyHandler(listReq, listRes);
  assert.equal(listRes.statusCode, 200);
  assert.equal(listRes.body.history.length, 1);
  assert.equal(listRes.body.history[0].id, 'deliv-a1');

  // Farmer A trying to retry Farmer B's delivery ID -> blocked (404 not found in Farmer A's scope)
  const crossRetryReq = {
    method: 'POST',
    query: { action: 'retry' },
    headers: { authorization: 'Bearer test' },
    body: { deliveryId: 'deliv-b1' },
  };
  const crossRetryRes = createMockRes();
  await historyHandler(crossRetryReq, crossRetryRes);
  assert.equal(crossRetryRes.statusCode, 404);

  // Verify secret redaction in email notification sanitizer and no secrets in frontend
  const emailMod = loadApiModuleGraph('api/_lib/emailNotifications.ts', {
    './supabaseServer': { getSupabaseServiceRole: () => fakeSb },
  });
  const sanitized = emailMod.sanitizeNotificationText(
    'Failed login Bearer eyJhbGciOi.secret password=MyPassword123 re_1234567890abcdef',
  );
  assert.ok(!sanitized.includes('MyPassword123'));
  assert.ok(!sanitized.includes('eyJhbGciOi'));
  assert.ok(!sanitized.includes('re_1234567890abcdef'));

  const senderTs = readRepoFile('api/_lib/sender.ts');
  assert.ok(senderTs.includes('notifications@alpasfarm.tech'));
  assert.ok(senderTs.includes('AlpasFarm Notifications'));
  assert.ok(!senderTs.includes('alpasfarm.ph'));

  const notifServiceTs = readRepoFile('src/lib/notificationService.ts');
  assert.ok(!notifServiceTs.includes('RESEND_API_KEY') && !notifServiceTs.includes('SENDGRID_API_KEY'));
});

test('9. Notification dispatch/test/history resolve Google and anon emails cleanly and SettingsPage exposes email controls', async () => {
  const emailMod = loadApiModuleGraph('api/_lib/emailNotifications.ts', {
    './supabaseServer': { getSupabaseServiceRole: () => null },
  });
  const anonOnlyFake = {
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
    auth: {
      admin: {
        getUserById: async () => {
          throw new Error('not allowed with anon key');
        },
      },
    },
  };
  const ctx = await emailMod.resolveUserEmailContext(anonOnlyFake, FARMER_A.id, 'google.farmer@gmail.com');
  assert.equal(ctx.accountEmail, 'google.farmer@gmail.com');
  assert.equal(ctx.email, 'google.farmer@gmail.com');

  const dispatchSrc = readRepoFile('api/_routes/notifications/dispatch.ts');
  assert.ok(
    dispatchSrc.includes('getSupabaseServiceRole()')
    && dispatchSrc.includes('resolveUserEmailContext(adminDb, userId, email)'),
    'dispatch.ts must use adminDb and pass fallback email',
  );

  const testSrc = readRepoFile('api/_routes/notifications/test.ts');
  assert.ok(
    testSrc.includes('getSupabaseServiceRole()')
    && testSrc.includes('resolveUserEmailContext(adminDb, auth.user.id, verifiedEmail)'),
    'test.ts must use adminDb and pass Google-verified fallback email',
  );

  const historySrc = readRepoFile('api/notifications/history.ts');
  assert.ok(
    historySrc.includes("if (action === 'process-user-queue')"),
    'history.ts must expose per-user queue flush for urgent daily alerts',
  );

  const alertsSrc = readRepoFile('src/pages/DailyAlertsPage.tsx');
  assert.ok(
    alertsSrc.includes('<NotificationPreferencesCard')
    && alertsSrc.includes('<EmailNotificationHistoryCard'),
    'DailyAlertsPage must mount notification preferences and email delivery history cards',
  );

  const settingsSrc = readRepoFile('src/pages/SettingsPage.tsx');
  assert.ok(
    !settingsSrc.includes('NotificationPreferencesCard')
    && !settingsSrc.includes('EmailNotificationHistoryCard')
    && settingsSrc.includes('updateAccountEmail')
    && settingsSrc.includes('Palitan ang Password'),
    'SettingsPage must contain only personal profile information, email update, and password update',
  );
});

test('10. Background Web Push notifications work across SW, /api/push, cron, server dispatchers, and UI', () => {
  const webPushMod = loadApiModuleGraph('api/_lib/webPush.ts', {
    './supabaseServer': { getSupabaseServiceRole: () => null },
  });

  const subA = webPushMod.validatePushSubscription({
    endpoint: 'https://fcm.googleapis.com/fcm/send/device-a',
    keys: { p256dh: 'key-a-p256dh', auth: 'key-a-auth' },
  });
  const subB = webPushMod.validatePushSubscription({
    endpoint: 'https://fcm.googleapis.com/fcm/send/device-b',
    keys: { p256dh: 'key-b-p256dh', auth: 'key-b-auth' },
  });
  assert.ok(subA && subB);
  assert.equal(webPushMod.validatePushSubscription({ endpoint: 'https://example.com', keys: {} }), null);

  const hashA = webPushMod.hashPushEndpoint(subA.endpoint);
  const hashB = webPushMod.hashPushEndpoint(subB.endpoint);
  const folded = webPushMod.foldActivePushSubscriptions([
    {
      module: 'WebPush',
      entity_id: hashA,
      action: 'push_subscribe',
      created_at: '2026-12-01T01:00:00Z',
      details: { endpointHash: hashA, subscription: subA },
    },
    {
      module: 'WebPush',
      entity_id: hashB,
      action: 'push_subscribe',
      created_at: '2026-12-01T02:00:00Z',
      details: { endpointHash: hashB, subscription: subB },
    },
    {
      module: 'WebPush',
      entity_id: hashA,
      action: 'push_gone',
      created_at: '2026-12-01T03:00:00Z',
      details: { endpointHash: hashA },
    },
  ]);
  assert.equal(folded.length, 1);
  assert.equal(folded[0].subscription.endpoint, subB.endpoint);

  const swSrc = readRepoFile('public/sw.js');
  assert.ok(
    swSrc.includes("addEventListener('push'")
    && swSrc.includes("addEventListener('notificationclick'")
    && swSrc.includes("addEventListener('pushsubscriptionchange'")
    && swSrc.includes('showNotification'),
    'public/sw.js must handle push, notificationclick, and pushsubscriptionchange events',
  );

  const routerSrc = readRepoFile('api/router.ts');
  const vercelJson = readRepoFile('vercel.json');
  assert.ok(routerSrc.includes("'/api/push'") && vercelJson.includes('/api/push'), '/api/push must be registered in router and vercel.json');
  assert.ok(vercelJson.includes('"/api/push?action=cron"'), 'vercel.json must configure cron background sweep');

  const emailNotifSrc = readRepoFile('api/_lib/emailNotifications.ts');
  const dispatchSrc = readRepoFile('api/_routes/notifications/dispatch.ts');
  const supportSrc = readRepoFile('api/_routes/support.ts');
  assert.ok(emailNotifSrc.includes('dispatchWebPushToUser'), 'emailNotifications.ts must dispatch background Web Push');
  assert.ok(dispatchSrc.includes('dispatchWebPushToUser'), 'notifications/dispatch.ts must dispatch background Web Push');
  assert.ok(supportSrc.includes('dispatchWebPushToUser'), 'support.ts must dispatch background Web Push for inquiries and replies');

  const pwaCtxSrc = readRepoFile('src/context/PwaContext.tsx');
  const alertNotifSrc = readRepoFile('src/lib/alertNotifications.ts');
  const prefsCardSrc = readRepoFile('src/components/domain/notifications/NotificationPreferencesCard.tsx');
  const alertsPageSrc = readRepoFile('src/pages/DailyAlertsPage.tsx');
  assert.ok(
    pwaCtxSrc.includes('ensureWebPushSubscribed')
    && pwaCtxSrc.includes('autoActivatePush')
    && pwaCtxSrc.includes('ensureWebPushSubscribed(true)')
    && pwaCtxSrc.includes('PUSH_SUBSCRIPTION_ROTATED'),
  );
  assert.ok(alertNotifSrc.includes('showNotification') && alertNotifSrc.includes('ensureWebPushSubscribed'));
  assert.ok(prefsCardSrc.includes('Awtomatikong aktibo') && prefsCardSrc.includes('sendServerTestPush'));
  assert.ok(!alertsPageSrc.includes('I-on ang Background Push'), 'DailyAlertsPage must not force a manual I-on button');
  assert.ok(
    alertsPageSrc.includes('dispatchNotification') && alertsPageSrc.includes('email: true'),
    'DailyAlertsPage Ipadala ang Paalala button must dispatch alerts via email',
  );
});
