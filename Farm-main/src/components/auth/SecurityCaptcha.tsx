import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';
import { setPendingCaptchaProof } from '../../lib/mysqlClient';
import { useTheme } from '../../context/ThemeContext';

export interface CaptchaValue {
  token: string;
  answer: string;
}

interface SecurityCaptchaProps {
  refreshKey?: number;
  disabled?: boolean;
  onChange: (value: CaptchaValue) => void;
}

interface TurnstileApi {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: 'light' | 'dark' | 'auto';
      size?: 'normal' | 'compact' | 'flexible';
      callback?: (token: string) => void;
      'expired-callback'?: () => void;
      'error-callback'?: () => void;
    },
  ) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId?: string) => void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const TURNSTILE_SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY || '').trim();
const TURNSTILE_SCRIPT_ID = 'cf-turnstile-api-script';

let turnstileLoadPromise: Promise<TurnstileApi | null> | null = null;

function loadTurnstileScript(): Promise<TurnstileApi | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.turnstile) return Promise.resolve(window.turnstile);
  if (turnstileLoadPromise) return turnstileLoadPromise;

  turnstileLoadPromise = new Promise((resolve) => {
    const existing = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (existing) {
      existing.addEventListener('load', () => resolve(window.turnstile || null), { once: true });
      existing.addEventListener('error', () => resolve(null), { once: true });
      return;
    }

    const script = document.createElement('script');
    script.id = TURNSTILE_SCRIPT_ID;
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(window.turnstile || null);
    script.onerror = () => resolve(null);
    document.head.appendChild(script);
  });

  return turnstileLoadPromise;
}

export async function verifyCaptchaOnServer(captchaToken: string, captchaAnswer: string): Promise<string | null> {
  try {
    const isTurnstile = captchaAnswer === '__turnstile__';
    const payload = isTurnstile
      ? { turnstileToken: captchaToken }
      : { captchaToken, captchaAnswer };

    const res = await fetch('/api/auth?action=verify-captcha', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      const data = await res.json().catch(() => ({})) as { captchaProof?: string };
      if (data.captchaProof) {
        setPendingCaptchaProof(data.captchaProof);
      }
      return null;
    }
    const data = await res.json().catch(() => ({})) as { error?: string };
    return data.error || 'Mali o nag-expire ang CAPTCHA. Pakisubukan muli.';
  } catch {
    return 'Hindi ma-verify ang CAPTCHA. Suriin ang koneksyon.';
  }
}

