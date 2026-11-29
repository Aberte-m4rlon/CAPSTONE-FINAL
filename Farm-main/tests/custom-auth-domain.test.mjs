import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { AuthClient, createClient } from '@supabase/supabase-js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readRepoFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

const configSource = readRepoFile('src/lib/supabaseConfig.ts');
const compiledConfig = ts.transpileModule(configSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const configModule = { exports: {} };
new Function('module', 'exports', compiledConfig)(configModule, configModule.exports);

const {
  DEFAULT_SUPABASE_URL,
  DEFAULT_SUPABASE_ANON_KEY,
  DEFAULT_PRODUCTION_APP_URL,
  TARGET_CUSTOM_AUTH_DOMAIN,
  deriveSupabaseStorageKey,
  resolveSupabaseEndpoints,
  buildOAuthRedirectUrl,
  parseOAuthCallbackState,
  buildGoogleProviderSetupMessage,
} = configModule.exports;

test('1. Preserves default Supabase endpoints when VITE_SUPABASE_AUTH_URL is unset or invalid', () => {
  const def = resolveSupabaseEndpoints({});
  assert.equal(def.projectUrl, DEFAULT_SUPABASE_URL);
  assert.equal(def.authBaseUrl, DEFAULT_SUPABASE_URL);
  assert.equal(def.usesCustomAuthDomain, false);
  assert.equal(def.oauthCallbackUrl, `${DEFAULT_SUPABASE_URL}/auth/v1/callback`);
  assert.equal(def.storageKey, 'sb-hhhagfydxhetspmudyrl-auth-token');

  const invalid = resolveSupabaseEndpoints({
    VITE_SUPABASE_URL: 'https://hhhagfydxhetspmudyrl.supabase.co/',
    VITE_SUPABASE_AUTH_URL: 'not-a-valid-url',
  });
  assert.equal(invalid.usesCustomAuthDomain, false);
  assert.equal(invalid.authBaseUrl, DEFAULT_SUPABASE_URL);
});

test('2. Routes Auth through auth.alpasfarm.tech while preserving project DB URL and session storageKey', () => {
  const split = resolveSupabaseEndpoints({
    VITE_SUPABASE_URL: DEFAULT_SUPABASE_URL,
    VITE_SUPABASE_AUTH_URL: `${TARGET_CUSTOM_AUTH_DOMAIN}/`,
  });
  assert.equal(split.projectUrl, DEFAULT_SUPABASE_URL);
  assert.equal(split.authBaseUrl, 'https://auth.alpasfarm.tech');
  assert.equal(split.authEndpoint, 'https://auth.alpasfarm.tech/auth/v1');
  assert.equal(split.oauthCallbackUrl, 'https://auth.alpasfarm.tech/auth/v1/callback');
  assert.equal(split.usesCustomAuthDomain, true);
  assert.equal(split.storageKey, deriveSupabaseStorageKey(DEFAULT_SUPABASE_URL));
  assert.equal(split.storageKey, 'sb-hhhagfydxhetspmudyrl-auth-token');
});

test('3. Supports full Supabase custom domain when VITE_SUPABASE_URL itself uses auth.alpasfarm.tech', () => {
  const unified = resolveSupabaseEndpoints({
    VITE_SUPABASE_URL: TARGET_CUSTOM_AUTH_DOMAIN,
  });
  assert.equal(unified.projectUrl, 'https://auth.alpasfarm.tech');
  assert.equal(unified.authBaseUrl, 'https://auth.alpasfarm.tech');
  assert.equal(unified.usesCustomAuthDomain, false);
  assert.equal(unified.oauthCallbackUrl, 'https://auth.alpasfarm.tech/auth/v1/callback');
});

test('4. Resolves canonical AlpasFarm OAuth callback redirects and parses OAuth query/hash state cleanly', () => {
  assert.equal(buildOAuthRedirectUrl(null, null), `${DEFAULT_PRODUCTION_APP_URL}/login`);
  assert.equal(buildOAuthRedirectUrl('https://alpasfarm.tech/', null), 'https://alpasfarm.tech/login');
  assert.equal(buildOAuthRedirectUrl('http://localhost:5173', null), 'http://localhost:5173/login');

  const msg = buildGoogleProviderSetupMessage(TARGET_CUSTOM_AUTH_DOMAIN, DEFAULT_PRODUCTION_APP_URL);
  assert.ok(msg.includes('https://alpasfarm.tech/api/auth/google/callback'));
  assert.ok(msg.includes('GOOGLE_CLIENT_SECRET'));
  assert.ok(msg.includes('https://alpasfarm.tech'));
  assert.ok(!msg.includes('alpasfarm.site'));

  const errState = parseOAuthCallbackState('?error=access_denied&error_description=User+denied+access', '');
  assert.equal(errState.error, 'access_denied');
  assert.equal(errState.errorDescription, 'User denied access');
  assert.equal(errState.hasAuthCallbackParams, false);

  const okHashState = parseOAuthCallbackState('', '#access_token=abc&refresh_token=xyz&type=recovery');
  assert.equal(okHashState.error, null);
  assert.equal(okHashState.hasAuthCallbackParams, true);
  assert.equal(okHashState.type, 'recovery');

  const pkceState = parseOAuthCallbackState('?code=oauth-pkce-code', '');
  assert.equal(pkceState.hasAuthCallbackParams, true);
});

test('5. AuthClient + data client split generates branded Google OAuth authorize URL and keeps DB client isolated', async () => {
  const split = resolveSupabaseEndpoints({
    VITE_SUPABASE_URL: DEFAULT_SUPABASE_URL,
    VITE_SUPABASE_AUTH_URL: TARGET_CUSTOM_AUTH_DOMAIN,
  });

  const authClient = new AuthClient({
    url: split.authEndpoint,
    headers: {
      Authorization: `Bearer ${DEFAULT_SUPABASE_ANON_KEY}`,
      apikey: DEFAULT_SUPABASE_ANON_KEY,
    },
    storageKey: split.storageKey,
    autoRefreshToken: false,
    persistSession: false,
    detectSessionInUrl: false,
  });

  const dataClient = createClient(split.projectUrl, DEFAULT_SUPABASE_ANON_KEY, {
    accessToken: async () => null,
  });

  const { data, error } = await authClient.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: buildOAuthRedirectUrl('https://alpasfarm.tech'),
      skipBrowserRedirect: true,
    },
  });

  assert.equal(error, null);
  assert.ok(data?.url, 'signInWithOAuth must generate an authorize URL');
  const oauthUrl = new URL(data.url);
  assert.equal(oauthUrl.origin, 'https://auth.alpasfarm.tech');
  assert.equal(oauthUrl.pathname, '/auth/v1/authorize');
  assert.equal(oauthUrl.searchParams.get('provider'), 'google');
  assert.equal(oauthUrl.searchParams.get('redirect_to'), 'https://alpasfarm.tech/login');
  assert.equal(dataClient.supabaseUrl, DEFAULT_SUPABASE_URL);
});

