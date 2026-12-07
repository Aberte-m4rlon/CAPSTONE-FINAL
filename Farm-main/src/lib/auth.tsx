import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { Session, User } from '@supabase/supabase-js';
import { supabase, supabaseEndpoints } from './supabase';
import { buildOAuthRedirectUrl } from './supabaseConfig';
import {
  consumeGoogleBridgeSession,
  logoutGoogleBridgeSession,
  startDirectGoogleOAuth,
} from './googleAuthClient';
import { isSupabaseAuthUserId } from './supabaseIdentity';
import { recordAuthenticationActivity } from './authActivity';
import { clearOfflineUserData, setOfflineActiveUser } from './offlineStore';

const OFFLINE_PROFILE_PREFIX = 'alpasfarm_offline_profile:';

function readCachedProfile(userId: string): UserProfile | null {
  if (typeof window === 'undefined' || !userId) return null;
  try {
    const raw = window.localStorage.getItem(`${OFFLINE_PROFILE_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    return parsed && parsed.id === userId ? parsed : null;
  } catch {
    return null;
  }
}

function writeCachedProfile(profile: UserProfile): void {
  if (typeof window === 'undefined' || !profile?.id) return;
  try {
    window.localStorage.setItem(`${OFFLINE_PROFILE_PREFIX}${profile.id}`, JSON.stringify(profile));
  } catch {
    // Ignore storage quota errors
  }
}

function clearCachedProfile(userId?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (userId) {
      window.localStorage.removeItem(`${OFFLINE_PROFILE_PREFIX}${userId}`);
    }
  } catch {
    // Ignore storage errors
  }
}

function readPersistedSupabaseSessionOffline(): Session | null {
  if (typeof window === 'undefined' || navigator.onLine !== false) return null;
  try {
    const raw = window.localStorage.getItem(supabaseEndpoints.storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session & { currentSession?: Session };
    const candidate = parsed?.user ? parsed : parsed?.currentSession;
    return candidate?.user && candidate?.access_token ? candidate : null;
  } catch {
    return null;
  }
}

// ─── Role definitions ─────────────────────────────────────────────────────────
export type UserRole = 'super_admin' | 'system_admin' | 'farm_manager';

/** Human-readable label for a role (Super Admin and System Admin are unified as Admin) */
export function getRoleLabel(role: UserRole | null): string {
  if (role === 'super_admin' || role === 'system_admin') return 'Admin';
  return 'Farm Manager';
}

/** Default landing route after sign-in */
export function defaultRouteForRole(role: UserRole | null): string {
  if (role === 'super_admin' || role === 'system_admin') return '/admin';
  return '/dashboard';
}

/** Whether a role can access a given route */
export function canAccessRoute(role: UserRole | null, route: string): boolean {
  if (!role) return false;
  if (role === 'super_admin' || role === 'system_admin') {
    return route.startsWith('/admin') || route === '/super-admin';
  }
  return !route.startsWith('/admin') && route !== '/super-admin';
}

/** Check if a role is an administrative role */
export function isAdminRole(role: UserRole | null): boolean {
  return role === 'super_admin' || role === 'system_admin';
}

/** Check if a role can manage users */
export function canManageUsers(role: UserRole | null): boolean {
  return isAdminRole(role);
}

/** Role hierarchy — higher number = more authority */
export const ROLE_RANK: Record<UserRole, number> = {
  farm_manager: 1,
  system_admin: 2,
  super_admin: 2,
};

/** Assignable roles (Super Admin and System Admin unified into one Admin role) */
export const ALL_ROLES: { value: UserRole; label: string }[] = [
  { value: 'farm_manager', label: 'Farm Manager' },
  { value: 'super_admin', label: 'Admin' },
];

export interface UserProfile {
  id: string;
  role: UserRole;
  full_name: string | null;
  phone?: string | null;
  is_active: boolean;
}

const envAdminEmails = String(import.meta.env.VITE_ADMIN_EMAIL || '')
  .split(',')
  .map((value) => value.trim().toLowerCase())
  .filter(Boolean);
const envSuperAdminEmails = String(import.meta.env.VITE_SUPER_ADMIN_EMAILS || '')
  .split(',')
  .map((value) => value.trim().toLowerCase())
  .filter(Boolean);

export const ADMIN_EMAILS_FALLBACK: string[] = Array.from(new Set(['admin@alpasfarm.com', ...envAdminEmails]));
/** These emails get super_admin when no profiles row exists */
export const SUPER_ADMIN_EMAILS_FALLBACK: string[] = Array.from(new Set(['admin@alpasfarm.com', ...envSuperAdminEmails]));

export interface SignUpOptions {
  email: string;
  password: string;
  fullName: string;
  farmName?: string;
  farmLocation?: string;
}

export interface PhoneSignUpOptions {
  phone: string;
  fullName: string;
  farmName: string;
  farmLocation: string;
}

interface AuthContextValue {
  session: Session | null;
  user: User | null;
  profile: UserProfile | null;
  role: UserRole | null;
  loading: boolean;
  isPasswordRecovery: boolean;
  clearPasswordRecovery: () => void;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signInWithEmailOtp: (email: string) => Promise<{ error: string | null; message?: string }>;
  signUp: (opts: SignUpOptions) => Promise<{ error: string | null; needsConfirmation: boolean }>;
  verifyEmailOtp: (email: string, token: string, extraData?: { fullName?: string; farmName?: string }) => Promise<{ error: string | null }>;
  resendVerificationCode: (email: string) => Promise<{ error: string | null; message?: string }>;
  resetPassword: (email: string) => Promise<{ error: string | null; message?: string }>;
  // ── SMS / Phone Auth Methods ──
  signInWithPhoneOtp: (phone: string) => Promise<{ error: string | null; message?: string }>;
  signUpWithPhoneOtp: (opts: PhoneSignUpOptions) => Promise<{ error: string | null; message?: string }>;
  verifyPhoneOtp: (phone: string, token: string, extraData?: { fullName?: string; farmName?: string; farmLocation?: string }) => Promise<{ error: string | null }>;
  resendPhoneOtp: (phone: string) => Promise<{ error: string | null; message?: string }>;
  signInWithGoogle: () => Promise<{ error: string | null }>;
  consumeGoogleOAuthSession: () => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

// ─── Provider ─────────────────────────────────────────────────────────────────
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [isPasswordRecovery, setIsPasswordRecovery] = useState(false);

  /**
   * Fetch the profile row. Falls back gracefully if the table doesn't exist.
   * Email-based fallback always wins for SUPER_ADMIN_EMAILS_FALLBACK so the
   * super-admin account works even before the DB migration is run.
   */
  const fetchProfile = async (userId: string, userEmail?: string | null): Promise<UserProfile> => {
    const emailLower = userEmail?.trim().toLowerCase() ?? '';
    const isSuperAdminEmail = !!emailLower && SUPER_ADMIN_EMAILS_FALLBACK.includes(emailLower);
    const isSystemAdminEmail = !!emailLower && ADMIN_EMAILS_FALLBACK.includes(emailLower) && !isSuperAdminEmail;

    // Configured admin emails resolve cleanly even before DB profile sync
    const fallbackRole: UserRole = isSuperAdminEmail
      ? 'super_admin'
      : isSystemAdminEmail
        ? 'system_admin'
        : 'farm_manager';

    // Firebase UIDs are opaque strings, not Supabase auth.users UUIDs.
    // Try email-based profile lookup so promoted system_admin / super_admin users
    // signed in through Firebase still receive their assigned role.
    if (!isSupabaseAuthUserId(userId)) {
      if (emailLower) {
        try {
          const { data: emailProfile } = await supabase
            .from('profiles')
            .select('id, role, full_name, is_active')
            .ilike('email', emailLower)
            .maybeSingle();
          if (emailProfile) {
            const resolvedEmailRole: UserRole = isSuperAdminEmail
              ? 'super_admin'
              : (emailProfile.role as UserRole) || fallbackRole;
            return { ...(emailProfile as UserProfile), role: resolvedEmailRole };
          }
        } catch {
          // Ignore and return email fallback below
        }
      }
      return { id: userId, role: fallbackRole, full_name: null, is_active: true };
    }

    const cachedProfile = readCachedProfile(userId);
    if (typeof navigator !== 'undefined' && navigator.onLine === false && cachedProfile) {
      return cachedProfile;
    }

    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('id, role, full_name, is_active')
        .eq('id', userId)
        .maybeSingle();

      // Table doesn't exist or any DB error → prefer cached verified profile, else email fallback
      if (error) {
        return cachedProfile ?? { id: userId, role: fallbackRole, full_name: null, is_active: true };
      }

      if (!data) {
        // No row yet → try to insert a default profile row
        try {
          const { data: inserted } = await supabase
            .from('profiles')
            .insert({ id: userId, role: fallbackRole, full_name: null, is_active: true })
            .select('id, role, full_name, is_active')
            .maybeSingle();
          if (inserted) {
            writeCachedProfile(inserted as UserProfile);
            return inserted as UserProfile;
          }
        } catch {
          // Insert failed (table may not exist) — fall through to fallback
        }
        return cachedProfile ?? { id: userId, role: fallbackRole, full_name: null, is_active: true };
      }

      // Row exists in DB — enforce super_admin for configured super-admin emails
      // and honour explicit profiles.role ('system_admin' / 'super_admin') otherwise.
      const resolvedRole: UserRole = isSuperAdminEmail && data.role !== 'super_admin'
        ? 'super_admin'
        : isSystemAdminEmail && data.role === 'farm_manager'
          ? 'system_admin'
          : (data.role as UserRole);

      const resolved: UserProfile = { ...(data as UserProfile), role: resolvedRole };
      writeCachedProfile(resolved);
      return resolved;
    } catch {
      return cachedProfile ?? { id: userId, role: fallbackRole, full_name: null, is_active: true };
    }
  };

  // ── Bootstrap: restore session on mount ─────────────────────────────────────
  useEffect(() => {
    let mounted = true;

    // Clear any stale legacy phone session key (SMS/Phone auth is disabled).
    try {
      localStorage.removeItem('alpas_phone_user');
    } catch {
      // ignore storage errors
    }

    let lastRecordedToken: string | null = null;

    // 3b. Handle AlpasFarm email verification / password recovery links (?token_hash=...&type=...)
    let pendingOtpPromise: Promise<void> | null = null;
    if (typeof window !== 'undefined') {
      const searchParams = new URLSearchParams(window.location.search);
      const tokenHash = searchParams.get('token_hash');
      const linkType = searchParams.get('type');
      if (tokenHash && (linkType === 'recovery' || linkType === 'signup' || linkType === 'magiclink' || linkType === 'email')) {
        pendingOtpPromise = supabase.auth
          .verifyOtp({
            token_hash: tokenHash,
            type: linkType as 'recovery' | 'signup' | 'magiclink' | 'email',
          })
          .then(async ({ data, error }) => {
            if (!mounted) return;
            if (!error && data?.user) {
              const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
              window.history.replaceState({}, document.title, cleanUrl);
              if (linkType === 'recovery') {
                setIsPasswordRecovery(true);
              }
              setOfflineActiveUser(data.user.id);
              const p = await fetchProfile(data.user.id, data.user.email);
              if (!mounted) return;
              if (p && p.is_active === false) {
                await supabase.auth.signOut();
                setOfflineActiveUser(null);
                setProfile(null);
                setSession(null);
                return;
              }
              setProfile(p);
              if (data.session) setSession(data.session);
            } else if (error) {
              const errMsg = encodeURIComponent(
                error.message || 'Nag-expire o hindi wasto ang verification link. Humiling ng bago.',
              );
              const cleanUrl = `${window.location.pathname}?error_description=${errMsg}${window.location.hash || ''}`;
              window.history.replaceState({}, document.title, cleanUrl);
            }
          })
          .catch(() => {});
      }
    }

    // 4. Supabase session listener (for OAuth, email recovery, and persisted sessions)
    const applySession = async (sess: Session | null) => {
      if (!mounted) return;
      if (sess?.user) {
        setOfflineActiveUser(sess.user.id);
        const p = await fetchProfile(sess.user.id, sess.user.email);
        if (!mounted) return;
        if (p && p.is_active === false) {
          await supabase.auth.signOut().catch(() => {});
          setOfflineActiveUser(null);
          setProfile(null);
          setSession(null);
          if (mounted) setLoading(false);
          return;
        }
        setProfile(p);
        setSession(sess);
      } else if (sess) {
        setSession(sess);
      } else {
        setOfflineActiveUser(null);
      }
      if (mounted) setLoading(false);
    };

    Promise.resolve(pendingOtpPromise)
      .then(() => supabase.auth.getSession())
      .then(async ({ data }) => {
        const sess = data.session ?? readPersistedSupabaseSessionOffline();
        await applySession(sess);
      })
      .catch(async () => {
        const offlineSess = readPersistedSupabaseSessionOffline();
        if (offlineSess) {
          await applySession(offlineSess);
        } else if (mounted) {
          setLoading(false);
        }
      });

    const { data: sub } = supabase.auth.onAuthStateChange(async (event, newSession) => {
      if (!mounted) return;
      if (event === 'PASSWORD_RECOVERY') {
        setIsPasswordRecovery(true);
      } else if (event === 'USER_UPDATED' || event === 'SIGNED_OUT') {
        setIsPasswordRecovery(false);
      }
      if (newSession) {
        if (newSession.user) {
          setOfflineActiveUser(newSession.user.id);
          const p = await fetchProfile(newSession.user.id, newSession.user.email);
          if (!mounted) return;
          if (p && p.is_active === false) {
            await supabase.auth.signOut().catch(() => {});
            setOfflineActiveUser(null);
            setProfile(null);
            setSession(null);
            setLoading(false);
            return;
          }
          setProfile(p);
        }
        if (
          event === 'SIGNED_IN'
          && newSession.access_token
          && newSession.access_token !== lastRecordedToken
        ) {
          lastRecordedToken = newSession.access_token;
          if (typeof navigator === 'undefined' || navigator.onLine !== false) {
            void recordAuthenticationActivity(newSession.access_token, 'login');
          }
        }
        setSession(newSession);
        setLoading(false);
      } else {
        // When offline, ignore failed background token refresh null events unless explicit SIGNED_OUT
        if (event !== 'SIGNED_OUT' && typeof navigator !== 'undefined' && navigator.onLine === false) {
          const offlineSess = readPersistedSupabaseSessionOffline();
          if (offlineSess) {
            await applySession(offlineSess);
            return;
          }
        }
        lastRecordedToken = null;
        setOfflineActiveUser(null);
        setProfile(null);
        setSession(null);
        setLoading(false);
      }
    });

    return () => {
      mounted = false;
      sub.subscription.unsubscribe();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Sign up with Email (AlpasFarm Resend Emailer only — no Firebase/Supabase emailer) ──
  const signUp = async (opts: SignUpOptions): Promise<{ error: string | null; needsConfirmation: boolean }> => {
    const email = opts.email.trim().toLowerCase();
    const password = opts.password.trim();
    const fullName = opts.fullName.trim();
    const farmName = opts.farmName?.trim() || (fullName ? `${fullName}'s Farm` : 'My Farm');

    if (!email || !password || !fullName) {
      return { error: 'Pakilagay ang lahat ng kinakailangang impormasyon.', needsConfirmation: false };
    }

    if (password.length < 8) {
      return { error: 'Ang password ay dapat may sapat na haba (hindi bababa sa 8 karakter).', needsConfirmation: false };
    }

    try {
      const apiRes = await fetch('/api/auth/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'signup',
          email,
          password,
          fullName,
          farmName,
        }),
      });
      const apiData = await apiRes.json().catch(() => ({}));

      if (apiRes.ok && apiData?.success) {
        return { error: null, needsConfirmation: true };
      }

      if (apiRes.status === 409) {
        return {
          error: apiData?.error || 'May gumagamit na ng email na ito. Mangyaring mag-sign in.',
          needsConfirmation: false,
        };
      }

      return {
        error: apiData?.error || 'Hindi makagawa ng account sa ngayon. Pakisubukang muli mamaya.',
        needsConfirmation: false,
      };
    } catch {
      return {
        error: 'Hindi makagawa ng account sa ngayon. Pakisubukang muli mamaya.',
        needsConfirmation: false,
      };
    }
  };

  // ── Sign in with Email + Password (Supabase Auth session) ────────────
  const signIn = async (email: string, password: string): Promise<{ error: string | null }> => {
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedPassword = password.trim();

    if (!trimmedEmail || !trimmedPassword) {
      return { error: '❌ Hindi tama ang email o password.' };
    }

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: trimmedEmail,
        password: trimmedPassword,
      });

      if (error) {
        const msg = error.message?.toLowerCase() ?? '';
        if (msg.includes('not confirmed') || msg.includes('email_not_confirmed')) {
          return { error: 'Pakikumpirma muna ang iyong email address bago mag-sign in.' };
        }
        if (
          msg.includes('invalid') ||
          msg.includes('credentials') ||
          msg.includes('password') ||
          msg.includes('not found') ||
          msg.includes('email')
        ) {
          return { error: '❌ Hindi tama ang email o password.' };
        }
        return { error: '❌ Hindi tama ang email o password.' };
      }

      if (!data.user) {
        return { error: '❌ Hindi tama ang email o password.' };
      }

      const p = await fetchProfile(data.user.id, data.user.email);

      if (!p.is_active) {
        await supabase.auth.signOut();
        setSession(null);
        setProfile(null);
        return {
          error: '❌ Hindi aktibo ang iyong account. Makipag-ugnayan sa administrator.',
        };
      }

      setProfile(p);
      return { error: null };
    } catch {
      return { error: 'Hindi makakonekta sa authentication server. Pakisubukang muli mamaya.' };
    }
  };

  // ── Sign in with Email OTP (Disabled — use Resend verification or Password) ─
  const signInWithEmailOtp = async (email: string): Promise<{ error: string | null; message?: string }> => {
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail) return { error: 'Pakilagay ang iyong email address.' };
    return resendVerificationCode(trimmedEmail);
  };

  // ── Verify Email OTP / Code (Handled via ?token_hash=... link) ──────────────
  const verifyEmailOtp = async (
    email: string,
    token: string,
  ): Promise<{ error: string | null }> => {
    const trimmedEmail = email.trim().toLowerCase();
    const trimmedToken = token.trim();
    if (!trimmedEmail) return { error: 'Email address is required.' };
    if (!trimmedToken) return { error: 'Pakibuksan ang verification link na ipinadala sa iyong email.' };
    return { error: 'Pakibuksan ang verification link na ipinadala sa iyong email.' };
  };

  // ── Resend Email Verification Code (Resend via /api/auth/email only) ────────
  const resendVerificationCode = async (email: string): Promise<{ error: string | null; message?: string }> => {
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail) return { error: 'Pakilagay ang iyong email address.' };

    try {
      const apiRes = await fetch('/api/auth/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resend-verification', email: trimmedEmail }),
      });
      const apiData = await apiRes.json().catch(() => ({}));
      if (apiRes.ok && apiData?.success) {
        return { error: null, message: apiData.message || `Muling ipinadala ang verification link sa ${trimmedEmail}.` };
      }
      return { error: apiData?.error || 'Hindi maipadala muli ang verification link. Pakisubukang muli mamaya.' };
    } catch (err: any) {
      return { error: err?.message || 'Network error habang muling nagpapadala ng verification link.' };
    }
  };

  // ── Phone OTP stubs (Firebase Phone Auth removed) ───────────────────────────
  const signInWithPhoneOtp = async (): Promise<{ error: string | null; message?: string }> => ({
    error: 'Hindi na aktibo ang SMS OTP. Gamitin ang email sign-in o Google.',
  });

  const signUpWithPhoneOtp = async (): Promise<{ error: string | null; message?: string }> => ({
    error: 'Hindi na aktibo ang SMS OTP. Gamitin ang email sign-up o Google.',
  });

  const verifyPhoneOtp = async (): Promise<{ error: string | null }> => ({
    error: 'Hindi na aktibo ang SMS OTP. Gamitin ang email sign-in o Google.',
  });

  const resendPhoneOtp = async (): Promise<{ error: string | null; message?: string }> => ({
    error: 'Hindi na aktibo ang SMS OTP. Gamitin ang email sign-in o Google.',
  });

  // ── Reset Password (Resend via /api/auth/email only — no Supabase/Firebase emailer) ──
  const resetPassword = async (email: string): Promise<{ error: string | null; message?: string }> => {
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail) {
      return { error: 'Pakilagay ang iyong email address.' };
    }
    const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRe.test(trimmedEmail)) {
      return { error: 'Pakilagay ang wastong email address.' };
    }

    try {
      const apiRes = await fetch('/api/auth/email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reset-password', email: trimmedEmail }),
      });
      const apiData = await apiRes.json().catch(() => ({}));
      if (apiRes.ok && apiData?.success) {
        return {
          error: null,
          message: apiData.message || 'Ipinadala na ang link sa pag-reset ng password sa iyong email kung ito ay nakarehistro.',
        };
      }
      return {
        error: apiData?.error || 'Hindi maipadala ang password reset email sa ngayon.',
      };
    } catch {
      return {
        error: 'Network error habang nagpapadala ng password reset email.',
      };
    }
  };

  // ── Consume single-use HTTP-only Google OAuth session cookie after callback ──
  const consumeGoogleOAuthSession = async (): Promise<{ error: string | null }> => {
    try {
      const result = await consumeGoogleBridgeSession();
      if (result.error || !result.session) {
        return { error: result.error || 'Hindi na-verify ang Google session.' };
      }

      const { data, error } = await supabase.auth.setSession({
        access_token: result.session.access_token,
        refresh_token: result.session.refresh_token,
      });
      if (error || !data.session?.user) {
        return { error: error?.message || 'Hindi mabuo ang application session pagkatapos ng Google Sign-In.' };
      }

      const p = await fetchProfile(data.session.user.id, data.session.user.email);
      if (!p.is_active) {
        await supabase.auth.signOut();
        await logoutGoogleBridgeSession();
        return { error: 'Hindi aktibo ang iyong account. Makipag-ugnayan sa administrator.' };
      }
      setProfile(p);
      setSession(data.session);
      return { error: null };
    } catch (err: any) {
      return { error: err?.message || 'Nabigo ang pag-complete ng Google Sign-In.' };
    }
  };

  // ── Direct Google OAuth 2.0 (Free, no Supabase Google provider) ─────────────
  const signInWithGoogle = async (): Promise<{ error: string | null }> => {
    try {
      const res = await startDirectGoogleOAuth();
      if (res.redirected) return { error: null };
      if (res.error || !res.session) {
        return { error: res.error || 'Nabigo ang Google sign-in.' };
      }

      const { data, error } = await supabase.auth.setSession({
        access_token: res.session.access_token,
        refresh_token: res.session.refresh_token,
      });
      if (error || !data.session?.user) {
        return { error: error?.message || 'Hindi mabuo ang session pagkatapos ng Google Sign-In.' };
      }

      const p = await fetchProfile(data.session.user.id, data.session.user.email);
      if (!p.is_active) {
        await supabase.auth.signOut();
        await logoutGoogleBridgeSession();
        return { error: 'Hindi aktibo ang iyong account. Makipag-ugnayan sa administrator.' };
      }
      setProfile(p);
      setSession(data.session);
      return { error: null };
    } catch (err: any) {
      return { error: err?.message || 'Nabigo ang Google sign-in.' };
    }
  };

  // ── Sign out ─────────────────────────────────────────────────────────────────
  const signOut = async () => {
    const token = session?.access_token;
    const currentUserId = session?.user?.id ?? profile?.id ?? null;
    if (token && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      await recordAuthenticationActivity(token, 'logout');
    }
    localStorage.removeItem('alpas_phone_user');
    clearCachedProfile(currentUserId);
    await clearOfflineUserData(currentUserId);
    setIsPasswordRecovery(false);
    setProfile(null);
    setSession(null);
    await logoutGoogleBridgeSession();
    try {
      await supabase.auth.signOut();
    } catch {
      // Local state already cleared
    }
  };

  return (
    <AuthContext.Provider
      value={{
        session,
        user: session?.user ?? null,
        profile,
        role: profile?.role ?? null,
        loading,
        isPasswordRecovery,
        clearPasswordRecovery: () => setIsPasswordRecovery(false),
        signIn,
        signInWithEmailOtp,
        signUp,
        verifyEmailOtp,
        resendVerificationCode,
        resetPassword,
        signInWithPhoneOtp,
        signUpWithPhoneOtp,
        verifyPhoneOtp,
        resendPhoneOtp,
        signInWithGoogle,
        consumeGoogleOAuthSession,
        signOut,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

// ─── Hook ─────────────────────────────────────────────────────────────────────
export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
