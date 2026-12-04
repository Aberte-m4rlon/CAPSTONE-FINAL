import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  createPublicKey,
  createVerify,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { recordSecurityAlertEvent } from './emailNotifications';

export const DEFAULT_GOOGLE_CLIENT_ID =
  '701928033120-2f81nf4h662n2aucl46nqieugciftpti.apps.googleusercontent.com';
const DEFAULT_APP_ORIGIN = 'https://alpasfarm.tech';
const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_JWKS_URL = 'https://www.googleapis.com/oauth2/v3/certs';
const GOOGLE_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const SUPER_ADMIN_EMAILS = new Set(['marlonaberte00@gmail.com']);

export const OAUTH_TX_COOKIE = 'alpas_oauth_tx';
export const OAUTH_BRIDGE_COOKIE = 'alpas_oauth_bridge';
export const OAUTH_SESSION_COOKIE = 'alpas_google_session';

const EPHEMERAL_COOKIE_SECRET = randomBytes(32);

export interface GoogleJwk {
  kid?: string;
  alg?: string;
  use?: string;
  kty?: string;
  n?: string;
  e?: string;
  [key: string]: unknown;
}

let cachedJwks: { keys: GoogleJwk[]; expiresAtMs: number } = { keys: [], expiresAtMs: 0 };

export interface VerifiedGoogleClaims {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
  nonce: string | null;
  aud: string;
  iss: string;
  exp: number;
  iat: number;
}

export interface BridgedSupabaseSession {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  user: {
    id: string;
    email: string;
    role: 'farm_manager' | 'system_admin' | 'super_admin';
    full_name: string | null;
  };
}

export interface GoogleOAuthConfig {
  clientId: string;
  clientSecret: string;
  appOrigin: string;
  redirectUri: string;
  supabaseUrl: string;
  supabaseAnonKey: string;
  supabaseServiceRoleKey: string;
}

function normalizeOrigin(raw?: string | null): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  try {
    return new URL(trimmed).origin;
  } catch {
    return null;
  }
}

export function getAllowedFrontendOrigins(env: NodeJS.ProcessEnv = process.env): Set<string> {
  const configured = env.ALLOWED_FRONTEND_ORIGINS;
  const vercelProd = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '';
  const vercelPreview = env.VERCEL_URL ? `https://${env.VERCEL_URL}` : '';
  const defaults = [
    'https://alpasfarm.online',
    'https://www.alpasfarm.online',
    'https://alpasfarm.tech',
    'https://www.alpasfarm.tech',
    env.APP_URL || '',
    env.VITE_APP_URL || '',
    vercelProd,
    vercelPreview,
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ];
  return new Set(
    (configured ? configured.split(',') : defaults)
      .map((entry) => normalizeOrigin(entry))
      .filter((entry): entry is string => Boolean(entry)),
  );
}

export function isHttpsRequest(req: VercelRequest): boolean {
  const xfProto = req.headers['x-forwarded-proto'];
  const proto = (Array.isArray(xfProto) ? xfProto[0] : xfProto || '').split(',')[0].trim().toLowerCase();
  if (proto === 'https') return true;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().split(':')[0].toLowerCase();
  if (
    host === 'alpasfarm.online'
    || host.endsWith('.alpasfarm.online')
    || host === 'alpasfarm.tech'
    || host.endsWith('.alpasfarm.tech')
    || host.endsWith('.vercel.app')
  ) return true;
  if (proto === 'http') return false;
  return false;
}

export function resolveRequestAppOrigin(req: VercelRequest, env: NodeJS.ProcessEnv = process.env): string {
  const allowed = getAllowedFrontendOrigins(env);
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const scheme = isHttpsRequest(req) ? 'https' : 'http';
  const reqOrigin = host ? normalizeOrigin(`${scheme}://${host}`) : null;
  if (reqOrigin && allowed.has(reqOrigin)) return reqOrigin;

  const vercelProd = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '';
  const vercelPreview = env.VERCEL_URL ? `https://${env.VERCEL_URL}` : '';
  const envOrigin = normalizeOrigin(env.APP_URL || env.VITE_APP_URL || vercelProd || vercelPreview);
  if (envOrigin) return envOrigin;
  return DEFAULT_APP_ORIGIN;
}

