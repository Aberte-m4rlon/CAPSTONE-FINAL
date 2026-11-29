import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../_lib/cors';
import { checkRateLimit } from '../_lib/rateLimit';
import {
  OAUTH_BRIDGE_COOKIE,
  OAUTH_SESSION_COOKIE,
  OAUTH_TX_COOKIE,
  appendSetCookie,
  bridgeVerifiedGoogleUserToSupabase,
  buildGoogleAuthorizeUrl,
  createGoogleSessionCookieValue,
  createPkceChallenge,
  exchangeGoogleAuthorizationCode,
  isHttpsRequest,
  parseRequestCookies,
  resolveGoogleOAuthConfig,
  sealJsonCookie,
  serializeCookie,
  unsealJsonCookie,
  verifyCsrfHeaders,
  verifyGoogleIdToken,
  type BridgedSupabaseSession,
} from '../_lib/googleOAuth';

interface OAuthTxCookiePayload {
  state?: string;
  nonce: string;
  codeVerifier?: string;
  exp: number;
}

interface OAuthBridgeCookiePayload {
  session: BridgedSupabaseSession;
  exp: number;
}

function getClientIp(req: VercelRequest): string {
  const fwd = req.headers['x-forwarded-for'];
  const first = Array.isArray(fwd) ? fwd[0] : (typeof fwd === 'string' ? fwd.split(',')[0] : '');
  return (first || req.socket?.remoteAddress || 'unknown').trim();
}

function resolveCanonicalRedirectOrigin(redirectUri: string, fallbackOrigin: string): string {
  try {
    const parsed = new URL(redirectUri);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin;
    }
  } catch {
    // Fall back to request/configured origin
  }
  return fallbackOrigin;
}

function redirectWithLoginError(res: VercelResponse, appOrigin: string, message: string) {
  const target = new URL(`${appOrigin}/login`);
  target.searchParams.set('error', 'google_oauth_failed');
  target.searchParams.set('error_description', message);
  res.statusCode = 302;
  res.setHeader('Location', target.toString());
  res.end();
}

