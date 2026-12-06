import { supabase } from './supabase';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface UpdateAccountEmailResponse {
  email: string;
  previousEmail?: string;
  role?: string;
}

export function normalizeEmailInput(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidAccountEmail(raw: string): boolean {
  const email = normalizeEmailInput(raw);
  return Boolean(email) && email.length <= 320 && EMAIL_RE.test(email) && !/[\r\n\t]/.test(email);
}

export async function refreshAccountSession(): Promise<void> {
  // Server-side Admin API updates auth.users.email directly; refresh the session
  // immediately so AuthContext, AppHeader, and settings pages reflect the new email.
  try {
    await Promise.race([
      supabase.auth.refreshSession(),
      new Promise<void>((resolve) => { setTimeout(resolve, 5000); }),
    ]);
  } catch {
    // Non-blocking: server update is already persisted.
  }
}

/** Update the signed-in user's account Email / Gmail across any role. */
export async function updateAccountEmail(newEmail: string): Promise<UpdateAccountEmailResponse> {
  const cleanEmail = normalizeEmailInput(newEmail);
  if (!isValidAccountEmail(cleanEmail)) {
    throw new Error('Pakilagay ang wastong Email o Gmail address (hal. pangalan@gmail.com).');
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('Kailangan ng internet connection para mapalitan ang iyong Email / Gmail.');
  }

  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) {
    throw new Error('Mag-sign in muli upang mapalitan ang iyong Email / Gmail.');
  }

  const response = await fetch('/api/user/email', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ email: cleanEmail }),
  });

  const json = await response.json().catch(() => ({})) as {
    ok?: boolean;
    email?: string;
    previousEmail?: string;
    role?: string;
    error?: string;
  };

  if (!response.ok || !json.email) {
    throw new Error(json.error || 'Hindi na-update ang Email / Gmail. Subukan muli.');
  }

  await refreshAccountSession();
  return {
    email: String(json.email),
    previousEmail: typeof json.previousEmail === 'string' ? json.previousEmail : undefined,
    role: typeof json.role === 'string' ? json.role : undefined,
  };
}