export function resolveGoogleOAuthConfig(
  req?: VercelRequest,
  env: NodeJS.ProcessEnv = process.env,
): GoogleOAuthConfig {
  const clientId = (env.GOOGLE_CLIENT_ID || env.VITE_GOOGLE_CLIENT_ID || DEFAULT_GOOGLE_CLIENT_ID).trim();
  const clientSecret = (env.GOOGLE_CLIENT_SECRET || '').trim();
  const vercelProd = env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${env.VERCEL_PROJECT_PRODUCTION_URL}` : '';
  const vercelPreview = env.VERCEL_URL ? `https://${env.VERCEL_URL}` : '';
  const appOrigin = req
    ? resolveRequestAppOrigin(req, env)
    : (normalizeOrigin(env.APP_URL || env.VITE_APP_URL || vercelProd || vercelPreview) || DEFAULT_APP_ORIGIN);
  const explicitRedirect = (env.GOOGLE_REDIRECT_URI || '').trim();
  const redirectUri = explicitRedirect || `${appOrigin}/api/auth/google/callback`;

  return {
    clientId,
    clientSecret,
    appOrigin,
    redirectUri,
    supabaseUrl: (env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, ''),
    supabaseAnonKey: (env.SUPABASE_ANON_KEY || env.VITE_SUPABASE_ANON_KEY || '').trim(),
    supabaseServiceRoleKey: (env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_KEY || '').trim(),
  };
}

function getEncryptionKey(env: NodeJS.ProcessEnv = process.env): Buffer {
  const secret = (
    env.GOOGLE_AUTH_COOKIE_SECRET
    || env.JWT_SECRET
    || env.SUPABASE_SERVICE_ROLE_KEY
    || ''
  ).trim();
  if (secret.length >= 16) {
    return createHash('sha256').update(`alpasfarm:google-oauth:${secret}`).digest();
  }
  if (env.NODE_ENV === 'production') {
    throw new Error('Server session encryption secret is not configured.');
  }
  return EPHEMERAL_COOKIE_SECRET;
}

export function sealJsonCookie(payload: unknown, env: NodeJS.ProcessEnv = process.env): string {
  const key = getEncryptionKey(env);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${encrypted.toString('base64url')}.${tag.toString('base64url')}`;
}

export function unsealJsonCookie<T>(token: string | undefined, env: NodeJS.ProcessEnv = process.env): T | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const [ivB64, dataB64, tagB64] = parts;
    const key = getEncryptionKey(env);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64url')),
      decipher.final(),
    ]);
    return JSON.parse(decrypted.toString('utf8')) as T;
  } catch {
    return null;
  }
}

export function parseRequestCookies(cookieHeader: string | string[] | undefined): Record<string, string> {
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : (cookieHeader || '');
  const out: Record<string, string> = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function serializeCookie(
  name: string,
  value: string,
  opts: { maxAge?: number; path?: string; secure?: boolean; httpOnly?: boolean; sameSite?: 'Lax' | 'Strict' | 'None' } = {},
): string {
  const segments = [`${name}=${encodeURIComponent(value)}`];
  segments.push(`Path=${opts.path || '/'}`);
  if (typeof opts.maxAge === 'number') segments.push(`Max-Age=${Math.max(0, Math.floor(opts.maxAge))}`);
  if (opts.httpOnly !== false) segments.push('HttpOnly');
  segments.push(`SameSite=${opts.sameSite || 'Lax'}`);
  if (opts.secure) segments.push('Secure');
  return segments.join('; ');
}

const APPENDED_COOKIES = new WeakMap<object, string[]>();

export function appendSetCookie(res: VercelResponse, cookieString: string): void {
  const tracked = APPENDED_COOKIES.get(res);
  if (tracked) {
    tracked.push(cookieString);
    res.setHeader('Set-Cookie', [...tracked] as any);
    return;
  }
  const existing = typeof (res as any).getHeader === 'function' ? (res as any).getHeader('Set-Cookie') : undefined;
  const list = Array.isArray(existing)
    ? existing.map(String)
    : existing
      ? [String(existing)]
      : [];
  list.push(cookieString);
  APPENDED_COOKIES.set(res, list);
  res.setHeader('Set-Cookie', [...list] as any);
}

export function createPkceChallenge(): {
  state: string;
  nonce: string;
  codeVerifier: string;
  codeChallenge: string;
} {
  const state = randomBytes(24).toString('base64url');
  const nonce = randomBytes(24).toString('base64url');
  const codeVerifier = randomBytes(48).toString('base64url');
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url');
  return { state, nonce, codeVerifier, codeChallenge };
}

export function buildGoogleAuthorizeUrl(params: {
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
  loginHint?: string;
}): string {
  const url = new URL(GOOGLE_AUTH_URL);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', params.state);
  url.searchParams.set('nonce', params.nonce);
  url.searchParams.set('code_challenge', params.codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('prompt', 'select_account');
  if (params.loginHint) url.searchParams.set('login_hint', params.loginHint);
  return url.toString();
}

export function verifyCsrfHeaders(req: VercelRequest, env: NodeJS.ProcessEnv = process.env): boolean {
  const xhr = String(req.headers['x-requested-with'] || '').trim();
  if (xhr !== 'AlpasFarm') return false;

  const allowed = getAllowedFrontendOrigins(env);
  const originHeader = typeof req.headers.origin === 'string' ? normalizeOrigin(req.headers.origin) : null;
  if (originHeader) return allowed.has(originHeader);

  const refererHeader = typeof req.headers.referer === 'string' ? normalizeOrigin(req.headers.referer) : null;
  if (refererHeader) return allowed.has(refererHeader);

  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!host) return false;
  const scheme = isHttpsRequest(req) ? 'https' : 'http';
  const hostOrigin = normalizeOrigin(`${scheme}://${host}`);
  return Boolean(hostOrigin && allowed.has(hostOrigin));
}

