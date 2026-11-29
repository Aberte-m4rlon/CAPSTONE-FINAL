export const DEFAULT_SUPABASE_URL = 'https://hhhagfydxhetspmudyrl.supabase.co';
export const DEFAULT_SUPABASE_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhoaGFnZnlkeGhldHNwbXVkeXJsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODU5MjQ2NzcsImV4cCI6MjEwMTUwMDY3N30.bD2aDdQ9g_ePgcCNSw008uuGR1_nl9n4IlNiPUZc_3E';
export const DEFAULT_PRODUCTION_APP_URL = 'https://alpasfarm.tech';
export const TARGET_CUSTOM_AUTH_DOMAIN = 'https://auth.alpasfarm.tech';

export interface SupabaseEnvLike {
  VITE_SUPABASE_URL?: string;
  VITE_SUPABASE_AUTH_URL?: string;
  VITE_SUPABASE_STORAGE_KEY?: string;
  VITE_APP_URL?: string;
}

export interface ResolvedSupabaseEndpoints {
  projectUrl: string;
  authBaseUrl: string;
  authEndpoint: string;
  oauthCallbackUrl: string;
  usesCustomAuthDomain: boolean;
  storageKey: string;
}

export interface OAuthCallbackState {
  error: string | null;
  errorDescription: string | null;
  hasAuthCallbackParams: boolean;
  type: string | null;
  oauthBridgeProvider: string | null;
}

/** Normalize an HTTP(S) URL down to its clean origin (no trailing slash or path). */
export function normalizeOriginUrl(raw?: string | null): string | null {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return null;
  try {
    const parsed = new URL(trimmed);
    return parsed.origin;
  } catch {
    return null;
  }
}

/** Compute Supabase's default localStorage key (`sb-<projectRef>-auth-token`) from the project URL. */
export function deriveSupabaseStorageKey(supabaseUrl: string): string {
  const origin = normalizeOriginUrl(supabaseUrl) ?? DEFAULT_SUPABASE_URL;
  const host = new URL(origin).hostname;
  const ref = host.split('.')[0] || 'supabase';
  return `sb-${ref}-auth-token`;
}

/**
 * Resolve project and Auth endpoints so a custom Auth domain (e.g. `https://auth.alpasfarm.tech`)
 * can handle authentication & OAuth redirects while preserving `VITE_SUPABASE_URL` for
 * database, storage, functions, realtime, and existing `localStorage` session persistence.
 */
export function resolveSupabaseEndpoints(env: SupabaseEnvLike = {}): ResolvedSupabaseEndpoints {
  const projectUrl = normalizeOriginUrl(env.VITE_SUPABASE_URL) ?? DEFAULT_SUPABASE_URL;
  const authBaseUrl = normalizeOriginUrl(env.VITE_SUPABASE_AUTH_URL) ?? projectUrl;
  const explicitKey = typeof env.VITE_SUPABASE_STORAGE_KEY === 'string'
    ? env.VITE_SUPABASE_STORAGE_KEY.trim()
    : '';
  const storageKey = explicitKey || deriveSupabaseStorageKey(projectUrl);

  return {
    projectUrl,
    authBaseUrl,
    authEndpoint: `${authBaseUrl}/auth/v1`,
    oauthCallbackUrl: `${authBaseUrl}/auth/v1/callback`,
    usesCustomAuthDomain: authBaseUrl !== projectUrl,
    storageKey,
  };
}

/** Resolve canonical application origin for OAuth and verification redirects. */
export function resolveAppOrigin(
  windowOrigin?: string | null,
  configuredOrigin?: string | null,
): string {
  return (
    normalizeOriginUrl(windowOrigin)
    ?? normalizeOriginUrl(configuredOrigin)
    ?? DEFAULT_PRODUCTION_APP_URL
  );
}

/** Build the application callback route returned to by OAuth / password recovery links. */
export function buildOAuthRedirectUrl(
  windowOrigin?: string | null,
  configuredOrigin?: string | null,
): string {
  return `${resolveAppOrigin(windowOrigin, configuredOrigin)}/login`;
}

/** Parse OAuth errors or callback parameters from both URL query string and hash fragment. */
export function parseOAuthCallbackState(search: string, hash: string): OAuthCallbackState {
  const queryParams = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  const hashParams = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);

  const rawError = queryParams.get('error') || hashParams.get('error');
  const rawDescription =
    queryParams.get('error_description') || hashParams.get('error_description');
  const type = queryParams.get('type') || hashParams.get('type');
  const oauthBridgeProvider = queryParams.get('oauth');
  const hasCode = queryParams.has('code') || hashParams.has('code');
  const hasAccessToken =
    queryParams.has('access_token') || hashParams.has('access_token');

  return {
    error: rawError ? rawError.trim() : null,
    errorDescription: rawDescription ? rawDescription.trim() : null,
    hasAuthCallbackParams: Boolean(hasCode || hasAccessToken || oauthBridgeProvider === 'google'),
    type: type ? type.trim() : null,
    oauthBridgeProvider: oauthBridgeProvider ? oauthBridgeProvider.trim() : null,
  };
}

/** Format actionable admin guidance when Direct Google OAuth is incomplete on the server. */
export function buildGoogleProviderSetupMessage(_authBaseUrl: string, appOrigin: string): string {
  const cleanApp = normalizeOriginUrl(appOrigin) ?? DEFAULT_PRODUCTION_APP_URL;
  return (
    `Hindi pa kumpleto ang Direct Google OAuth sa server. Sa Google Cloud Console, `
    + `gamitin ang Authorized Redirect URI na ${cleanApp}/api/auth/google/callback at Authorized Origin `
    + `na ${cleanApp}, at itakda ang GOOGLE_CLIENT_ID at GOOGLE_CLIENT_SECRET sa server.`
  );
}
