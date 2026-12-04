import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSign, generateKeyPairSync } from 'node:crypto';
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
  const fn = new Function('require', 'module', 'exports', compiled);
  fn(
    (id) => {
      if (id in extraDeps) return extraDeps[id];
      return importSyncFallback(id);
    },
    mod,
    mod.exports,
  );
  return mod.exports;
}

const cryptoMod = await import('node:crypto');
const supabaseMod = await import('@supabase/supabase-js');
function importSyncFallback(id) {
  if (id === 'node:crypto' || id === 'crypto') return cryptoMod;
  if (id === '@supabase/supabase-js') return supabaseMod;
  throw new Error(`Unexpected synchronous require in test: ${id}`);
}

const googleOAuth = loadTsModule('api/_lib/googleOAuth.ts', {
  './emailNotifications': { recordSecurityAlertEvent: async () => {} },
});

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const publicJwk = { ...publicKey.export({ format: 'jwk' }), kid: 'test-google-kid-1', alg: 'RS256', use: 'sig' };

function signFakeGoogleIdToken(payload, opts = {}) {
  const header = { alg: opts.alg ?? 'RS256', kid: opts.kid ?? 'test-google-kid-1', typ: 'JWT' };
  const h = Buffer.from(JSON.stringify(header)).toString('base64url');
  const p = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signingInput = `${h}.${p}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const sig = signer.sign(opts.signingKey ?? privateKey).toString('base64url');
  return `${signingInput}.${sig}`;
}

function makeMockRes() {
  const headers = new Map();
  let body = '';
  const res = {
    statusCode: 200,
    status(c) { this.statusCode = c; return this; },
    setHeader(k, v) { headers.set(String(k).toLowerCase(), v); return this; },
    getHeader(k) { return headers.get(String(k).toLowerCase()); },
    json(obj) { body = JSON.stringify(obj); return this; },
    end(chunk) { if (chunk) body += String(chunk); return this; },
    _headers: headers,
    _json() { return JSON.parse(body || '{}'); },
  };
  return res;
}

test('1. Builds direct Google OAuth 2.0 URL using alpasfarm.tech callback without supabase.co', () => {
  const pkce = googleOAuth.createPkceChallenge();
  const urlStr = googleOAuth.buildGoogleAuthorizeUrl({
    clientId: '701928033120-2f81nf4h662n2aucl46nqieugciftpti.apps.googleusercontent.com',
    redirectUri: 'https://alpasfarm.tech/api/auth/google/callback',
    state: pkce.state,
    nonce: pkce.nonce,
    codeChallenge: pkce.codeChallenge,
  });

  const url = new URL(urlStr);
  assert.equal(url.origin, 'https://accounts.google.com');
  assert.equal(url.pathname, '/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('redirect_uri'), 'https://alpasfarm.tech/api/auth/google/callback');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('scope'), 'openid email profile');
  assert.ok(!urlStr.includes('supabase.co'), 'Google authorize URL must never expose supabase.co');
});

test('2. Verifies RS256 Google ID token cryptographically and rejects tampered, expired, mismatched, or unverified tokens', async () => {
  const clientId = 'test-client.apps.googleusercontent.com';
  const nowSec = Math.floor(Date.now() / 1000);
  const baseClaims = {
    iss: 'https://accounts.google.com',
    aud: clientId,
    sub: 'google-sub-12345',
    email: 'Farmer@AlpasFarm.ph',
    email_verified: true,
    name: 'Juan Dela Cruz',
    nonce: 'nonce-abc',
    iat: nowSec - 10,
    exp: nowSec + 3600,
  };

  const validJwt = signFakeGoogleIdToken(baseClaims);
  const verified = await googleOAuth.verifyGoogleIdToken(validJwt, {
    expectedClientId: clientId,
    expectedNonce: 'nonce-abc',
    nowSec,
    jwksOverride: [publicJwk],
  });
  assert.equal(verified.email, 'farmer@alpasfarm.ph');
  assert.equal(verified.sub, 'google-sub-12345');

  const { privateKey: attackerKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const forgedJwt = signFakeGoogleIdToken(baseClaims, { signingKey: attackerKey });
  await assert.rejects(
    () => googleOAuth.verifyGoogleIdToken(forgedJwt, { expectedClientId: clientId, expectedNonce: 'nonce-abc', nowSec, jwksOverride: [publicJwk] }),
    /signature/i,
  );

  await assert.rejects(
    () => googleOAuth.verifyGoogleIdToken(
      signFakeGoogleIdToken({ ...baseClaims, iss: 'https://evil.attacker' }),
      { expectedClientId: clientId, expectedNonce: 'nonce-abc', nowSec, jwksOverride: [publicJwk] },
    ),
    /issuer/i,
  );

  await assert.rejects(
    () => googleOAuth.verifyGoogleIdToken(
      signFakeGoogleIdToken({ ...baseClaims, aud: 'other-client.apps.googleusercontent.com' }),
      { expectedClientId: clientId, expectedNonce: 'nonce-abc', nowSec, jwksOverride: [publicJwk] },
    ),
    /audience/i,
  );

  await assert.rejects(
    () => googleOAuth.verifyGoogleIdToken(
      signFakeGoogleIdToken({ ...baseClaims, exp: nowSec - 300 }),
      { expectedClientId: clientId, expectedNonce: 'nonce-abc', nowSec, jwksOverride: [publicJwk] },
    ),
    /expire/i,
  );

  await assert.rejects(
    () => googleOAuth.verifyGoogleIdToken(
      validJwt,
      { expectedClientId: clientId, expectedNonce: 'wrong-nonce', nowSec, jwksOverride: [publicJwk] },
    ),
    /nonce/i,
  );

  await assert.rejects(
    () => googleOAuth.verifyGoogleIdToken(
      signFakeGoogleIdToken({ ...baseClaims, email_verified: false }),
      { expectedClientId: clientId, expectedNonce: 'nonce-abc', nowSec, jwksOverride: [publicJwk] },
    ),
    /kumpirmadong email/i,
  );
});

test('3. Seals and unseals encrypted HTTP-only cookies and enforces CSRF header & Origin checks', () => {
  const env = { NODE_ENV: 'test', JWT_SECRET: 'test-secret-key-at-least-32-characters-long' };
  const token = googleOAuth.sealJsonCookie({ state: 'abc', nonce: 'def', exp: 9999999999 }, env);
  assert.deepEqual(googleOAuth.unsealJsonCookie(token, env), { state: 'abc', nonce: 'def', exp: 9999999999 });
  assert.equal(googleOAuth.unsealJsonCookie(`${token.slice(0, -2)}xx`, env), null);

  const res = makeMockRes();
  googleOAuth.appendSetCookie(res, googleOAuth.serializeCookie('c1', 'v1', { secure: true }));
  googleOAuth.appendSetCookie(res, googleOAuth.serializeCookie('c2', 'v2', { secure: true }));
  const cookiesOut = res.getHeader('set-cookie');
  assert.equal(cookiesOut.length, 2);
  assert.ok(cookiesOut[0].includes('HttpOnly') && cookiesOut[0].includes('SameSite=Lax') && cookiesOut[0].includes('Secure'));

  assert.equal(
    googleOAuth.verifyCsrfHeaders({ headers: { 'x-requested-with': 'AlpasFarm', origin: 'https://alpasfarm.tech' } }),
    true,
  );
  assert.equal(
    googleOAuth.verifyCsrfHeaders({ headers: { origin: 'https://alpasfarm.tech' } }),
    false,
  );
  assert.equal(
    googleOAuth.verifyCsrfHeaders({ headers: { 'x-requested-with': 'AlpasFarm', origin: 'https://evil.example' } }),
    false,
  );
});

test('4. Supabase bridge preserves existing verified users/roles, blocks unauthorized linking, and prevents duplicate accounts', async () => {
  const users = [
    {
      id: '11111111-1111-4111-8111-111111111111',
      email: 'marlonaberte00@gmail.com',
      email_confirmed_at: '2026-10-01T00:00:00Z',
      user_metadata: { full_name: 'Marlon' },
      app_metadata: { provider: 'email', providers: ['email'] },
    },
    {
      id: '22222222-2222-4222-8222-222222222222',
      email: 'bound@alpasfarm.ph',
      email_confirmed_at: '2026-10-01T00:00:00Z',
      user_metadata: {},
      app_metadata: { provider: 'google', providers: ['google'], google_sub: 'real-sub-222' },
    },
    {
      id: '33333333-3333-4333-8333-333333333333',
      email: 'unconfirmed@alpasfarm.ph',
      email_confirmed_at: null,
      user_metadata: {},
      app_metadata: { provider: 'email', providers: ['email'] },
    },
  ];
  const profiles = [
    { id: '11111111-1111-4111-8111-111111111111', email: 'marlonaberte00@gmail.com', role: 'super_admin', full_name: 'Marlon', is_active: true },
    { id: '22222222-2222-4222-8222-222222222222', email: 'bound@alpasfarm.ph', role: 'system_admin', full_name: 'Admin User', is_active: true },
    { id: '33333333-3333-4333-8333-333333333333', email: 'unconfirmed@alpasfarm.ph', role: 'farm_manager', full_name: 'Pending', is_active: true },
  ];

  const mockFactory = (_url, key) => ({
    from(table) {
      let col = null;
      let val = null;
      return {
        select() { return this; },
        eq(c, v) { col = c; val = v; return this; },
        ilike(c, v) { col = c; val = String(v).toLowerCase(); return this; },
        limit() { return this; },
        async maybeSingle() {
          if (table !== 'profiles') return { data: null, error: null };
          const hit = profiles.find((p) => String(p[col] || '').toLowerCase() === String(val || '').toLowerCase());
          return { data: hit || null, error: null };
        },
        async upsert(row) {
          if (table === 'profiles' && !profiles.some((p) => p.id === row.id)) profiles.push(row);
          return { error: null };
        },
        update(patch) {
          return {
            async eq(c, v) {
              const hit = profiles.find((p) => p[c] === v);
              if (hit) Object.assign(hit, patch);
              return { error: null };
            },
          };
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
          if (u) {
            if (patch.app_metadata) u.app_metadata = patch.app_metadata;
            if (patch.user_metadata) u.user_metadata = patch.user_metadata;
          }
          return { data: { user: u }, error: null };
        },
        async createUser({ email, email_confirm, user_metadata, app_metadata }) {
          const id = '44444444-4444-4444-8444-444444444444';
          const created = { id, email, email_confirmed_at: email_confirm ? '2026-11-27T00:00:00Z' : null, user_metadata, app_metadata };
          users.push(created);
          return { data: { user: created }, error: null };
        },
        async generateLink({ email }) {
          const u = users.find((x) => x.email === email);
          return { data: { user: u, properties: { hashed_token: `hash:${u.id}` } }, error: null };
        },
      },
      async verifyOtp({ token_hash }) {
        const uid = String(token_hash).replace('hash:', '');
        const u = users.find((x) => x.id === uid);
        return {
          data: {
            session: {
              access_token: `jwt:${uid}`,
              refresh_token: `ref:${uid}`,
              expires_in: 3600,
              user: u,
            },
          },
          error: null,
        };
      },
    },
  });

  const cfg = { supabaseUrl: 'https://test.supabase.co', supabaseAnonKey: 'anon', supabaseServiceRoleKey: 'service' };
  const bridgedAdmin = await googleOAuth.bridgeVerifiedGoogleUserToSupabase(
    { sub: 'google-sub-marlon', email: 'marlonaberte00@gmail.com', emailVerified: true, name: 'Marlon', picture: null, nonce: 'n', aud: 'c', iss: 'https://accounts.google.com', exp: 9999999999, iat: 1000 },
    cfg,
    mockFactory,
  );
  assert.equal(bridgedAdmin.user.id, '11111111-1111-4111-8111-111111111111');
  assert.equal(bridgedAdmin.user.role, 'super_admin');
  assert.equal(users.length, 3, 'Existing verified account must never create a duplicate user');

  await assert.rejects(
    () => googleOAuth.bridgeVerifiedGoogleUserToSupabase(
      { sub: 'attacker-sub-999', email: 'bound@alpasfarm.ph', emailVerified: true, name: 'Attacker', picture: null, nonce: 'n', aud: 'c', iss: 'https://accounts.google.com', exp: 9999999999, iat: 1000 },
      cfg,
      mockFactory,
    ),
    /ibang Google account/i,
  );

  await assert.rejects(
    () => googleOAuth.bridgeVerifiedGoogleUserToSupabase(
      { sub: 'sub-333', email: 'unconfirmed@alpasfarm.ph', emailVerified: true, name: 'Pending', picture: null, nonce: 'n', aud: 'c', iss: 'https://accounts.google.com', exp: 9999999999, iat: 1000 },
      cfg,
      mockFactory,
    ),
    /kumpirmado/i,
  );

  const newUserSession = await googleOAuth.bridgeVerifiedGoogleUserToSupabase(
    { sub: 'sub-new-farmer', email: 'newfarmer@alpasfarm.ph', emailVerified: true, name: 'Pedro Santos', picture: null, nonce: 'n', aud: 'c', iss: 'https://accounts.google.com', exp: 9999999999, iat: 1000 },
    cfg,
    mockFactory,
  );
  assert.equal(newUserSession.user.id, '44444444-4444-4444-8444-444444444444');
  assert.equal(newUserSession.user.role, 'farm_manager');
});

test('5. Frontend Google auth uses direct OAuth bridge without Supabase Google OAuth provider or client secrets', () => {
  const authTsx = readRepoFile('src/lib/auth.tsx');
  assert.ok(!authTsx.includes('signInWithOAuth'), 'Frontend auth.tsx must not use Supabase Google OAuth provider');
  assert.ok(authTsx.includes('startDirectGoogleOAuth') && authTsx.includes('consumeGoogleBridgeSession') && authTsx.includes('logoutGoogleBridgeSession'));

  const googleClientTs = readRepoFile('src/lib/googleAuthClient.ts');
  assert.ok(
    !googleClientTs.includes('GOOGLE_CLIENT_SECRET')
      && !googleClientTs.includes('SUPABASE_SERVICE_ROLE_KEY')
      && !googleClientTs.includes('GOCSPX-'),
    'Frontend googleAuthClient.ts must never expose server OAuth client secrets or service keys',
  );
  assert.ok(googleClientTs.includes('/api/auth/google?action=start'));
  assert.ok(googleClientTs.includes('/api/auth/google?action=session'));

  const nginx = readRepoFile('deploy/hostinger/nginx.conf');
  assert.ok(nginx.includes('https://accounts.google.com') && nginx.includes('https://oauth2.googleapis.com'));

  const swJs = readRepoFile('public/sw.js');
  assert.ok(swJs.includes("url.pathname.startsWith('/api/auth/')") && swJs.includes('skipWaiting'), 'Service worker must bypass /api/auth/ redirects and flush stale caches cleanly');

  const authPage = readRepoFile('src/pages/AuthPage.tsx');
  assert.ok(authPage.includes('googleBridgeAttemptRef'), 'AuthPage must guard single-use Google bridge consumption against duplicate effect triggers');
});

test('6. Canonicalizes www.alpasfarm.tech OAuth start onto registered apex callback origin without losing PKCE cookie', async () => {
  const prevId = process.env.GOOGLE_CLIENT_ID;
  const prevSec = process.env.GOOGLE_CLIENT_SECRET;
  const prevRedir = process.env.GOOGLE_REDIRECT_URI;
  const prevAllowed = process.env.ALLOWED_FRONTEND_ORIGINS;
  process.env.GOOGLE_CLIENT_ID = '701928033120-2f81nf4h662n2aucl46nqieugciftpti.apps.googleusercontent.com';
  process.env.GOOGLE_CLIENT_SECRET = 'test-google-secret-value';
  process.env.GOOGLE_REDIRECT_URI = 'https://alpasfarm.tech/api/auth/google/callback';
  process.env.ALLOWED_FRONTEND_ORIGINS = 'https://alpasfarm.tech';

  try {
    const googleRoute = loadTsModule('api/auth/google.ts', {
      '../_lib/cors': { applyApiCors: () => {} },
      '../_lib/rateLimit': { checkRateLimit: () => ({ allowed: true, retryAfterSeconds: 0 }) },
      '../_lib/googleOAuth': googleOAuth,
    });

    const wwwRes = makeMockRes();
    await googleRoute.handleGoogleOAuthRequest(
      {
        method: 'GET',
        query: { action: 'start' },
        headers: { host: 'www.alpasfarm.tech', 'x-forwarded-proto': 'https' },
      },
      wwwRes,
    );
    assert.equal(wwwRes.statusCode, 302);
    assert.equal(wwwRes.getHeader('location'), 'https://alpasfarm.tech/api/auth/google?action=start');
    assert.equal(wwwRes.getHeader('set-cookie'), undefined);

    const apexRes = makeMockRes();
    await googleRoute.handleGoogleOAuthRequest(
      {
        method: 'GET',
        query: { action: 'start' },
        headers: { host: 'alpasfarm.tech', 'x-forwarded-proto': 'https' },
      },
      apexRes,
    );
    assert.equal(apexRes.statusCode, 302);
    const dest = new URL(String(apexRes.getHeader('location')));
    assert.equal(dest.origin, 'https://accounts.google.com');
    assert.equal(dest.searchParams.get('redirect_uri'), 'https://alpasfarm.tech/api/auth/google/callback');
    assert.ok(Array.isArray(apexRes.getHeader('set-cookie')) && apexRes.getHeader('set-cookie').length === 1);
  } finally {
    if (prevId === undefined) delete process.env.GOOGLE_CLIENT_ID; else process.env.GOOGLE_CLIENT_ID = prevId;
    if (prevSec === undefined) delete process.env.GOOGLE_CLIENT_SECRET; else process.env.GOOGLE_CLIENT_SECRET = prevSec;
    if (prevRedir === undefined) delete process.env.GOOGLE_REDIRECT_URI; else process.env.GOOGLE_REDIRECT_URI = prevRedir;
    if (prevAllowed === undefined) delete process.env.ALLOWED_FRONTEND_ORIGINS; else process.env.ALLOWED_FRONTEND_ORIGINS = prevAllowed;
  }
});

test('7. Trusts custom domain alpasfarm.online and www.alpasfarm.online by default for OAuth and HTTPS detection', () => {
  const allowed = googleOAuth.getAllowedFrontendOrigins({});
  assert.ok(allowed.has('https://alpasfarm.online'));
  assert.ok(allowed.has('https://www.alpasfarm.online'));
  assert.equal(googleOAuth.isHttpsRequest({ headers: { host: 'alpasfarm.online' } }), true);
  assert.equal(googleOAuth.isHttpsRequest({ headers: { host: 'www.alpasfarm.online' } }), true);
});