function constantTimeStringEqual(a: string, b: string): boolean {
  const aBuf = Buffer.from(a, 'utf8');
  const bBuf = Buffer.from(b, 'utf8');
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

async function fetchGoogleJwks(forceRefresh = false, fetchImpl: typeof fetch = fetch): Promise<GoogleJwk[]> {
  const now = Date.now();
  if (!forceRefresh && cachedJwks.keys.length > 0 && cachedJwks.expiresAtMs > now) {
    return cachedJwks.keys;
  }

  const response = await fetchImpl(GOOGLE_JWKS_URL, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`Hindi makuha ang Google verification keys (HTTP ${response.status}).`);
  }

  const cacheControl = response.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const ttlSec = maxAgeMatch ? Math.min(86_400, Math.max(60, Number(maxAgeMatch[1]))) : 3600;
  const body = (await response.json()) as { keys?: GoogleJwk[] };
  const keys = Array.isArray(body?.keys) ? body.keys : [];
  if (!keys.length) {
    throw new Error('Walang balidong public keys na nakuha mula sa Google.');
  }

  cachedJwks = { keys, expiresAtMs: now + ttlSec * 1000 };
  return keys;
}

/**
 * Cryptographically verify a Google OIDC ID token (RS256 signature, issuer, audience,
 * expiration, nonce, and verified email status) using Google's JWKS endpoint.
 */
