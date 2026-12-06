import type { SupabaseClient } from '@supabase/supabase-js';
import { recordSecurityAlertEvent } from './emailNotifications';
import { buildAuthEmailTemplate, DEFAULT_APP_ORIGIN, dispatchEmail } from './sender';

export type AccountRole = 'farm_manager' | 'system_admin' | 'super_admin';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function getReservedAdminEmailSets(env: NodeJS.ProcessEnv = process.env): {
  superAdminEmails: Set<string>;
  systemAdminEmails: Set<string>;
} {
  const superAdminEmails = new Set(
    [
      'marlonaberte00@gmail.com',
      ...(env.SUPER_ADMIN_EMAILS || '').split(','),
      ...(env.VITE_SUPER_ADMIN_EMAILS || '').split(','),
    ]
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  );

  const systemAdminEmails = new Set(
    [
      ...(env.ADMIN_EMAIL || '').split(','),
      ...(env.ADMIN_EMAILS || '').split(','),
      ...(env.VITE_ADMIN_EMAIL || '').split(','),
    ]
      .map((value) => value.trim().toLowerCase())
      .filter(Boolean),
  );

  return { superAdminEmails, systemAdminEmails };
}

export function normalizeEmailAddress(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim().toLowerCase() : '';
}

export function isValidEmailAddress(email: string): boolean {
  return Boolean(email) && email.length <= 320 && EMAIL_RE.test(email) && !/[\r\n\t]/.test(email);
}

export function resolveEffectiveAccountRole(
  currentEmail: string,
  profileRole?: string | null,
  env: NodeJS.ProcessEnv = process.env,
): AccountRole {
  const { superAdminEmails, systemAdminEmails } = getReservedAdminEmailSets(env);
  const emailLower = normalizeEmailAddress(currentEmail);

  if (superAdminEmails.has(emailLower) || profileRole === 'super_admin') {
    return 'super_admin';
  }
  if (profileRole === 'system_admin' || systemAdminEmails.has(emailLower)) {
    return 'system_admin';
  }
  return 'farm_manager';
}

export interface UpdateAccountEmailParams {
  adminClient: SupabaseClient;
  targetUserId: string;
  newEmail: unknown;
  actorUserId?: string;
  allowInactiveTarget?: boolean;
  env?: NodeJS.ProcessEnv;
  sendNotificationEmail?: boolean;
}

export type UpdateAccountEmailResult =
  | { ok: true; email: string; previousEmail: string; role: AccountRole }
  | { ok: false; status: 400 | 403 | 404 | 409 | 500 | 503; error: string };

async function isEmailTakenByAnotherUser(
  adminClient: SupabaseClient,
  cleanNewEmail: string,
  targetUserId: string,
): Promise<boolean> {
  try {
    const { data: profileHits } = await adminClient
      .from('profiles')
      .select('id, email')
      .ilike('email', cleanNewEmail)
      .limit(10);

    if (
      Array.isArray(profileHits)
      && profileHits.some(
        (row: any) =>
          row?.id
          && row.id !== targetUserId
          && normalizeEmailAddress(row.email) === cleanNewEmail,
      )
    ) {
      return true;
    }
  } catch {
    // Fall back to Auth Admin lookup below.
  }

  try {
    for (let page = 1; page <= 20; page += 1) {
      const { data, error } = await adminClient.auth.admin.listUsers({ page, perPage: 1000 });
      if (error || !data?.users?.length) break;
      const conflict = data.users.find(
        (u: any) => u?.id !== targetUserId && normalizeEmailAddress(u?.email) === cleanNewEmail,
      );
      if (conflict) return true;
      if (data.users.length < 1000) break;
    }
  } catch {
    // Supabase Auth Admin updateUserById also enforces email uniqueness.
  }

  return false;
}