export async function handleGoogleOAuthRequest(
  req: VercelRequest,
  res: VercelResponse,
  forcedAction?: string,
) {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const action = String(
    forcedAction
    || (req.query?.action as string)
    || (req.body as Record<string, unknown> | undefined)?.action
    || '',
  ).toLowerCase();

  const config = resolveGoogleOAuthConfig(req);
  const canonicalAppOrigin = resolveCanonicalRedirectOrigin(config.redirectUri, config.appOrigin);
  const secure = isHttpsRequest(req);
  const clientIp = getClientIp(req);

  try {
    if (action === 'config' && req.method === 'GET') {
      const hasBridgeEnv = Boolean(config.supabaseUrl && config.supabaseAnonKey && config.supabaseServiceRoleKey);
      return res.status(200).json({
        configured: Boolean(config.clientId && hasBridgeEnv),
        codeFlowReady: Boolean(config.clientId && config.clientSecret && hasBridgeEnv),
        gisReady: Boolean(config.clientId && hasBridgeEnv),
        clientId: config.clientId || null,
        redirectUri: config.redirectUri,
      });
    }

    if (action === 'nonce' && req.method === 'GET') {
      const rl = checkRateLimit(`google:nonce:${clientIp}`, 30, 60_000);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        return res.status(429).json({ error: 'Masyadong maraming authentication requests.' });
      }
      const { nonce } = createPkceChallenge();
      const txToken = sealJsonCookie({
        nonce,
        exp: Math.floor(Date.now() / 1000) + 600,
      } satisfies OAuthTxCookiePayload);
      appendSetCookie(
        res,
        serializeCookie(OAUTH_TX_COOKIE, txToken, { maxAge: 600, path: '/', secure, httpOnly: true, sameSite: 'Lax' }),
      );
      return res.status(200).json({ nonce });
    }

    if (action === 'start' && req.method === 'GET') {
      const rl = checkRateLimit(`google:start:${clientIp}`, 30, 60_000);
      if (!rl.allowed) {
        return redirectWithLoginError(res, canonicalAppOrigin, 'Masyadong maraming pagsubok mag-sign in gamit ang Google.');
      }
      if (!config.clientId || !config.clientSecret) {
        return redirectWithLoginError(
          res,
          canonicalAppOrigin,
          'Hindi pa kumpleto ang Google OAuth configuration sa server (kailangan ang GOOGLE_CLIENT_ID at GOOGLE_CLIENT_SECRET).',
        );
      }

      // Ensure PKCE/state cookies are always issued on the same host as the registered Google callback URL.
      const requestHost = String(req.headers['x-forwarded-host'] || req.headers.host || '')
        .split(',')[0]
        .trim()
        .split(':')[0]
        .toLowerCase();
      let canonicalHost = '';
      try {
        canonicalHost = new URL(canonicalAppOrigin).hostname.toLowerCase();
      } catch {
        canonicalHost = '';
      }
      if (
        canonicalAppOrigin.startsWith('https://')
        && canonicalHost
        && requestHost
        && requestHost !== canonicalHost
        && (requestHost === `www.${canonicalHost}` || canonicalAppOrigin !== config.appOrigin)
      ) {
        res.statusCode = 302;
        res.setHeader('Location', `${canonicalAppOrigin}/api/auth/google?action=start`);
        res.end();
        return;
      }

      const { state, nonce, codeVerifier, codeChallenge } = createPkceChallenge();
      const txToken = sealJsonCookie({
        state,
        nonce,
        codeVerifier,
        exp: Math.floor(Date.now() / 1000) + 600,
      } satisfies OAuthTxCookiePayload);

      appendSetCookie(
        res,
        serializeCookie(OAUTH_TX_COOKIE, txToken, { maxAge: 600, path: '/', secure, httpOnly: true, sameSite: 'Lax' }),
      );

      const authUrl = buildGoogleAuthorizeUrl({
        clientId: config.clientId,
        redirectUri: config.redirectUri,
        state,
        nonce,
        codeChallenge,
      });

      res.statusCode = 302;
      res.setHeader('Location', authUrl);
      res.end();
      return;
    }

    if (action === 'callback' && req.method === 'GET') {
      const rl = checkRateLimit(`google:callback:${clientIp}`, 30, 60_000);
      if (!rl.allowed) {
        return redirectWithLoginError(res, canonicalAppOrigin, 'Masyadong maraming Google callback requests.');
      }

      appendSetCookie(
        res,
        serializeCookie(OAUTH_TX_COOKIE, '', { maxAge: 0, path: '/', secure, httpOnly: true, sameSite: 'Lax' }),
      );

      const oauthErr = typeof req.query?.error === 'string' ? req.query.error : '';
      const oauthDesc = typeof req.query?.error_description === 'string' ? req.query.error_description : '';
      if (oauthErr) {
        const msg = oauthErr === 'access_denied'
          ? 'Kinansela o hindi pinahintulutan ang Google Sign-In.'
          : (oauthDesc || oauthErr);
        return redirectWithLoginError(res, canonicalAppOrigin, msg);
      }

      const code = typeof req.query?.code === 'string' ? req.query.code.trim() : '';
      const returnedState = typeof req.query?.state === 'string' ? req.query.state.trim() : '';
      if (!code || !returnedState) {
        return redirectWithLoginError(res, canonicalAppOrigin, 'Kulang ang Google authorization response.');
      }

      const cookies = parseRequestCookies(req.headers.cookie);
      const tx = unsealJsonCookie<OAuthTxCookiePayload>(cookies[OAUTH_TX_COOKIE]);
      const nowSec = Math.floor(Date.now() / 1000);
      if (!tx || !tx.state || !tx.codeVerifier || !tx.nonce || tx.exp < nowSec || tx.state !== returnedState) {
        return redirectWithLoginError(
          res,
          canonicalAppOrigin,
          'Hindi balido o nag-expire ang CSRF security token. Pakisubukan muli ang Google Sign-In.',
        );
      }

      const verifiedClaims = await exchangeGoogleAuthorizationCode({
        code,
        clientId: config.clientId,
        clientSecret: config.clientSecret,
        redirectUri: config.redirectUri,
        codeVerifier: tx.codeVerifier,
        expectedNonce: tx.nonce,
      });

      const session = await bridgeVerifiedGoogleUserToSupabase(verifiedClaims, config);
      const bridgeCookie = sealJsonCookie({
        session,
        exp: nowSec + 90,
      } satisfies OAuthBridgeCookiePayload);
      const sessionCookie = createGoogleSessionCookieValue(session);

      appendSetCookie(
        res,
        serializeCookie(OAUTH_BRIDGE_COOKIE, bridgeCookie, {
          maxAge: 90,
          path: '/api/auth',
          secure,
          httpOnly: true,
          sameSite: 'Lax',
        }),
      );
      appendSetCookie(
        res,
        serializeCookie(OAUTH_SESSION_COOKIE, sessionCookie, {
          maxAge: 7 * 24 * 60 * 60,
          path: '/',
          secure,
          httpOnly: true,
          sameSite: 'Lax',
        }),
      );

      res.statusCode = 302;
      res.setHeader('Location', `${canonicalAppOrigin}/login?oauth=google`);
      res.end();
      return;
    }

    if (action === 'session' && req.method === 'POST') {
      if (!verifyCsrfHeaders(req)) {
        return res.status(403).json({ error: 'Hindi pinapayagan ang cross-origin session request.' });
      }

      const cookies = parseRequestCookies(req.headers.cookie);
      const bridge = unsealJsonCookie<OAuthBridgeCookiePayload>(cookies[OAUTH_BRIDGE_COOKIE]);
      appendSetCookie(
        res,
        serializeCookie(OAUTH_BRIDGE_COOKIE, '', {
          maxAge: 0,
          path: '/api/auth',
          secure,
          httpOnly: true,
          sameSite: 'Lax',
        }),
      );

      const nowSec = Math.floor(Date.now() / 1000);
      if (!bridge || !bridge.session?.access_token || !bridge.session?.refresh_token || bridge.exp < nowSec) {
        return res.status(401).json({ error: 'Nag-expire o hindi natagpuan ang Google sign-in session. Subukan muli.' });
      }

      return res.status(200).json({
        session: {
          access_token: bridge.session.access_token,
          refresh_token: bridge.session.refresh_token,
          expires_in: bridge.session.expires_in,
        },
        user: bridge.session.user,
      });
    }

    if (action === 'id-token' && req.method === 'POST') {
      const rl = checkRateLimit(`google:idtoken:${clientIp}`, 20, 60_000);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        return res.status(429).json({ error: 'Masyadong maraming Google sign-in attempts.' });
      }
      if (!verifyCsrfHeaders(req)) {
        return res.status(403).json({ error: 'Hindi pinapayagan ang request na ito (CSRF protection).' });
      }

      const credential = typeof req.body?.credential === 'string' ? req.body.credential.trim() : '';
      if (!credential) {
        return res.status(400).json({ error: 'Kulang ang Google credential token.' });
      }

      const cookies = parseRequestCookies(req.headers.cookie);
      const tx = unsealJsonCookie<OAuthTxCookiePayload>(cookies[OAUTH_TX_COOKIE]);
      appendSetCookie(
        res,
        serializeCookie(OAUTH_TX_COOKIE, '', { maxAge: 0, path: '/', secure, httpOnly: true, sameSite: 'Lax' }),
      );

      const nowSec = Math.floor(Date.now() / 1000);
      if (!tx || !tx.nonce || tx.exp < nowSec) {
        return res.status(401).json({ error: 'Nag-expire ang security challenge para sa Google Sign-In. Pakisubukan muli.' });
      }

      const verifiedClaims = await verifyGoogleIdToken(credential, {
        expectedClientId: config.clientId,
        expectedNonce: tx.nonce,
      });

      const session = await bridgeVerifiedGoogleUserToSupabase(verifiedClaims, config);
      const sessionCookie = createGoogleSessionCookieValue(session);
      appendSetCookie(
        res,
        serializeCookie(OAUTH_SESSION_COOKIE, sessionCookie, {
          maxAge: 7 * 24 * 60 * 60,
          path: '/',
          secure,
          httpOnly: true,
          sameSite: 'Lax',
        }),
      );

      return res.status(200).json({
        session: {
          access_token: session.access_token,
          refresh_token: session.refresh_token,
          expires_in: session.expires_in,
        },
        user: session.user,
      });
    }

    if (action === 'logout' && req.method === 'POST') {
      if (!verifyCsrfHeaders(req)) {
        return res.status(403).json({ error: 'Invalid logout origin.' });
      }
      appendSetCookie(
        res,
        serializeCookie(OAUTH_TX_COOKIE, '', { maxAge: 0, path: '/', secure, httpOnly: true, sameSite: 'Lax' }),
      );
      appendSetCookie(
        res,
        serializeCookie(OAUTH_BRIDGE_COOKIE, '', { maxAge: 0, path: '/api/auth', secure, httpOnly: true, sameSite: 'Lax' }),
      );
      appendSetCookie(
        res,
        serializeCookie(OAUTH_SESSION_COOKIE, '', { maxAge: 0, path: '/', secure, httpOnly: true, sameSite: 'Lax' }),
      );
      return res.status(200).json({ ok: true });
    }

    return res.status(400).json({ error: 'Hindi sinusuportahang Google authentication action.' });
  } catch (err: any) {
    console.error('[api/auth/google] Error:', err);
    const msg = err instanceof Error ? err.message : 'Hindi makapag-sign in gamit ang Google.';
    if (action === 'callback') {
      return redirectWithLoginError(res, canonicalAppOrigin, msg);
    }
    const status = msg.toLowerCase().includes('hindi aktibo') ? 403
      : msg.toLowerCase().includes('naka-link na sa ibang') ? 409
      : 400;
    return res.status(status).json({ error: msg });
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  return handleGoogleOAuthRequest(req, res);
}
