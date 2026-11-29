export interface GoogleAuthServerConfig {
  configured: boolean;
  codeFlowReady: boolean;
  gisReady: boolean;
  clientId: string | null;
  redirectUri: string;
}

export interface BridgedSessionTokens {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (cfg: {
            client_id: string;
            nonce?: string;
            use_fedcm_for_prompt?: boolean;
            callback: (response: { credential?: string }) => void;
          }) => void;
          prompt: (momentListener?: (notification: {
            isNotDisplayed?: () => boolean;
            isSkippedMoment?: () => boolean;
            isDismissedMoment?: () => boolean;
            getNotDisplayedReason?: () => string;
            getSkippedReason?: () => string;
            getDismissedReason?: () => string;
          }) => void) => void;
        };
      };
    };
  }
}

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
let gisScriptPromise: Promise<void> | null = null;
let pendingBridgeConsume: Promise<{ session: BridgedSessionTokens | null; error: string | null }> | null = null;

function loadGoogleIdentityScript(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Google Sign-In is only available in the browser.'));
  }
  if (window.google?.accounts?.id) return Promise.resolve();
  if (gisScriptPromise) return gisScriptPromise;

  gisScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('Hindi ma-load ang Google Sign-In script.')), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptPromise = null;
      reject(new Error('Hindi ma-load ang Google Sign-In mula sa Google.'));
    };
    document.head.appendChild(script);
  });
  return gisScriptPromise;
}

export async function fetchGoogleAuthConfig(): Promise<GoogleAuthServerConfig> {
  const response = await fetch('/api/auth/google?action=config', {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
  });
  if (!response.ok) {
    throw new Error('Hindi masuri ang direct Google OAuth configuration ng server.');
  }
  return response.json() as Promise<GoogleAuthServerConfig>;
}

/**
 * Consume the single-use encrypted HTTP-only Google OAuth session cookie set by
 * `/api/auth/google/callback` and deduplicate calls under React StrictMode.
 */
export async function consumeGoogleBridgeSession(): Promise<{
  session: BridgedSessionTokens | null;
  error: string | null;
}> {
  if (pendingBridgeConsume) return pendingBridgeConsume;

  pendingBridgeConsume = (async () => {
    try {
      const response = await fetch('/api/auth/google?action=session', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          'Content-Type': 'application/json',
          'X-Requested-With': 'AlpasFarm',
        },
        body: '{}',
      });
      const payload = (await response.json().catch(() => ({}))) as {
        session?: BridgedSessionTokens;
        error?: string;
      };
      if (!response.ok || !payload.session?.access_token || !payload.session?.refresh_token) {
        return {
          session: null,
          error: payload.error || 'Hindi nakumpleto ang Google Sign-In session.',
        };
      }
      return { session: payload.session, error: null };
    } catch {
      return { session: null, error: 'Hindi makakonekta sa AlpasFarm authentication server.' };
    } finally {
      setTimeout(() => {
        pendingBridgeConsume = null;
      }, 300);
    }
  })();

  return pendingBridgeConsume;
}

async function promptGoogleIdentitySignIn(clientId: string): Promise<{
  session: BridgedSessionTokens | null;
  error: string | null;
}> {
  try {
    await loadGoogleIdentityScript();
  } catch (err: any) {
    return { session: null, error: err?.message || 'Hindi ma-load ang Google Sign-In.' };
  }

  const nonceRes = await fetch('/api/auth/google?action=nonce', {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
  });
  const nonceJson = (await nonceRes.json().catch(() => ({}))) as { nonce?: string; error?: string };
  if (!nonceRes.ok || !nonceJson.nonce) {
    return { session: null, error: nonceJson.error || 'Hindi makagawa ng Google security challenge.' };
  }

  const idApi = window.google?.accounts?.id;
  if (!idApi) {
    return { session: null, error: 'Hindi available ang Google Identity Services sa browser na ito.' };
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: { session: BridgedSessionTokens | null; error: string | null }) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    const timer = setTimeout(() => {
      finish({
        session: null,
        error: 'Hindi naipakita ang Google Sign-In prompt. Pakitiyak na kumpleto ang server Google OAuth setup para sa full redirect flow.',
      });
    }, 45_000);

    idApi.initialize({
      client_id: clientId,
      nonce: nonceJson.nonce,
      use_fedcm_for_prompt: true,
      callback: async ({ credential }) => {
        clearTimeout(timer);
        if (!credential) {
          finish({ session: null, error: 'Walang natanggap na Google credential.' });
          return;
        }
        try {
          const verifyRes = await fetch('/api/auth/google?action=id-token', {
            method: 'POST',
            credentials: 'same-origin',
            headers: {
              'Content-Type': 'application/json',
              'X-Requested-With': 'AlpasFarm',
            },
            body: JSON.stringify({ credential }),
          });
          const verifyJson = (await verifyRes.json().catch(() => ({}))) as {
            session?: BridgedSessionTokens;
            error?: string;
          };
          if (!verifyRes.ok || !verifyJson.session?.access_token || !verifyJson.session?.refresh_token) {
            finish({ session: null, error: verifyJson.error || 'Hindi na-verify ang Google ID token.' });
            return;
          }
          finish({ session: verifyJson.session, error: null });
        } catch {
          finish({ session: null, error: 'Nagka-error habang bini-verify ang Google account sa server.' });
        }
      },
    });

    idApi.prompt((notification) => {
      if (notification.isNotDisplayed?.() || notification.isSkippedMoment?.()) {
        clearTimeout(timer);
        const reason = notification.getNotDisplayedReason?.() || notification.getSkippedReason?.() || 'unavailable';
        finish({
          session: null,
          error: `Hindi maipakita ang Google popup (${reason}). Kumpletuhin ang Google OAuth client secret sa server upang magamit ang direct Google OAuth redirect.`,
        });
      } else if (notification.isDismissedMoment?.()) {
        clearTimeout(timer);
        const reason = notification.getDismissedReason?.() || '';
        if (reason !== 'credential_returned') {
          finish({ session: null, error: 'Kinansela ang Google Sign-In.' });
        }
      }
    });
  });
}

/**
 * Start direct Google OAuth 2.0 (Authorization Code + PKCE when configured on server,
 * or Google Identity Services ID-token verification fallback without exposing supabase.co).
 */
export async function startDirectGoogleOAuth(): Promise<{
  redirected: boolean;
  session: BridgedSessionTokens | null;
  error: string | null;
}> {
  let config: GoogleAuthServerConfig;
  try {
    config = await fetchGoogleAuthConfig();
  } catch (err: any) {
    return {
      redirected: false,
      session: null,
      error: err?.message || 'Hindi masuri ang Google Sign-In server.',
    };
  }

  if (config.codeFlowReady) {
    window.location.assign('/api/auth/google?action=start');
    return { redirected: true, session: null, error: null };
  }

  if (config.gisReady && config.clientId) {
    const gisResult = await promptGoogleIdentitySignIn(config.clientId);
    return { redirected: false, session: gisResult.session, error: gisResult.error };
  }

  return {
    redirected: false,
    session: null,
    error: `Hindi pa kumpleto ang Direct Google OAuth sa server. Itakda ang Google OAuth client credentials sa server at idagdag ang redirect URI na ${config.redirectUri} sa Google Cloud Console.`,
  };
}

export async function logoutGoogleBridgeSession(): Promise<void> {
  try {
    await fetch('/api/auth/google?action=logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-Requested-With': 'AlpasFarm',
      },
      body: '{}',
    });
  } catch {
    // Non-blocking cleanup
  }
}
