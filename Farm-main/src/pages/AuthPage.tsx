import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Camera,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  Mail,
  Moon,
  Stethoscope,
  Sun,
  User,
  UserPlus,
} from 'lucide-react';
import { useAuth, defaultRouteForRole, SUPER_ADMIN_EMAILS_FALLBACK } from '../lib/auth';
import { parseOAuthCallbackState } from '../lib/supabaseConfig';
import { useToast } from '../components/ui/Toast';
import { useTheme } from '../context/ThemeContext';
import { AlpasFarmLogo } from '../components/common/AlpasFarmLogo';
import { LanguageToggle } from '../components/common/LanguageToggle';
import { HelpSupportModal } from '../components/auth/HelpSupportModal';
import { PrivacyTermsModal } from '../components/auth/PrivacyTermsModal';
import { SecurityCaptcha, verifyCaptchaOnServer, type CaptchaValue } from '../components/auth/SecurityCaptcha';
import './AuthPage.css';

type View = 'signin' | 'signup' | 'forgot';

function passwordStrength(pw: string): { score: number; label: string; color: string; checks: Record<string, boolean> } {
  const checks = {
    length: pw.length >= 8,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    number: /[0-9]/.test(pw),
    special: /[^A-Za-z0-9]/.test(pw),
  };
  const score = Object.values(checks).filter(Boolean).length;
  const label = score <= 1 ? 'Mahina' : score <= 3 ? 'Katamtaman' : score <= 4 ? 'Maayos' : 'Malakas';
  const color = score <= 1 ? '#EF4444' : score <= 3 ? '#F59E0B' : score <= 4 ? '#20B86A' : '#158A50';
  return { score, label, color, checks };
}

function Field({
  label,
  icon: Icon,
  children,
  badge,
  hint,
}: {
  label: string;
  icon: React.ComponentType<any>;
  children: React.ReactNode;
  badge?: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="auth-field">
      <div className="auth-field-header">
        <label className="auth-field-label">{label}</label>
        {badge}
      </div>
      <div className="auth-input-wrap">
        <Icon size={17} className="auth-input-icon" />
        {children}
      </div>
      {hint && <p className="auth-field-hint">{hint}</p>}
    </div>
  );
}

function GoogleGlyph() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.8-2.4 3.66v3.05h3.88c2.27-2.09 3.66-5.17 3.66-9.15z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.1-6.72-4.93H1.25v3.15C3.26 21.36 7.33 24 12 24z" />
      <path fill="#FBBC05" d="M5.28 14.27c-.25-.72-.38-1.49-.38-2.27s.13-1.55.38-2.27V6.58H1.25C.45 8.18 0 9.98 0 12s.45 3.82 1.25 5.42l4.03-3.15z" />
      <path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.33 0 3.26 2.64 1.25 6.58l4.03 3.15c.95-2.83 3.6-4.98 6.72-4.98z" />
    </svg>
  );
}

function resolveViewFromLocation(pathname: string, search: string): View {
  if (pathname === '/register') return 'signup';
  if (pathname === '/forgot-password') return 'forgot';
  if (new URLSearchParams(search).get('view') === 'signup') return 'signup';
  return 'signin';
}