export function SecurityCaptcha({ refreshKey = 0, disabled = false, onChange }: SecurityCaptchaProps) {
  const { darkMode } = useTheme();
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [useFallbackSvg, setUseFallbackSvg] = useState(!TURNSTILE_SITE_KEY);
  const [turnstileReady, setTurnstileReady] = useState(false);

  // Fallback SVG CAPTCHA state
  const [token, setToken] = useState('');
  const [svg, setSvg] = useState('');
  const [answer, setAnswer] = useState('');
  const [loading, setLoading] = useState(false);

  const loadSvgCaptcha = useCallback(async () => {
    setLoading(true);
    setAnswer('');
    try {
      const res = await fetch('/api/auth?action=captcha', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json() as { captchaToken?: string; svg?: string };
        const nextToken = data.captchaToken || '';
        setToken(nextToken);
        setSvg(data.svg || '');
        onChangeRef.current({ token: nextToken, answer: '' });
      }
    } catch {
      setToken('');
      setSvg('');
      onChangeRef.current({ token: '', answer: '' });
    } finally {
      setLoading(false);
    }
  }, []);

  // Mount Cloudflare Turnstile when site key is configured
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY || useFallbackSvg) return;

    let cancelled = false;
    let settled = false;
    setTurnstileReady(false);
    onChangeRef.current({ token: '', answer: '' });

    const fallbackTimer = window.setTimeout(() => {
      if (!cancelled && !settled) {
        setUseFallbackSvg(true);
      }
    }, 5500);

    void loadTurnstileScript().then((api) => {
      if (cancelled) return;
      if (!api || !containerRef.current) {
        settled = true;
        window.clearTimeout(fallbackTimer);
        setUseFallbackSvg(true);
        return;
      }

      if (widgetIdRef.current) {
        try {
          api.remove(widgetIdRef.current);
        } catch {
          // Ignore cleanup errors
        }
        widgetIdRef.current = null;
      }

      containerRef.current.innerHTML = '';
      try {
        widgetIdRef.current = api.render(containerRef.current, {
          sitekey: TURNSTILE_SITE_KEY,
          theme: darkMode ? 'dark' : 'light',
          size: 'flexible',
          callback: (cfToken: string) => {
            settled = true;
            window.clearTimeout(fallbackTimer);
            onChangeRef.current({ token: cfToken, answer: '__turnstile__' });
          },
          'expired-callback': () => {
            onChangeRef.current({ token: '', answer: '' });
          },
          'error-callback': () => {
            settled = true;
            window.clearTimeout(fallbackTimer);
            onChangeRef.current({ token: '', answer: '' });
            setUseFallbackSvg(true);
          },
        });
        settled = true;
        window.clearTimeout(fallbackTimer);
        setTurnstileReady(true);
      } catch {
        settled = true;
        window.clearTimeout(fallbackTimer);
        onChangeRef.current({ token: '', answer: '' });
        setUseFallbackSvg(true);
      }
    });

    return () => {
      cancelled = true;
      window.clearTimeout(fallbackTimer);
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // Ignore cleanup errors
        }
        widgetIdRef.current = null;
      }
    };
  }, [useFallbackSvg, darkMode]);

  // Reset Turnstile widget when refreshKey increments
  useEffect(() => {
    if (!TURNSTILE_SITE_KEY || useFallbackSvg || refreshKey === 0) return;
    onChangeRef.current({ token: '', answer: '' });
    if (widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
      } catch {
        // Ignore reset errors
      }
    }
  }, [refreshKey, useFallbackSvg]);

  // Fallback SVG CAPTCHA loader
  useEffect(() => {
    if (!useFallbackSvg) return;
    void loadSvgCaptcha();
  }, [useFallbackSvg, refreshKey, loadSvgCaptcha]);

  if (!useFallbackSvg && TURNSTILE_SITE_KEY) {
    return (
      <div className="auth-captcha-box">
        <div className="auth-captcha-head">
          <span className="auth-captcha-title">
            <ShieldCheck size={14} />
            Cloudflare Security Check
          </span>
          {!turnstileReady && (
            <span className="auth-captcha-status">Naglo-load…</span>
          )}
        </div>
        <div
          ref={containerRef}
          className="auth-captcha-turnstile-wrap"
          style={{
            opacity: disabled ? 0.65 : 1,
            pointerEvents: disabled ? 'none' : 'auto',
          }}
        />
      </div>
    );
  }

  return (
    <div className="auth-captcha-box">
      <div className="auth-captcha-head">
        <span className="auth-captcha-title">
          <ShieldCheck size={14} />
          Security CAPTCHA
        </span>
        <button
          type="button"
          className="auth-captcha-refresh"
          onClick={() => { void loadSvgCaptcha(); }}
          disabled={disabled || loading}
          aria-label="Palitan ang CAPTCHA"
          title="Palitan ang CAPTCHA"
        >
          <RefreshCw size={11} />
          <span>Bago</span>
        </button>
      </div>

      <div className="auth-captcha-fallback-row">
        <div className="auth-captcha-svg-frame">
          {svg ? (
            <img
              src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`}
              alt="Security CAPTCHA"
              style={{ width: 164, height: 46, display: 'block', userSelect: 'none' }}
            />
          ) : (
            <span className="auth-captcha-status">
              {loading ? 'Kumukuha…' : 'CAPTCHA'}
            </span>
          )}
        </div>

        <input
          type="text"
          value={answer}
          maxLength={8}
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          placeholder="Ilagay ang code"
          aria-label="Security CAPTCHA code"
          className="auth-captcha-input"
          onChange={(e) => {
            const next = e.target.value.toUpperCase();
            setAnswer(next);
            onChangeRef.current({ token, answer: next });
          }}
          style={{
            fontSize: answer ? 15 : 13,
            fontWeight: answer ? 800 : 550,
            letterSpacing: answer ? '0.16em' : '0.01em',
            textTransform: answer ? 'uppercase' : 'none',
          }}
        />
      </div>
    </div>
  );
}