test('6. Security, CSP headers, and redirect loop safeguards are configured cleanly across frontend and Nginx', () => {
  const nginx = readRepoFile('deploy/hostinger/nginx.conf');
  assert.ok(nginx.includes('https://auth.alpasfarm.tech') && nginx.includes('wss://auth.alpasfarm.tech'), 'Nginx CSP must permit custom auth domain auth.alpasfarm.tech');
  assert.ok(nginx.includes('https://*.supabase.co'), 'Nginx CSP must preserve default supabase.co endpoints');

  const supabaseTs = readRepoFile('src/lib/supabase.ts');
  assert.ok(!supabaseTs.includes('SUPABASE_SERVICE_ROLE_KEY'), 'Frontend supabase.ts must never reference service role key');
  assert.ok(!supabaseTs.includes('CLIENT_SECRET'), 'Frontend supabase.ts must never contain OAuth client secret');
  assert.ok(supabaseTs.includes('persistSession: true') && supabaseTs.includes('autoRefreshToken: true') && supabaseTs.includes('detectSessionInUrl: true'));

  const appTsx = readRepoFile('src/App.tsx');
  assert.ok(appTsx.includes('<Route path="/login" element={<Navigate to={authenticatedHome} replace />} />'), 'App.tsx must cleanly redirect authenticated /login visits to role home');
  assert.ok(appTsx.includes('loading || (user && !role)'), 'RequireRole must wait cleanly until profile role finishes resolving');

  const authTsx = readRepoFile('src/lib/auth.tsx');
  assert.ok(!authTsx.includes('alpasfarm.site'), 'auth.tsx must not reference legacy alpasfarm.site domain');
});
