import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function loadTsModule(relPath, extraDeps = {}) {
  const source = readRepoFile(relPath);
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  }).outputText;
  const mod = { exports: {} };
  new Function('require', 'module', 'exports', compiled)(
    (id) => {
      if (id in extraDeps) return extraDeps[id];
      throw new Error(`Unexpected require in test: ${id}`);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

const { updateAccountEmail } = loadTsModule('api/_lib/userEmail.ts', {
  './emailNotifications': { recordSecurityAlertEvent: async () => {} },
  './sender': {
    DEFAULT_APP_ORIGIN: 'https://alpasfarm.online',
    buildAuthEmailTemplate: (opts) => ({ html: opts.title, text: opts.intro }),
    dispatchEmail: async () => ({ success: true, provider: 'Resend' }),
  },
});

function createMockAdminClient(seed) {
  const users = seed.users.map((u) => ({
    ...u,
    app_metadata: u.app_metadata ? { ...u.app_metadata } : {},
    user_metadata: u.user_metadata ? { ...u.user_metadata } : {},
  }));
  const profiles = seed.profiles.map((p) => ({ ...p }));
  const notifPrefs = (seed.notifPrefs || []).map((n) => ({ ...n }));

  return {
    users,
    profiles,
    notifPrefs,
    from(table) {
      let col = null;
      let val = null;
      let op = 'select';
      let patchData = null;

      const dataset = () =>
        table === 'profiles' ? profiles : table === 'notification_preferences' ? notifPrefs : [];

      return {
        select() {
          return this;
        },
        eq(c, v) {
          col = c;
          val = v;
          if (op === 'update' && patchData) {
            const hit = dataset().find((r) => r[col] === val);
            if (hit) Object.assign(hit, patchData);
            return Promise.resolve({ error: null });
          }
          return this;
        },
        ilike(c, v) {
          col = c;
          val = String(v).toLowerCase();
          return Promise.resolve({
            data: dataset().filter((r) => String(r[col] || '').toLowerCase() === val),
            error: null,
          });
        },
        limit() {
          return Promise.resolve({
            data: dataset().filter((r) => String(r[col] || '').toLowerCase() === String(val || '').toLowerCase()),
            error: null,
          });
        },
        async maybeSingle() {
          const hit = dataset().find((r) => r[col] === val) || null;
          return { data: hit, error: null };
        },
        async upsert(row) {
          const list = dataset();
          const idx = list.findIndex((r) => r.id === row.id);
          if (idx >= 0) Object.assign(list[idx], row);
          else list.push({ ...row });
          return { error: null };
        },
        update(patch) {
          op = 'update';
          patchData = patch;
          return this;
        },
      };
    },
    auth: {
      admin: {
        async getUserById(id) {
          return { data: { user: users.find((u) => u.id === id) || null }, error: null };
        },
        async listUsers() {
          return { data: { users }, error: null };
        },
        async updateUserById(id, patch) {
          const u = users.find((x) => x.id === id);
          if (!u) return { data: { user: null }, error: { message: 'Not found' } };
          if (patch.email) u.email = patch.email;
          if (patch.email_confirm) u.email_confirmed_at = '2026-12-05T00:00:00Z';
          if (patch.app_metadata) u.app_metadata = { ...patch.app_metadata };
          return { data: { user: u }, error: null };
        },
      },
    },
  };
}

test('Farm Manager and Admin roles can update their Gmail while preserving role and clearing stale Google sub', async () => {
  const client = createMockAdminClient({
    users: [
      {
        id: 'farmer-1',
        email: 'old.farmer@gmail.com',
        app_metadata: { provider: 'google', providers: ['google'], google_sub: 'old-sub-farmer' },
        user_metadata: { full_name: 'Juan Farmer' },
      },
      {
        id: 'admin-1',
        email: 'marlonaberte00@gmail.com',
        app_metadata: { provider: 'email', providers: ['email'] },
        user_metadata: { full_name: 'Marlon Admin' },
      },
      {
        id: 'sysadmin-1',
        email: 'ops@alpasfarm.tech',
        app_metadata: { provider: 'email', providers: ['email'] },
        user_metadata: { full_name: 'Ops Admin' },
      },
    ],
    profiles: [
      { id: 'farmer-1', email: 'old.farmer@gmail.com', role: 'farm_manager', full_name: 'Juan Farmer', is_active: true },
      { id: 'admin-1', email: 'marlonaberte00@gmail.com', role: 'super_admin', full_name: 'Marlon Admin', is_active: true },
      { id: 'sysadmin-1', email: 'ops@alpasfarm.tech', role: 'system_admin', full_name: 'Ops Admin', is_active: true },
    ],
    notifPrefs: [
      { user_id: 'farmer-1', notification_email: 'old.farmer@gmail.com' },
      { user_id: 'admin-1', notification_email: 'custom.alerts@gmail.com' },
    ],
  });

  // 1. Farm manager updates Gmail (case/whitespace normalized, Google sub cleared, notification email synced)
  const farmerRes = await updateAccountEmail({
    adminClient: client,
    targetUserId: 'farmer-1',
    newEmail: '  New.Farmer@Gmail.com ',
    sendNotificationEmail: false,
  });
  assert.equal(farmerRes.ok, true);
  assert.equal(farmerRes.email, 'new.farmer@gmail.com');
  assert.equal(farmerRes.role, 'farm_manager');
  assert.equal(client.users[0].email, 'new.farmer@gmail.com');
  assert.equal(client.users[0].app_metadata.google_sub, undefined);
  assert.equal(client.profiles[0].email, 'new.farmer@gmail.com');
  assert.equal(client.profiles[0].role, 'farm_manager');
  assert.equal(client.notifPrefs[0].notification_email, 'new.farmer@gmail.com');

  // 2. Super admin updates Gmail (preserves super_admin role & keeps distinct custom alert email)
  const superAdminRes = await updateAccountEmail({
    adminClient: client,
    targetUserId: 'admin-1',
    newEmail: 'marlon.updated@gmail.com',
    sendNotificationEmail: false,
  });
  assert.equal(superAdminRes.ok, true);
  assert.equal(superAdminRes.role, 'super_admin');
  assert.equal(client.profiles[1].email, 'marlon.updated@gmail.com');
  assert.equal(client.profiles[1].role, 'super_admin');
  assert.equal(client.notifPrefs[1].notification_email, 'custom.alerts@gmail.com');

  // 3. System admin updates Gmail (preserves system_admin role)
  const sysAdminRes = await updateAccountEmail({
    adminClient: client,
    targetUserId: 'sysadmin-1',
    newEmail: 'ops.new@gmail.com',
    sendNotificationEmail: false,
  });
  assert.equal(sysAdminRes.ok, true);
  assert.equal(sysAdminRes.role, 'system_admin');
  assert.equal(client.profiles[2].role, 'system_admin');
});

test('Email update rejects invalid formats, duplicate emails, unchanged emails, and privilege escalation', async () => {
  const client = createMockAdminClient({
    users: [
      { id: 'farmer-1', email: 'farmer1@gmail.com' },
      { id: 'farmer-2', email: 'farmer2@gmail.com' },
    ],
    profiles: [
      { id: 'farmer-1', email: 'farmer1@gmail.com', role: 'farm_manager', is_active: true },
      { id: 'farmer-2', email: 'farmer2@gmail.com', role: 'farm_manager', is_active: true },
    ],
  });

  const invalid = await updateAccountEmail({
    adminClient: client,
    targetUserId: 'farmer-1',
    newEmail: 'not-an-email',
    sendNotificationEmail: false,
  });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.status, 400);

  const same = await updateAccountEmail({
    adminClient: client,
    targetUserId: 'farmer-1',
    newEmail: 'FARMER1@gmail.com',
    sendNotificationEmail: false,
  });
  assert.equal(same.ok, false);
  assert.equal(same.status, 400);

  const dup = await updateAccountEmail({
    adminClient: client,
    targetUserId: 'farmer-1',
    newEmail: 'farmer2@gmail.com',
    sendNotificationEmail: false,
  });
  assert.equal(dup.ok, false);
  assert.equal(dup.status, 409);

  const escalate = await updateAccountEmail({
    adminClient: client,
    targetUserId: 'farmer-1',
    newEmail: 'reserved-admin@alpasfarm.tech',
    env: { ADMIN_EMAILS: 'reserved-admin@alpasfarm.tech' },
    sendNotificationEmail: false,
  });
  assert.equal(escalate.ok, false);
  assert.equal(escalate.status, 403);
});

test('Both Farm Manager and Admin workspaces wire /api/user/email, Hostinger routing, and UI editors', () => {
  const route = readRepoFile('api/user/email.ts');
  assert.ok(
    route.includes('authenticateSupabaseRequest(req.headers.authorization)')
    && route.includes('checkRateLimit(')
    && route.includes('updateAccountEmail({'),
    'api/user/email.ts must authenticate the bearer token, rate-limit, and delegate to updateAccountEmail',
  );

  const adminApiRoute = readRepoFile('api/admin/users.ts');
  assert.ok(
    adminApiRoute.includes("if (body.action === 'email')")
    && adminApiRoute.includes('updateAccountEmail({'),
    'api/admin/users.ts must support action: email for admins',
  );

  const server = readRepoFile('deploy/hostinger/api-server.mjs');
  assert.ok(
    server.includes("['/api/user/email', 'user/email.mjs']"),
    'Hostinger API server must map /api/user/email',
  );

  const clientHelper = readRepoFile('src/lib/userEmail.ts');
  assert.ok(
    clientHelper.includes("fetch('/api/user/email'")
    && clientHelper.includes('supabase.auth.refreshSession()'),
    'Client userEmail helper must call /api/user/email and refresh the session immediately',
  );

  const settingsPage = readRepoFile('src/pages/SettingsPage.tsx');
  assert.ok(
    settingsPage.includes('updateAccountEmail')
    && settingsPage.includes('Palitan ang Email')
    && settingsPage.includes('I-update ang Gmail'),
    'Farm Manager SettingsPage must expose interactive Email/Gmail editing',
  );

  const adminPage = readRepoFile('src/pages/AdminPage.tsx');
  assert.ok(
    adminPage.includes('updateAccountEmail')
    && adminPage.includes('handleSaveAdminEmail')
    && adminPage.includes('handleSaveUserEmail')
    && adminPage.includes("action: 'email'"),
    'AdminPage must allow updating Email/Gmail in both Admin Profile settings and User Management',
  );
});