export function AuthPage() {
  const {
    signIn,
    signUp,
    resendVerificationCode,
    resetPassword,
    signInWithGoogle,
    consumeGoogleOAuthSession,
    user,
    role,
  } = useAuth();
  const { darkMode, toggleTheme } = useTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();

  const [view, setView] = useState<View>(() => resolveViewFromLocation(location.pathname, location.search));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<string | null>(null);
  const [resendingVerification, setResendingVerification] = useState(false);

  // Sign-in state
  const [siEmail, setSiEmail] = useState('');
  const [siPassword, setSiPassword] = useState('');
  const [siShowPw, setSiShowPw] = useState(false);

  // Forgot-password state
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotSuccess, setForgotSuccess] = useState(false);

  // Sign-up state
  const [suFullName, setSuFullName] = useState('');
  const [suEmail, setSuEmail] = useState('');
  const [suPassword, setSuPassword] = useState('');
  const [suConfirmPw, setSuConfirmPw] = useState('');
  const [suShowPw, setSuShowPw] = useState(false);
  const [suShowConfirmPw, setSuShowConfirmPw] = useState(false);
  const [suTerms, setSuTerms] = useState(false);
  const [captcha, setCaptcha] = useState<CaptchaValue>({ token: '', answer: '' });
  const [captchaRefreshKey, setCaptchaRefreshKey] = useState(0);
  const googleBridgeAttemptRef = useRef<string | null>(null);

  // Support & legal modals
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [showLegalModal, setShowLegalModal] = useState(false);
  const [legalTab, setLegalTab] = useState<'privacy' | 'terms'>('privacy');

  const pwStr = passwordStrength(suPassword);

  useEffect(() => {
    if (user && role) {
      navigate(defaultRouteForRole(role), { replace: true });
    }
  }, [user, role, navigate]);

  useEffect(() => {
    const nextView = resolveViewFromLocation(location.pathname, location.search);
    setView((current) => (current === nextView ? current : nextView));
  }, [location.pathname, location.search]);

  useEffect(() => {
    const callback = parseOAuthCallbackState(location.search, location.hash);
    if (callback.error || callback.errorDescription) {
      const detail = callback.errorDescription || callback.error || 'Nabigo ang authentication.';
      setLoading(false);
      setError(
        detail.toLowerCase().includes('access_denied')
          ? 'Kinansela o hindi pinahintulutan ang Google Sign-In.'
          : detail,
      );
      navigate(location.pathname, { replace: true });
      return;
    }
    if (callback.oauthBridgeProvider === 'google') {
      const bridgeKey = `${location.pathname}${location.search}`;
      if (googleBridgeAttemptRef.current === bridgeKey) return;
      googleBridgeAttemptRef.current = bridgeKey;
      setLoading(true);
      void (async () => {
        const { error: bridgeErr } = await consumeGoogleOAuthSession();
        if (bridgeErr) {
          setLoading(false);
          setError(bridgeErr);
          navigate(location.pathname, { replace: true });
        }
      })();
      return;
    }
    googleBridgeAttemptRef.current = null;
    if (callback.hasAuthCallbackParams) {
      setLoading(true);
    }
  }, [location.pathname, location.search, location.hash, navigate, consumeGoogleOAuthSession]);

  const switchView = (nextView: View) => {
    setView(nextView);
    setError(null);
    setForgotSuccess(false);
    setCaptchaRefreshKey((k) => k + 1);
    const targetRoute = nextView === 'signup' ? '/register' : nextView === 'forgot' ? '/forgot-password' : '/login';
    navigate(targetRoute, { replace: true });
  };

  const configuredAdminEmail = (import.meta.env.VITE_ADMIN_EMAIL as string | undefined)?.trim()
    || (SUPER_ADMIN_EMAILS_FALLBACK && SUPER_ADMIN_EMAILS_FALLBACK.length > 0 ? SUPER_ADMIN_EMAILS_FALLBACK[0] : '');
  const configuredAdminPhone = (import.meta.env.VITE_ADMIN_PHONE as string | undefined)?.trim() || '';

  const openLegalModal = (tab: 'privacy' | 'terms') => {
    setLegalTab(tab);
    setShowLegalModal(true);
  };

  const authModals = (
    <>
      <HelpSupportModal
        open={showHelpModal}
        onClose={() => setShowHelpModal(false)}
        onSelectForgotPassword={() => {
          setError(null);
          switchView('forgot');
        }}
        adminEmail={configuredAdminEmail}
        adminPhone={configuredAdminPhone}
      />
      <PrivacyTermsModal
        open={showLegalModal}
        onClose={() => setShowLegalModal(false)}
        initialTab={legalTab}
        adminEmail={configuredAdminEmail}
      />
    </>
  );

  // ── Email Sign In ───────────────────────────────────────────────────────────
  const handleEmailSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const email = siEmail.trim();
    if (!email) { setError('Pakilagay ang iyong email address.'); return; }
    if (!siPassword) { setError('Pakilagay ang iyong password.'); return; }
    if (!captcha.answer.trim()) { setError('Pakikumpleto ang Security CAPTCHA verification.'); return; }

    setError(null);
    setLoading(true);
    const captchaErr = await verifyCaptchaOnServer(captcha.token, captcha.answer);
    if (captchaErr) {
      setLoading(false);
      setError(captchaErr);
      setCaptchaRefreshKey((k) => k + 1);
      return;
    }
    const { error: err } = await signIn(email, siPassword);
    setLoading(false);

    if (err) {
      if (/kumpirma|confirm/i.test(err)) {
        setPendingVerificationEmail(email);
      }
      setError(err);
      setCaptchaRefreshKey((k) => k + 1);
      return;
    }

    toast.success('Magandang araw! Naka-sign in ka na.');
    if (role) {
      navigate(defaultRouteForRole(role), { replace: true });
    }
  };

  // ── Google OAuth ────────────────────────────────────────────────────────────
  const handleGoogleSignIn = async () => {
    if (loading) return;
    setError(null);
    setLoading(true);
    const { error: err } = await signInWithGoogle();
    if (err) {
      setLoading(false);
      setError(err);
    }
  };

  // ── Forgot Password Request ─────────────────────────────────────────────────
  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    const email = forgotEmail.trim();
    if (!email) { setError('Pakilagay ang iyong email address.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setError('Pakilagay ang wastong email address.'); return; }
    if (!captcha.answer.trim()) { setError('Pakikumpleto ang Security CAPTCHA verification.'); return; }

    setError(null);
    setLoading(true);
    const captchaErr = await verifyCaptchaOnServer(captcha.token, captcha.answer);
    if (captchaErr) {
      setLoading(false);
      setError(captchaErr);
      setCaptchaRefreshKey((k) => k + 1);
      return;
    }
    const res = await resetPassword(email);
    setLoading(false);

    if (res.error) {
      setError(res.error);
      setCaptchaRefreshKey((k) => k + 1);
      return;
    }

    setForgotSuccess(true);
    toast.success('Ipinadala na ang link sa pag-reset ng password sa iyong email.');
  };

  // ── Email Sign Up ───────────────────────────────────────────────────────────
  const handleEmailSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setError(null);

    const name = suFullName.trim();
    const email = suEmail.trim();

    if (!name) { setError('Pakilagay ang iyong buong pangalan.'); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { setError('Pakilagay ang wastong email address.'); return; }
    if (suPassword.length < 8) { setError('Ang password ay dapat may hindi bababa sa 8 karakter.'); return; }
    if (suPassword !== suConfirmPw) { setError('Hindi magkatugma ang kumpirmasyon ng password.'); return; }
    if (!suTerms) { setError('Dapat sumang-ayon sa Mga Tuntunin at Patakaran sa Privacy upang gumawa ng account.'); return; }
    if (!captcha.answer.trim()) { setError('Pakikumpleto ang Security CAPTCHA verification.'); return; }

    setLoading(true);
    const captchaErr = await verifyCaptchaOnServer(captcha.token, captcha.answer);
    if (captchaErr) {
      setLoading(false);
      setError(captchaErr);
      setCaptchaRefreshKey((k) => k + 1);
      return;
    }
    const { error: err, needsConfirmation } = await signUp({ email, password: suPassword, fullName: name });
    setLoading(false);

    if (err) {
      setError(err);
      setCaptchaRefreshKey((k) => k + 1);
      return;
    }

    if (needsConfirmation) {
      setPendingVerificationEmail(email);
      setSiEmail(email);
      setSiPassword('');
      switchView('signin');
      toast.success('Matagumpay na nagawa ang account! Pakibuksan ang verification link sa iyong email.');
      return;
    }

    setLoading(true);
    const signInRes = await signIn(email, suPassword);
    setLoading(false);

    if (!signInRes.error) {
      toast.success('Maligayang pagdating sa ALPASFARM! Matagumpay na nagawa ang iyong account.');
      navigate(defaultRouteForRole(role || 'farm_manager'), { replace: true });
    } else {
      setPendingVerificationEmail(email);
      toast.success('Matagumpay na nagawa ang iyong account! Mangyaring mag-sign in gamit ang iyong email at password.');
      setSiEmail(email);
      setSiPassword('');
      switchView('signin');
    }
  };

  const cardFooterLinks = (
    <div className="auth-card-footer">
      <button type="button" onClick={() => setShowHelpModal(true)} className="auth-footer-link">
        Kailangan ng Tulong?
      </button>
      <span style={{ opacity: 0.4 }}>•</span>
      <button type="button" onClick={() => openLegalModal('privacy')} className="auth-footer-link">
        Privacy & Terms
      </button>
    </div>
  );

  const showcaseHeadline =
    view === 'signup'
      ? 'Simulan ang Digital na Pag-aalaga sa Bukid'
      : view === 'forgot'
        ? 'Ligtas na Pagbawi ng Iyong Account'
        : 'Maligayang Pagbabalik sa ALPAS FARM';

  const showcaseSubtext =
    view === 'signup'
      ? 'Gumawa ng libreng farm account para sa profile ng bawat kambing at tupa, AI health check, at automated gate counting.'
      : view === 'forgot'
        ? 'Magpapadala kami ng secure link sa iyong rehistradong email address para ma-update agad ang password.'
        : 'Bantayan ang kalusugan ng kawan, mga bakuna, pagpaparami, gate camera, at kita sa isang mabilis na sistema.';

  return (
    <div className="auth-shell">
      {/* Top Navigation Utility Bar */}
      <header className="auth-topbar" style={{ justifyContent: 'flex-end', gap: 10 }}>
        <LanguageToggle />
        <button
          type="button"
          className="auth-theme-pill"
          onClick={toggleTheme}
          aria-label={darkMode ? 'Lumipat sa Light mode' : 'Lumipat sa Dark mode'}
          title={darkMode ? 'Light mode' : 'Dark mode'}
        >
          {darkMode ? <Sun size={17} /> : <Moon size={17} />}
        </button>
      </header>

      <main className="auth-workspace">
        {/* Desktop Brand Showcase Column */}
        <aside className="auth-brand-panel" aria-label="Tungkol sa ALPAS FARM">
          <div className="auth-showcase-frame">
            <div className="auth-showcase-photo-box">
              <img
                src="/hero-pasture.webp"
                alt="Pastulan ng kambing at tupa ng ALPAS FARM"
                width={1280}
                height={853}
                className="auth-showcase-photo"
                loading="eager"
                decoding="async"
              />
              <div className="auth-showcase-scrim" aria-hidden="true" />
              <div className="auth-showcase-badge">
                <span className="auth-pulse-dot" aria-hidden="true" />
                <span>Smart Livestock Platform</span>
              </div>
            </div>
          </div>

          <div className="auth-brand-copy">
            <h2>{showcaseHeadline}</h2>
            <p>{showcaseSubtext}</p>
          </div>

          <div className="auth-perk-list">
            <div className="auth-perk-item">
              <span className="auth-perk-icon"><Stethoscope size={17} /></span>
              <div>
                <strong>AI Health & Re-ID Scanner</strong>
                <small>Auto-identify sa camera at maagang pagsusuri ng sintomas</small>
              </div>
            </div>
            <div className="auth-perk-item">
              <span className="auth-perk-icon"><Camera size={17} /></span>
              <div>
                <strong>Automated Camera sa Gate</strong>
                <small>Real-time pagbilang at session monitoring ng kulungan</small>
              </div>
            </div>
            <div className="auth-perk-item">
              <span className="auth-perk-icon"><BarChart3 size={17} /></span>
              <div>
                <strong>Analytics ng Kawan at Benta</strong>
                <small>Kumpletong talaan ng bakuna, gamutan, at ulat</small>
              </div>
            </div>
          </div>
        </aside>

        {/* Auth Form Card Column */}
        <section className="auth-card-col">
          <div className="auth-card">
            {view === 'forgot' ? (
              <div key="forgot" className="auth-form-stage">
                <div className="auth-card-head">
                  <div className="auth-forgot-badge">
                    <Lock size={28} strokeWidth={2.2} />
                  </div>
                  <h1>I-reset ang Password</h1>
                  <p>Ilagay ang iyong rehistradong email upang makatanggap ng secure reset link.</p>
                </div>

                {forgotSuccess ? (
                  <div className="auth-alert-success">
                    <CheckCircle2 size={36} color="var(--alpafarm-primary)" style={{ margin: '0 auto 10px', display: 'block' }} />
                    <h3 style={{ fontSize: 16, fontWeight: 800, color: 'var(--alpafarm-primary-strong)', margin: '0 0 6px' }}>
                      Naipadala na ang Reset Link!
                    </h3>
                    <p style={{ fontSize: 13, color: 'var(--alpafarm-text)', margin: '0 0 16px', lineHeight: 1.5 }}>
                      Pakitingnan ang iyong inbox sa <strong>{forgotEmail}</strong> at sundin ang mga tagubilin para i-update ang iyong password.
                    </p>
                    <button
                      type="button"
                      onClick={() => switchView('signin')}
                      className="auth-submit-btn"
                      style={{ height: 44 }}
                    >
                      Bumalik sa Mag-sign In
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleForgotPassword} noValidate>
                    {error && (
                      <div className="auth-alert-error" role="alert">
                        <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                        <span>{error}</span>
                      </div>
                    )}

                    <Field label="Email Address" icon={Mail}>
                      <input
                        type="email"
                        value={forgotEmail}
                        onChange={(e) => { setForgotEmail(e.target.value); setError(null); }}
                        placeholder="halimbawa@alpasfarm.ph"
                        autoComplete="email"
                        autoFocus
                        disabled={loading}
                        className={`auth-input${error ? ' has-error' : ''}`}
                      />
                    </Field>

                    <SecurityCaptcha refreshKey={captchaRefreshKey} disabled={loading} onChange={setCaptcha} />

                    <button type="submit" disabled={loading} className="auth-submit-btn">
                      {loading ? (
                        <><span className="auth-spinner" /> Ipinapadala ang Reset Link…</>
                      ) : (
                        <>Ipadala ang Link sa Pag-reset <ArrowRight size={17} /></>
                      )}
                    </button>

                    <div style={{ textAlign: 'center', marginTop: 16 }}>
                      <button
                        type="button"
                        onClick={() => switchView('signin')}
                        className="auth-link-btn"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: 6, textDecoration: 'none' }}
                      >
                        <ArrowLeft size={14} /> Bumalik sa Mag-sign In
                      </button>
                    </div>

                    {cardFooterLinks}
                  </form>
                )}
              </div>
            ) : (
              <>
                <div className="auth-card-head">
                  <div className="auth-logo-wrap">
                    <AlpasFarmLogo size="login" />
                  </div>
                  <h1>{view === 'signup' ? 'Gumawa ng Account' : 'Magandang araw!'}</h1>
                  <p>{view === 'signup' ? 'Magsimula sa ALPASFARM' : 'Mag-sign in sa iyong account'}</p>
                </div>

                {/* Capsule Tab Switcher */}
                <div className="auth-tabs" role="tablist" aria-label="Piliin ang Auth Mode">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'signin'}
                    onClick={() => switchView('signin')}
                    className={`auth-tab-btn${view === 'signin' ? ' is-active' : ''}`}
                  >
                    <LogIn size={15} />
                    <span>Mag-sign In</span>
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={view === 'signup'}
                    onClick={() => switchView('signup')}
                    className={`auth-tab-btn${view === 'signup' ? ' is-active' : ''}`}
                  >
                    <UserPlus size={15} />
                    <span>Mag-sign Up</span>
                  </button>
                </div>

                {pendingVerificationEmail && (
                  <div
                    role="status"
                    style={{
                      marginBottom: 14,
                      padding: '12px 14px',
                      borderRadius: 12,
                      background: 'rgba(35, 139, 69, 0.08)',
                      border: '1px solid rgba(35, 139, 69, 0.28)',
                      color: 'var(--alpafarm-text, #14532D)',
                      fontSize: 13,
                      lineHeight: 1.5,
                    }}
                  >
                    <div>
                      Ipinadala ang verification link sa <strong>{pendingVerificationEmail}</strong>. Pakibuksan ang link sa iyong email bago mag-sign in.
                    </div>
                    <button
                      type="button"
                      disabled={resendingVerification}
                      onClick={async () => {
                        if (!pendingVerificationEmail) return;
                        setResendingVerification(true);
                        const res = await resendVerificationCode(pendingVerificationEmail);
                        setResendingVerification(false);
                        if (res.error) {
                          toast.error(res.error);
                        } else {
                          toast.success(res.message || `Muling ipinadala ang verification link sa ${pendingVerificationEmail}.`);
                        }
                      }}
                      style={{
                        marginTop: 8,
                        padding: 0,
                        border: 0,
                        background: 'transparent',
                        color: 'var(--alpafarm-primary, #15803D)',
                        fontWeight: 700,
                        fontSize: 12.5,
                        textDecoration: 'underline',
                        cursor: resendingVerification ? 'wait' : 'pointer',
                      }}
                    >
                      {resendingVerification ? 'Ipinapadala…' : 'Ipadala Muli ang Verification Link'}
                    </button>
                  </div>
                )}

                {error && (
                  <div className="auth-alert-error" role="alert">
                    <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                    <span>{error}</span>
                  </div>
                )}

                {view === 'signin' ? (
                  <form key="signin" onSubmit={handleEmailSignIn} noValidate className="auth-form-stage">
                    <Field label="Email" icon={Mail}>
                      <input
                        type="email"
                        value={siEmail}
                        onChange={(e) => { setSiEmail(e.target.value); setError(null); }}
                        placeholder="halimbawa@alpasfarm.ph"
                        autoComplete="username"
                        disabled={loading}
                        className={`auth-input${error ? ' has-error' : ''}`}
                      />
                    </Field>

                    <Field
                      label="Password"
                      icon={Lock}
                      badge={(
                        <button
                          type="button"
                          onClick={() => switchView('forgot')}
                          disabled={loading}
                          className="auth-link-btn"
                        >
                          Nakalimutan ang Password?
                        </button>
                      )}
                    >
                      <input
                        type={siShowPw ? 'text' : 'password'}
                        value={siPassword}
                        onChange={(e) => { setSiPassword(e.target.value); setError(null); }}
                        placeholder="Ilagay ang iyong password"
                        autoComplete="current-password"
                        disabled={loading}
                        className={`auth-input has-toggle${error ? ' has-error' : ''}`}
                      />
                      <button
                        type="button"
                        onClick={() => setSiShowPw((v) => !v)}
                        disabled={loading}
                        aria-label="Ipakita o itago ang password"
                        className="auth-pw-toggle"
                      >
                        {siShowPw ? <EyeOff size={16} /> : <Eye size={16} />}
                      </button>
                    </Field>

                    <SecurityCaptcha refreshKey={captchaRefreshKey} disabled={loading} onChange={setCaptcha} />

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <button type="submit" disabled={loading} className="auth-submit-btn">
                        {loading ? (
                          <><span className="auth-spinner" /> Pumapasok na…</>
                        ) : (
                          <>Mag-sign In <ArrowRight size={17} /></>
                        )}
                      </button>

                      <div className="auth-divider">
                        <span>o mag-sign in gamit ang Gmail</span>
                      </div>

                      <button type="button" onClick={handleGoogleSignIn} disabled={loading} className="auth-google-btn">
                        <GoogleGlyph />
                        <span>Magpatuloy gamit ang Google</span>
                      </button>
                    </div>

                    {cardFooterLinks}
                  </form>
                ) : (
                  <form key="signup" onSubmit={handleEmailSignUp} noValidate className="auth-form-stage">
                    <Field label="Pangalan *" icon={User}>
                      <input
                        type="text"
                        value={suFullName}
                        onChange={(e) => { setSuFullName(e.target.value); setError(null); }}
                        placeholder="Juan dela Cruz"
                        autoComplete="name"
                        disabled={loading}
                        className={`auth-input${error ? ' has-error' : ''}`}
                      />
                    </Field>

                    <Field label="Email *" icon={Mail}>
                      <input
                        type="email"
                        value={suEmail}
                        onChange={(e) => { setSuEmail(e.target.value); setError(null); }}
                        placeholder="halimbawa@alpasfarm.ph"
                        autoComplete="email"
                        disabled={loading}
                        className={`auth-input${error ? ' has-error' : ''}`}
                      />
                    </Field>

                    <div className="auth-field">
                      <div className="auth-field-header">
                        <label className="auth-field-label">Password *</label>
                      </div>
                      <div className="auth-input-wrap">
                        <Lock size={17} className="auth-input-icon" />
                        <input
                          type={suShowPw ? 'text' : 'password'}
                          value={suPassword}
                          onChange={(e) => { setSuPassword(e.target.value); setError(null); }}
                          placeholder="Hindi bababa sa 8 karakter"
                          autoComplete="new-password"
                          disabled={loading}
                          className={`auth-input has-toggle${error ? ' has-error' : ''}`}
                        />
                        <button
                          type="button"
                          onClick={() => setSuShowPw((v) => !v)}
                          aria-label="Ipakita o itago ang password"
                          className="auth-pw-toggle"
                        >
                          {suShowPw ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>

                      {suPassword && (
                        <div className="auth-pw-meter">
                          <div className="auth-pw-bars">
                            {[1, 2, 3, 4, 5].map((i) => (
                              <div
                                key={i}
                                className="auth-pw-bar-seg"
                                style={{
                                  backgroundColor: i <= pwStr.score ? pwStr.color : undefined,
                                }}
                              />
                            ))}
                          </div>
                          <div className="auth-pw-meta">
                            <span>Lakas: <strong style={{ color: pwStr.color }}>{pwStr.label}</strong></span>
                            <div className="auth-pw-checks">
                              {[
                                ['8+ karakter', pwStr.checks.length],
                                ['Malaking titik', pwStr.checks.upper],
                                ['Numero', pwStr.checks.number],
                              ].map(([label, ok]) => (
                                <span
                                  key={label as string}
                                  style={{
                                    color: ok ? 'var(--alpafarm-primary)' : undefined,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 3,
                                  }}
                                >
                                  {ok ? <CheckCircle2 size={12} /> : <span style={{ opacity: 0.5 }}>•</span>}
                                  {label}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="auth-field">
                      <div className="auth-field-header">
                        <label className="auth-field-label">Kumpirmahin ang Password *</label>
                      </div>
                      <div className="auth-input-wrap">
                        <Lock size={17} className="auth-input-icon" />
                        <input
                          type={suShowConfirmPw ? 'text' : 'password'}
                          value={suConfirmPw}
                          onChange={(e) => { setSuConfirmPw(e.target.value); setError(null); }}
                          placeholder="I-type muli ang password"
                          autoComplete="new-password"
                          disabled={loading}
                          className={`auth-input has-toggle${(error || (suConfirmPw && suPassword !== suConfirmPw)) ? ' has-error' : ''}`}
                        />
                        <button
                          type="button"
                          onClick={() => setSuShowConfirmPw((v) => !v)}
                          aria-label="Ipakita o itago ang kumpirmasyon ng password"
                          className="auth-pw-toggle"
                        >
                          {suShowConfirmPw ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                      {suConfirmPw && suPassword !== suConfirmPw && (
                        <p className="auth-field-error">Hindi magkatugma ang kumpirmasyon ng password.</p>
                      )}
                    </div>

                    <label className="auth-terms-label">
                      <input
                        type="checkbox"
                        className="auth-sr-checkbox"
                        checked={suTerms}
                        onChange={(e) => setSuTerms(e.target.checked)}
                      />
                      <span className={`auth-checkbox-box${suTerms ? ' is-checked' : ''}`} aria-hidden="true">
                        {suTerms && <CheckCircle2 size={13} color="#FFFFFF" />}
                      </span>
                      <span>
                        Sumasang-ayon ako sa{' '}
                        <button
                          type="button"
                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); openLegalModal('privacy'); }}
                          className="auth-link-btn"
                        >
                          Privacy Policy
                        </button>
                        {' '}at{' '}
                        <button
                          type="button"
                          onClick={(e) => { e.preventDefault(); e.stopPropagation(); openLegalModal('terms'); }}
                          className="auth-link-btn"
                        >
                          Terms
                        </button>.
                      </span>
                    </label>

                    <SecurityCaptcha refreshKey={captchaRefreshKey} disabled={loading} onChange={setCaptcha} />

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <button type="submit" disabled={loading} className="auth-submit-btn">
                        {loading ? (
                          <><span className="auth-spinner" /> Ginagawa ang account…</>
                        ) : (
                          <><UserPlus size={16} /> Mag-sign Up</>
                        )}
                      </button>

                      <div className="auth-divider">
                        <span>o magrehistro gamit ang Gmail</span>
                      </div>

                      <button type="button" onClick={handleGoogleSignIn} disabled={loading} className="auth-google-btn">
                        <GoogleGlyph />
                        <span>Magrehistro gamit ang Google</span>
                      </button>
                    </div>

                    <div style={{ textAlign: 'center', marginTop: 14, fontSize: 13, color: 'var(--alpafarm-text-secondary)' }}>
                      May account na?{' '}
                      <button type="button" onClick={() => switchView('signin')} className="auth-link-btn">
                        Mag-sign In
                      </button>
                    </div>

                    {cardFooterLinks}
                  </form>
                )}
              </>
            )}
          </div>
        </section>
      </main>

      {authModals}
    </div>
  );
}
