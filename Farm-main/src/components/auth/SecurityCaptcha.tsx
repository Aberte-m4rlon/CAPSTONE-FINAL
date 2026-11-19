import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, ShieldCheck } from 'lucide-react';

export interface CaptchaValue {
  token: string;
  answer: string;
}

interface SecurityCaptchaProps {
  refreshKey?: number;
  disabled?: boolean;
  onChange: (value: CaptchaValue) => void;
}

export async function verifyCaptchaOnServer(captchaToken: string, captchaAnswer: string): Promise<string | null> {
  try {
    const res = await fetch('/api/auth?action=verify-captcha', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ captchaToken, captchaAnswer }),
    });
    if (res.ok) return null;
    const data = await res.json().catch(() => ({})) as { error?: string };
    return data.error || 'Mali o nag-expire ang CAPTCHA. Pakisubukan muli.';
  } catch {
    return 'Hindi ma-verify ang CAPTCHA. Suriin ang koneksyon.';
  }
}

export function SecurityCaptcha({ refreshKey = 0, disabled = false, onChange }: SecurityCaptchaProps) {
  const [token, setToken] = useState('');
  const [svg, setSvg] = useState('');
  const [answer, setAnswer] = useState('');
  const [loading, setLoading] = useState(false);

  const loadCaptcha = useCallback(async () => {
    setLoading(true);
    setAnswer('');
    try {
      const res = await fetch('/api/auth?action=captcha', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json() as { captchaToken?: string; svg?: string };
        const nextToken = data.captchaToken || '';
        setToken(nextToken);
        setSvg(data.svg || '');
        onChange({ token: nextToken, answer: '' });
      }
    } catch {
      setToken('');
      setSvg('');
      onChange({ token: '', answer: '' });
    } finally {
      setLoading(false);
    }
  }, [onChange]);

  useEffect(() => {
    void loadCaptcha();
  }, [refreshKey, loadCaptcha]);

  return (
    <div
      style={{
        marginBottom: 15,
        padding: '12px 14px',
        borderRadius: 16,
        background: 'rgba(255, 255, 255, 0.65)',
        border: '1px solid rgba(8, 120, 63, 0.20)',
        backdropFilter: 'blur(12px)',
        WebkitBackdropFilter: 'blur(12px)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
        <span
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 6,
            fontSize: 11.5,
            fontWeight: 700,
            color: '#123E2C',
            textTransform: 'uppercase',
            letterSpacing: '0.4px',
          }}
        >
          <ShieldCheck size={14} color="#08783F" />
          Security CAPTCHA
        </span>
        <button
          type="button"
          onClick={() => { void loadCaptcha(); }}
          disabled={disabled || loading}
          aria-label="Palitan ang CAPTCHA"
          title="Palitan ang CAPTCHA"
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 4,
            border: '1px solid rgba(8, 120, 63, 0.20)',
            background: 'rgba(232, 248, 232, 0.85)',
            color: '#08783F',
            borderRadius: 9999,
            padding: '3px 9px',
            fontSize: 11,
            fontWeight: 700,
            cursor: disabled || loading ? 'not-allowed' : 'pointer',
          }}
        >
          <RefreshCw size={11} />
          <span>Bago</span>
        </button>
      </div>

      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <div
          style={{
            width: 164,
            height: 46,
            borderRadius: 12,
            border: '1px solid rgba(8, 120, 63, 0.18)',
            background: '#F0FDF4',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden',
            flexShrink: 0,
          }}
        >
          {svg ? (
            <img
              src={`data:image/svg+xml;utf8,${encodeURIComponent(svg)}`}
              alt="Security CAPTCHA"
              style={{ width: 164, height: 46, display: 'block', userSelect: 'none' }}
            />
          ) : (
            <span style={{ fontSize: 11, color: '#58786B', fontWeight: 600 }}>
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
          onChange={(e) => {
            const next = e.target.value.toUpperCase();
            setAnswer(next);
            onChange({ token, answer: next });
          }}
          style={{
            flex: '1 1 120px',
            minWidth: 110,
            height: 46,
            padding: '0 12px',
            borderRadius: 12,
            border: '1px solid rgba(8, 120, 63, 0.22)',
            background: '#FFFFFF',
            color: '#123E2C',
            fontSize: answer ? 15 : 13,
            fontWeight: answer ? 800 : 600,
            letterSpacing: answer ? '0.16em' : '0.01em',
            textTransform: answer ? 'uppercase' : 'none',
            outline: 'none',
            boxSizing: 'border-box',
          }}
        />
      </div>
    </div>
  );
}