export async function verifyGoogleIdToken(
  idToken: string,
  options: {
    expectedClientId: string;
    expectedNonce?: string | null;
    nowSec?: number;
    jwksOverride?: GoogleJwk[];
    fetchImpl?: typeof fetch;
  },
): Promise<VerifiedGoogleClaims> {
  if (!idToken || typeof idToken !== 'string') {
    throw new Error('Kulang ang Google ID token.');
  }
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Hindi wastong JWT format ang Google ID token.');
  }

  const [b64Header, b64Payload, b64Signature] = parts;
  let header: { alg?: string; kid?: string; typ?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(b64Header, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(b64Payload, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Hindi mabasa ang nilalaman ng Google ID token.');
  }

  if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || !header.kid) {
    throw new Error('Hindi sinusuportahang Google ID token algorithm o key ID.');
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  let keys = options.jwksOverride ?? await fetchGoogleJwks(false, fetchImpl);
  let matchedJwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
  if (!matchedJwk && !options.jwksOverride) {
    keys = await fetchGoogleJwks(true, fetchImpl);
    matchedJwk = keys.find((k) => k.kid === header.kid && k.kty === 'RSA');
  }
  if (!matchedJwk) {
    throw new Error('Hindi tumutugma ang signing key ng Google ID token.');
  }

  const publicKey = createPublicKey({ key: matchedJwk as any, format: 'jwk' });
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${b64Header}.${b64Payload}`);
  verifier.end();
  const signatureValid = verifier.verify(publicKey, Buffer.from(b64Signature, 'base64url'));
  if (!signatureValid) {
    throw new Error('Hindi balido ang signature ng Google ID token.');
  }

  const iss = typeof payload.iss === 'string' ? payload.iss : '';
  if (!GOOGLE_ISSUERS.has(iss)) {
    throw new Error('Hindi balido ang issuer ng Google ID token.');
  }

  const aud = typeof payload.aud === 'string'
    ? payload.aud
    : Array.isArray(payload.aud)
      ? (payload.aud.includes(options.expectedClientId) ? options.expectedClientId : '')
      : '';
  if (!aud || aud !== options.expectedClientId) {
    throw new Error('Hindi para sa AlpasFarm app ang Google ID token (audience mismatch).');
  }

  const azp = typeof payload.azp === 'string' ? payload.azp : null;
  if (Array.isArray(payload.aud) && azp && azp !== options.expectedClientId) {
    throw new Error('Hindi tugma ang authorized party ng Google ID token.');
  }

  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  const exp = typeof payload.exp === 'number' ? payload.exp : Number(payload.exp);
  const iat = typeof payload.iat === 'number' ? payload.iat : Number(payload.iat);
  if (!Number.isFinite(exp) || exp <= nowSec - 60) {
    throw new Error('Nag-expire na ang Google authentication token. Subukang mag-sign in muli.');
  }
  if (!Number.isFinite(iat) || iat > nowSec + 120) {
    throw new Error('Hindi wasto ang oras ng Google token issuance.');
  }

  const tokenNonce = typeof payload.nonce === 'string' ? payload.nonce : null;
  if (options.expectedNonce) {
    if (!tokenNonce || !constantTimeStringEqual(tokenNonce, options.expectedNonce)) {
      throw new Error('Hindi tugma ang security nonce. Pakisubukan muli ang Google Sign-In.');
    }
  }

  const emailVerified = payload.email_verified === true;
  const email = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
  const sub = typeof payload.sub === 'string' ? payload.sub.trim() : '';
  if (!emailVerified || !email || !sub) {
    throw new Error('Kinakailangan ang kumpirmadong email address mula sa Google account.');
  }

  return {
    sub,
    email,
    emailVerified,
    name: typeof payload.name === 'string' && payload.name.trim() ? payload.name.trim() : null,
    picture: typeof payload.picture === 'string' && payload.picture.trim() ? payload.picture.trim() : null,
    nonce: tokenNonce,
    aud,
    iss,
    exp,
    iat,
  };
}

export async function exchangeGoogleAuthorizationCode(params: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  codeVerifier: string;
  expectedNonce: string;
}): Promise<VerifiedGoogleClaims> {
  if (!params.clientSecret) {
    throw new Error('Kulang ang GOOGLE_CLIENT_SECRET sa server para sa direct Google OAuth.');
  }

  const form = new URLSearchParams({
    code: params.code,
    client_id: params.clientId,
    client_secret: params.clientSecret,
    redirect_uri: params.redirectUri,
    grant_type: 'authorization_code',
    code_verifier: params.codeVerifier,
  });

  const tokenRes = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
    signal: AbortSignal.timeout(12_000),
  });

  const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
    id_token?: string;
    error?: string;
    error_description?: string;
  };
  if (!tokenRes.ok || !tokenJson.id_token) {
    const reason = tokenJson.error_description || tokenJson.error || `HTTP ${tokenRes.status}`;
    throw new Error(`Hindi nakipagpalitan ng token sa Google (${reason}).`);
  }

  return verifyGoogleIdToken(tokenJson.id_token, {
    expectedClientId: params.clientId,
    expectedNonce: params.expectedNonce,
  });
}

async function findSupabaseUserByEmailOrGoogleSub(
  adminClient: any,
  email: string,
  googleSub: string,
): Promise<any | null> {
  const { data: profileMatch } = await adminClient
    .from('profiles')
    .select('id')
    .ilike('email', email)
    .limit(1)
    .maybeSingle();

  if (profileMatch?.id) {
    const { data: userRes } = await adminClient.auth.admin.getUserById(profileMatch.id);
    if (userRes?.user) return userRes.user;
  }

  for (let page = 1; page <= 20; page++) {
    const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage: 1000 });
    if (error || !data?.users?.length) break;
    const bySub = data.users.find((u: any) => u?.app_metadata?.google_sub === googleSub);
    if (bySub) return bySub;
    const byEmail = data.users.find((u: any) => String(u?.email || '').trim().toLowerCase() === email);
    if (byEmail) return byEmail;
    if (data.users.length < 1000) break;
  }

  return null;
}

/**
 * Safely link or create a Supabase auth user matching a verified Google identity,
 * preserve existing UUIDs/roles/data, block unverified hijacking or mismatched sub linking,
 * and mint a standard Supabase session so RLS and existing APIs continue working seamlessly.
 */
export async function bridgeVerifiedGoogleUserToSupabase(
  claims: VerifiedGoogleClaims,
  config: Pick<GoogleOAuthConfig, 'supabaseUrl' | 'supabaseAnonKey' | 'supabaseServiceRoleKey'>,
  clientFactory: typeof createClient = createClient,
): Promise<BridgedSupabaseSession> {
  if (!config.supabaseUrl || !config.supabaseAnonKey || !config.supabaseServiceRoleKey) {
    throw new Error('Hindi kumpleto ang server Supabase configuration para sa Google authentication.');
  }

  const adminClient = clientFactory(config.supabaseUrl, config.supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const anonClient = clientFactory(config.supabaseUrl, config.supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const cleanEmail = claims.email.trim().toLowerCase();
  const isSuperAdmin = SUPER_ADMIN_EMAILS.has(cleanEmail);

  let targetUser = await findSupabaseUserByEmailOrGoogleSub(adminClient, cleanEmail, claims.sub);
  let isNewGoogleAccount = false;

  if (targetUser) {
    const existingSub = typeof targetUser.app_metadata?.google_sub === 'string'
      ? targetUser.app_metadata.google_sub
      : null;
    if (existingSub && existingSub !== claims.sub) {
      throw new Error('Ang email na ito ay naka-link na sa ibang Google account.');
    }
    if (!targetUser.email_confirmed_at) {
      throw new Error('Hindi pa kumpirmado ang kasalukuyang email account para sa awtomatikong pag-link.');
    }

    const existingEmail = String(targetUser.email || '').trim().toLowerCase();
    if (existingEmail && existingEmail !== cleanEmail) {
      throw new Error('Hindi tugma ang naka-link na email sa iyong Google account.');
    }

    const existingProviders = Array.isArray(targetUser.app_metadata?.providers)
      ? targetUser.app_metadata.providers
      : [];
    const nextProviders = Array.from(new Set([...existingProviders, 'google']));
    const needsMetadataSync =
      existingSub !== claims.sub
      || !existingProviders.includes('google')
      || (!targetUser.user_metadata?.full_name && claims.name);

    if (needsMetadataSync) {
      await adminClient.auth.admin.updateUserById(targetUser.id, {
        app_metadata: {
          ...(targetUser.app_metadata || {}),
          google_sub: claims.sub,
          providers: nextProviders,
        },
        user_metadata: {
          ...(targetUser.user_metadata || {}),
          full_name: targetUser.user_metadata?.full_name || claims.name || undefined,
          avatar_url: targetUser.user_metadata?.avatar_url || claims.picture || undefined,
        },
      });
    }
  } else {
    const { data: created, error: createError } = await adminClient.auth.admin.createUser({
      email: cleanEmail,
      email_confirm: true,
      user_metadata: {
        full_name: claims.name || cleanEmail.split('@')[0],
        avatar_url: claims.picture || undefined,
      },
      app_metadata: {
        provider: 'google',
        providers: ['google'],
        google_sub: claims.sub,
      },
    });

    if (createError) {
      targetUser = await findSupabaseUserByEmailOrGoogleSub(adminClient, cleanEmail, claims.sub);
      if (!targetUser) {
        throw new Error(createError.message || 'Hindi nagawa ang bagong user account sa Supabase.');
      }
      if (targetUser.app_metadata?.google_sub && targetUser.app_metadata.google_sub !== claims.sub) {
        throw new Error('May katugmang account na naka-link sa ibang Google ID.');
      }
    } else {
      targetUser = created.user;
      isNewGoogleAccount = true;
    }
  }

  if (!targetUser?.id) {
    throw new Error('Hindi matukoy ang user ID pagkatapos ng Google verification.');
  }

  const { data: existingProfile, error: profileErr } = await adminClient
    .from('profiles')
    .select('id, role, full_name, is_active')
    .eq('id', targetUser.id)
    .maybeSingle();

  if (profileErr) {
    throw new Error('Hindi mabasa ang user profile mula sa database.');
  }

  if (existingProfile?.is_active === false) {
    throw new Error('Hindi aktibo ang iyong account. Makipag-ugnayan sa administrator.');
  }

  const resolvedRole: 'farm_manager' | 'system_admin' | 'super_admin' = isSuperAdmin
    ? 'super_admin'
    : (existingProfile?.role === 'system_admin' || existingProfile?.role === 'super_admin'
      ? existingProfile.role
      : 'farm_manager');

  const resolvedName = existingProfile?.full_name || claims.name || targetUser.user_metadata?.full_name || null;

  if (!existingProfile) {
    await adminClient.from('profiles').upsert(
      {
        id: targetUser.id,
        role: resolvedRole,
        full_name: resolvedName,
        email: cleanEmail,
        is_active: true,
      },
      { onConflict: 'id' },
    );

    await adminClient.from('settings').upsert(
      {
        user_id: targetUser.id,
        farm_name: resolvedName ? `${resolvedName}'s Farm` : 'My Farm',
        target_weight_kg: 40,
        gestation_days: 150,
        expiry_warning_days: 15,
        vaccine_due_days: 30,
        breeding_min_age_months: 8,
        breeding_min_weight_kg: 25,
      },
      { onConflict: 'user_id', ignoreDuplicates: true },
    );
  } else if (isSuperAdmin && existingProfile.role !== 'super_admin') {
    await adminClient.from('profiles').update({ role: 'super_admin' }).eq('id', targetUser.id);
  }

  const { data: linkData, error: linkError } = await adminClient.auth.admin.generateLink({
    type: 'magiclink',
    email: cleanEmail,
  });
  const tokenHash = linkData?.properties?.hashed_token;
  if (linkError || !tokenHash) {
    throw new Error('Hindi makagawa ng secure application session para sa Google account.');
  }

  const { data: otpData, error: otpError } = await anonClient.auth.verifyOtp({
    token_hash: tokenHash,
    type: 'email',
  });
  if (otpError || !otpData?.session?.access_token || !otpData.session.refresh_token) {
    throw new Error('Nabigo ang pagbuo ng Supabase application session.');
  }
  if (otpData.session.user?.id !== targetUser.id) {
    throw new Error('Hindi tugma ang nabuong session user ID.');
  }

  void recordSecurityAlertEvent({
    userId: targetUser.id,
    action: isNewGoogleAccount ? 'register' : 'login',
    details: isNewGoogleAccount
      ? 'Bagong account ang ginawa gamit ang Direct Google Sign-In.'
      : 'Nakapag-sign in gamit ang Direct Google Sign-In.',
  }).catch(() => {});

  return {
    access_token: otpData.session.access_token,
    refresh_token: otpData.session.refresh_token,
    expires_in: otpData.session.expires_in ?? 3600,
    user: {
      id: targetUser.id,
      email: cleanEmail,
      role: resolvedRole,
      full_name: resolvedName,
    },
  };
}

export function createGoogleSessionCookieValue(
  session: BridgedSupabaseSession,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const sig = createHmac('sha256', getEncryptionKey(env))
    .update(`${session.user.id}:${session.user.role}:${nowSec}`)
    .digest('base64url');
  return sealJsonCookie(
    {
      uid: session.user.id,
      email: session.user.email,
      role: session.user.role,
      sig,
      iat: nowSec,
      exp: nowSec + 7 * 24 * 60 * 60,
    },
    env,
  );
}