export async function updateAccountEmail(
  params: UpdateAccountEmailParams,
): Promise<UpdateAccountEmailResult> {
  const {
    adminClient,
    targetUserId,
    newEmail,
    actorUserId = targetUserId,
    allowInactiveTarget = false,
    env = process.env,
    sendNotificationEmail = true,
  } = params;

  const cleanNewEmail = normalizeEmailAddress(newEmail);
  if (!isValidEmailAddress(cleanNewEmail)) {
    return {
      ok: false,
      status: 400,
      error: 'Pakilagay ang wastong Email o Gmail address (hal. pangalan@gmail.com).',
    };
  }

  const { data: userRes, error: getUserErr } = await adminClient.auth.admin.getUserById(targetUserId);
  const targetAuthUser = userRes?.user;
  if (getUserErr || !targetAuthUser) {
    return {
      ok: false,
      status: 404,
      error: 'Hindi makita ang user account.',
    };
  }

  const { data: profileRow, error: profileErr } = await adminClient
    .from('profiles')
    .select('id, role, full_name, is_active, email')
    .eq('id', targetUserId)
    .maybeSingle();

  if (profileErr) {
    return {
      ok: false,
      status: 500,
      error: 'Hindi mabasa ang profile ng account sa database.',
    };
  }

  if (!allowInactiveTarget && profileRow?.is_active === false) {
    return {
      ok: false,
      status: 403,
      error: 'Hindi aktibo ang account na ito kaya hindi mapalitan ang email.',
    };
  }

  const previousEmail = normalizeEmailAddress(targetAuthUser.email || profileRow?.email || '');
  if (previousEmail && previousEmail === cleanNewEmail) {
    return {
      ok: false,
      status: 400,
      error: 'Ito na ang kasalukuyang nakarehistrong email ng account.',
    };
  }

  const effectiveRole = resolveEffectiveAccountRole(previousEmail, profileRow?.role, env);
  const { superAdminEmails, systemAdminEmails } = getReservedAdminEmailSets(env);

  // Prevent non-admin accounts from claiming reserved admin allowlist emails.
  if (
    effectiveRole === 'farm_manager'
    && (superAdminEmails.has(cleanNewEmail) || systemAdminEmails.has(cleanNewEmail))
  ) {
    return {
      ok: false,
      status: 403,
      error: 'Hindi maaaring gamitin ang nakalaang administrator email address.',
    };
  }

  const taken = await isEmailTakenByAnotherUser(adminClient, cleanNewEmail, targetUserId);
  if (taken) {
    return {
      ok: false,
      status: 409,
      error: 'May ibang account nang gumagamit ng email/Gmail na ito.',
    };
  }

  const existingAppMeta =
    targetAuthUser.app_metadata && typeof targetAuthUser.app_metadata === 'object'
      ? { ...(targetAuthUser.app_metadata as Record<string, unknown>) }
      : {};

  // Clear any Google `sub` tied to the previous email so Google Sign-In with the
  // new Gmail re-links cleanly without triggering a Google sub mismatch error.
  delete existingAppMeta.google_sub;
  if (Array.isArray(existingAppMeta.providers)) {
    const filtered = existingAppMeta.providers.filter((p) => p !== 'google');
    existingAppMeta.providers = filtered.length > 0 ? filtered : ['email'];
  }
  if (existingAppMeta.provider === 'google') {
    existingAppMeta.provider = 'email';
  }

  const { error: authUpdateErr } = await adminClient.auth.admin.updateUserById(targetUserId, {
    email: cleanNewEmail,
    email_confirm: true,
    app_metadata: existingAppMeta,
  });

  if (authUpdateErr) {
    const msg = String(authUpdateErr.message || '').toLowerCase();
    if (msg.includes('already') || msg.includes('registered') || msg.includes('exists') || msg.includes('duplicate')) {
      return {
        ok: false,
        status: 409,
        error: 'May ibang account nang gumagamit ng email/Gmail na ito.',
      };
    }
    return {
      ok: false,
      status: 400,
      error: authUpdateErr.message || 'Hindi ma-update ang email sa authentication server.',
    };
  }

  const nowIso = new Date().toISOString();
  const resolvedFullName =
    profileRow?.full_name
    ?? (typeof targetAuthUser.user_metadata?.full_name === 'string' ? targetAuthUser.user_metadata.full_name : null);

  const { error: profileUpsertErr } = await adminClient.from('profiles').upsert(
    {
      id: targetUserId,
      email: cleanNewEmail,
      role: effectiveRole,
      full_name: resolvedFullName,
      is_active: profileRow?.is_active ?? true,
      updated_at: nowIso,
    },
    { onConflict: 'id' },
  );

  if (profileUpsertErr) {
    return {
      ok: false,
      status: 500,
      error: 'Na-update ang auth email ngunit hindi na-sync ang profile record.',
    };
  }

  // Keep notification recipient in sync if it was pointing to the old account email.
  try {
    const { data: prefRow } = await adminClient
      .from('notification_preferences')
      .select('notification_email')
      .eq('user_id', targetUserId)
      .maybeSingle();

    if (prefRow) {
      const currentNotifEmail = normalizeEmailAddress((prefRow as { notification_email?: string | null }).notification_email);
      if (!currentNotifEmail || currentNotifEmail === previousEmail) {
        await adminClient
          .from('notification_preferences')
          .update({
            notification_email: cleanNewEmail,
            pending_notification_email: null,
            notification_email_verified: true,
            notification_email_verified_at: nowIso,
            updated_at: nowIso,
          })
          .eq('user_id', targetUserId);
      }
    }
  } catch {
    // Non-fatal notification preference sync
  }

  void recordSecurityAlertEvent({
    userId: targetUserId,
    action: 'email_updated',
    details: actorUserId === targetUserId
      ? `Pinalitan ang account email mula ${previousEmail || 'dating email'} papuntang ${cleanNewEmail}.`
      : `Pinalitan ng administrator ang account email mula ${previousEmail || 'dating email'} papuntang ${cleanNewEmail}.`,
  }).catch(() => {});

  if (sendNotificationEmail) {
    const appOrigin = (env.APP_URL || env.VITE_APP_URL || DEFAULT_APP_ORIGIN).trim().replace(/\/+$/, '');
    const tpl = buildAuthEmailTemplate({
      badge: 'ACCOUNT EMAIL UPDATED',
      title: 'Na-update ang Iyong AlpasFarm Email',
      greeting: resolvedFullName ? `Kumusta, ${resolvedFullName}!` : 'Magandang araw!',
      intro:
        `Ang nakarehistrong email / Gmail para sa iyong AlpasFarm account ay matagumpay na na-update sa ${cleanNewEmail}. Magagamit mo na ito sa pag-login, password reset, at pagtanggap ng mga paalala.`,
      accountEmail: cleanNewEmail,
      actionUrl: `${appOrigin}/login`,
      actionLabel: 'Buksan ang AlpasFarm',
      securityNote:
        'Kung hindi ikaw ang gumawa ng pagbabagong ito, makipag-ugnayan agad sa administrator at palitan ang iyong password.',
    });
    void dispatchEmail(
      cleanNewEmail,
      'ALPASFARM - Na-update ang Iyong Account Email',
      tpl.html,
      tpl.text,
    ).catch(() => {});
  }

  return {
    ok: true,
    email: cleanNewEmail,
    previousEmail,
    role: effectiveRole,
  };
}
