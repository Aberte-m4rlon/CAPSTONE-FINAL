import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { checkRateLimit } from './rateLimit';
import { getSupabaseServiceRole } from './supabaseServer';
import {
  buildEmailTemplate,
  DEFAULT_APP_ORIGIN,
  DEFAULT_MAIL_FROM_ADDRESS,
  DEFAULT_MAIL_FROM_NAME,
  dispatchEmail,
  type DispatchResult,
} from './sender';
import { dispatchWebPushToUser } from './webPush';

export type EmailCategoryKey =
  | 'health'
  | 'medication'
  | 'vaccination'
  | 'monitoring'
  | 'inventory'
  | 'breeding'
  | 'sales'
  | 'security'
  | 'system';

export type NormalizedSeverity = 'info' | 'normal' | 'warning' | 'critical';
export type EmailFrequency = 'immediate' | 'hourly_digest' | 'daily_digest';
export type MinSeveritySetting = 'all' | 'normal' | 'warning' | 'critical';
export type CriticalPolicy = 'always_notify' | 'respect_preferences';

export interface NotificationPreferenceRecord {
  user_id?: string;
  email_enabled: boolean;
  notification_email?: string | null;
  pending_notification_email?: string | null;
  notification_email_verified: boolean;
  notification_email_verified_at?: string | null;
  min_email_severity: MinSeveritySetting;
  email_frequency: EmailFrequency;
  health_email: boolean;
  medication_email: boolean;
  vaccination_email: boolean;
  monitoring_email: boolean;
  inventory_email: boolean;
  breeding_email: boolean;
  sales_email: boolean;
  security_email: boolean;
  system_email: boolean;
  critical_bypass: boolean;
  security_critical_policy: CriticalPolicy;
  system_critical_policy: CriticalPolicy;
  [key: string]: unknown;
}

export const DEFAULT_EMAIL_PREFERENCES: NotificationPreferenceRecord = {
  email_enabled: true,
  notification_email: null,
  pending_notification_email: null,
  notification_email_verified: false,
  notification_email_verified_at: null,
  min_email_severity: 'all',
  email_frequency: 'immediate',
  health_email: true,
  medication_email: true,
  vaccination_email: true,
  monitoring_email: true,
  inventory_email: true,
  breeding_email: true,
  sales_email: true,
  security_email: true,
  system_email: true,
  critical_bypass: true,
  security_critical_policy: 'always_notify',
  system_critical_policy: 'always_notify',
};

const CATEGORY_TO_EMAIL_FIELD: Record<EmailCategoryKey, keyof NotificationPreferenceRecord> = {
  health: 'health_email',
  medication: 'medication_email',
  vaccination: 'vaccination_email',
  monitoring: 'monitoring_email',
  inventory: 'inventory_email',
  breeding: 'breeding_email',
  sales: 'sales_email',
  security: 'security_email',
  system: 'system_email',
};

const CATEGORY_LABELS: Record<EmailCategoryKey, string> = {
  health: 'Animal Health & AI Scanner',
  medication: 'Medication & Treatments',
  vaccination: 'Vaccination Reminders',
  monitoring: 'Livestock Monitoring & Gate',
  inventory: 'Inventory & Stock Warnings',
  breeding: 'Breeding, Births & Mortality',
  sales: 'Livestock Sales',
  security: 'Account & Security Alerts',
  system: 'System & Camera Health',
};

const SEVERITY_RANK: Record<NormalizedSeverity | 'all', number> = {
  all: 0,
  info: 0,
  normal: 1,
  warning: 2,
  critical: 3,
};

const BACKOFF_SECONDS = [60, 300, 900];
let cachedDomainCheck: { key: string; checkedAtMs: number; verified: boolean; status: string } | null = null;
const inMemoryServiceStates = new Map<string, { status: 'healthy' | 'offline'; failures: number; lastError?: string }>();

/** Strip accidental bearer tokens, passwords, or API keys before writing/emailing alerts. */
export function sanitizeNotificationText(input: string): string {
  return String(input || '')
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/=]+/gi, 'Bearer [REDACTED]')
    .replace(/re_[A-Za-z0-9_]{10,}/g, '[REDACTED_RESEND_KEY]')
    .replace(/SG\.[A-Za-z0-9\-_.]{10,}/g, '[REDACTED_SENDGRID_KEY]')
    .replace(/(password|token|secret|apikey|api_key)\s*[:=]\s*\S+/gi, '$1=[REDACTED]');
}

export function normalizeEmailCategory(rawType?: string | null, relatedType?: string | null): EmailCategoryKey {
  const combined = `${rawType || ''} ${relatedType || ''}`.toLowerCase();
  if (combined.includes('security') || combined.includes('auth')) return 'security';
  if (
    combined.includes('monitoring')
    || combined.includes('camera counting')
    || combined.includes('gate')
    || combined.includes('qr_scan')
    || combined.includes('qr code')
  ) {
    return 'monitoring';
  }
  if (combined.includes('health') || combined.includes('screening') || combined.includes('mortality')) return 'health';
  if (combined.includes('medication') || combined.includes('treat')) return 'medication';
  if (combined.includes('vaccin')) return 'vaccination';
  if (combined.includes('inventory') || combined.includes('expiry') || combined.includes('feed') || combined.includes('stock')) {
    return 'inventory';
  }
  if (combined.includes('breeding') || combined.includes('birth')) return 'breeding';
  if (combined.includes('sale')) return 'sales';
  return 'system';
}

export function normalizeSeverity(severity?: string | null, priority?: string | null): NormalizedSeverity {
  const s = `${severity || priority || 'normal'}`.trim().toLowerCase();
  if (s === 'critical' || s === 'emergency') return 'critical';
  if (s === 'warning' || s === 'high') return 'warning';
  if (s === 'info' || s === 'success') return 'info';
  return 'normal';
}

/**
 * Determines whether an alert is high-importance and should trigger external
 * Push + Email notifications (birth due today, missing animal in pen, QR code
 * scanned with phone location, or critical emergency alerts). Routine logs,
 * weight reminders, sales receipts, and low-priority notices stay in-app only.
 */
export function isImportantExternalAlert(input: {
  type?: string | null;
  relatedType?: string | null;
  eventKey?: string | null;
  severity?: string | null;
  priority?: string | null;
  title?: string | null;
  message?: string | null;
}): boolean {
  const eventKey = String(input.eventKey || '').trim().toLowerCase();
  const relatedType = String(input.relatedType || '').trim().toLowerCase();
  const category = normalizeEmailCategory(input.type, input.relatedType);
  const severity = normalizeSeverity(input.severity, input.priority);
  const text = `${input.title || ''} ${input.message || ''}`.toLowerCase();

  // 1. Public QR code scanned (always important — notifies owner with scanner phone location)
  if (eventKey.startsWith('qr_scan:') || relatedType === 'qr_scan' || /nag-scan ng qr|qr code scanned/i.test(text)) {
    return true;
  }

  // 2. Breeding due today / giving birth soon or overdue
  if (
    eventKey.startsWith('breeding_due')
    || eventKey.startsWith('alert_kidding-')
    || (category === 'breeding' && (severity === 'critical' || /manganganak|panganganak|due to give birth|birth due|kidding due/i.test(text)))
  ) {
    return true;
  }

  // 3. Missing animal in pen / gate shortage
  if (
    eventKey.startsWith('camera-count-missing')
    || eventKey.startsWith('gate-missing')
    || (category === 'monitoring' && (severity === 'critical' || /kulang|missing|nawawala|unaccounted|beripikahin/i.test(text)))
  ) {
    return true;
  }

  // 4. Scheduled tasks due TODAY (vaccinations, medications/treatments, planned breeding, stock expiring today)
  if (
    eventKey.startsWith('sched_vacc_today:')
    || eventKey.startsWith('sched_treatment_today:')
    || eventKey.startsWith('sched_breeding_today:')
    || eventKey.startsWith('sched_expiry_today:')
    || eventKey.startsWith('alert_vacc-today-')
    || eventKey.startsWith('alert_vacc-overdue-')
    || (category === 'vaccination' && (severity === 'critical' || /bakuna ngayon|naka-schedule.*bakuna|lampas na sa schedule ng bakuna|vaccination due today/i.test(text)))
    || (category === 'medication' && (severity === 'critical' || /gamot ngayon|paggamot ngayon|naka-schedule.*gamot|treatment due today/i.test(text)))
    || /naka-schedule ngayong araw|mag-eexpire ngayong araw|scheduled today|due today/i.test(text)
  ) {
    return true;
  }

  // 5. Exclude routine daily-alert chatter (weight reminders, non-today upcoming stock/vaccine reminders, sales)
  if (
    eventKey.startsWith('alert_weight-')
    || eventKey.startsWith('alert_inventory-')
    || eventKey.startsWith('alert_vacc-soon-')
    || category === 'sales'
  ) {
    return false;
  }

  // 6. Critical health / camera outage / urgent support alerts
  if (severity === 'critical') {
    return true;
  }

  return false;
}

export function isTransientDeliveryError(error?: string | null, statusCode?: number): boolean {
  if (statusCode === 429 || (typeof statusCode === 'number' && statusCode >= 500)) return true;
  const msg = String(error || '').toLowerCase();
  if (msg.includes('not configured') || msg.includes('invalid') || msg.includes('forbidden') || msg.includes('domain is not verified')) {
    return false;
  }
  return (
    msg.includes('timed out')
    || msg.includes('timeout')
    || msg.includes('econnreset')
    || msg.includes('econnrefused')
    || msg.includes('network')
    || msg.includes('fetch failed')
    || msg.includes('http 5')
    || msg.includes('http 429')
    || msg.includes('rate limit')
  );
}

/**
 * Evaluate whether an email notification should be sent now, held for digest, or skipped
 * strictly respecting user preferences and explicit critical alert policies.
 */
export function evaluateEmailDeliveryPolicy(
  prefs: Partial<NotificationPreferenceRecord> | null | undefined,
  category: EmailCategoryKey,
  severity: NormalizedSeverity,
): { allow: boolean; digestHold: boolean; reason?: string; policyApplied?: string } {
  const merged: NotificationPreferenceRecord = { ...DEFAULT_EMAIL_PREFERENCES, ...(prefs || {}) };
  const isCritical = severity === 'critical';

  // Explicit critical policies (user-visible and configurable rather than silent bypass)
  if (isCritical) {
    if (category === 'security' && merged.security_critical_policy === 'always_notify') {
      return { allow: true, digestHold: false, policyApplied: 'security_critical_policy:always_notify' };
    }
    if (category === 'system' && merged.system_critical_policy === 'always_notify') {
      return { allow: true, digestHold: false, policyApplied: 'system_critical_policy:always_notify' };
    }
    if (
      (category === 'health' || category === 'medication' || category === 'monitoring' || category === 'breeding' || category === 'vaccination')
      && merged.critical_bypass
    ) {
      return { allow: true, digestHold: false, policyApplied: 'critical_bypass:enabled' };
    }
  }

  if (merged.email_enabled === false) {
    return { allow: false, digestHold: false, reason: 'Email notifications are disabled in user preferences.' };
  }

  const categoryField = CATEGORY_TO_EMAIL_FIELD[category];
  if (merged[categoryField] === false) {
    return {
      allow: false,
      digestHold: false,
      reason: `Email alerts for category "${CATEGORY_LABELS[category]}" are disabled by user.`,
    };
  }

  const minRank = SEVERITY_RANK[merged.min_email_severity] ?? 0;
  const eventRank = SEVERITY_RANK[severity] ?? 1;
  if (eventRank < minRank) {
    return {
      allow: false,
      digestHold: false,
      reason: `Alert severity "${severity}" is below user threshold "${merged.min_email_severity}".`,
    };
  }

  if (!isCritical && (merged.email_frequency === 'hourly_digest' || merged.email_frequency === 'daily_digest')) {
    return { allow: true, digestHold: true, policyApplied: `digest:${merged.email_frequency}` };
  }

  return { allow: true, digestHold: false };
}

function getSigningSecret(env: NodeJS.ProcessEnv = process.env): string {
  return (
    env.NOTIFICATION_TOKEN_SECRET
    || env.JWT_SECRET
    || env.SUPABASE_SERVICE_ROLE_KEY
    || 'alpasfarm-dev-notification-signing-secret'
  ).trim();
}

export function createNotificationEmailVerifyToken(
  userId: string,
  email: string,
  env: NodeJS.ProcessEnv = process.env,
): string {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const payload = Buffer.from(JSON.stringify({ uid: userId, email: email.trim().toLowerCase(), exp })).toString('base64url');
  const sig = createHmac('sha256', getSigningSecret(env)).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyNotificationEmailToken(
  token: string,
  env: NodeJS.ProcessEnv = process.env,
): { uid: string; email: string } | null {
  const parts = String(token || '').split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = createHmac('sha256', getSigningSecret(env)).update(payload).digest('base64url');
  const a = Buffer.from(sig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: string;
      email?: string;
      exp?: number;
    };
    if (!data.uid || !data.email || !data.exp || data.exp < Math.floor(Date.now() / 1000)) return null;
    return { uid: data.uid, email: data.email };
  } catch {
    return null;
  }
}

export async function getEmailProviderStatus(env: NodeJS.ProcessEnv = process.env): Promise<{
  configured: boolean;
  provider: 'Resend' | 'SendGrid' | 'Unconfigured';
  fromAddress: string;
  fromName: string;
  domain: string;
  domainVerified: boolean;
  domainStatus: string;
}> {
  const fromAddress = (env.MAIL_FROM_ADDRESS || DEFAULT_MAIL_FROM_ADDRESS).trim();
  const fromName = (env.MAIL_FROM_NAME || DEFAULT_MAIL_FROM_NAME).trim();
  const domain = (fromAddress.split('@')[1] || 'alpasfarm.tech').toLowerCase();
  const resendKey = (env.RESEND_API_KEY || '').trim();
  const sendgridKey = (env.SENDGRID_API_KEY || '').trim();

  if (!resendKey && !sendgridKey) {
    return {
      configured: false,
      provider: 'Unconfigured',
      fromAddress,
      fromName,
      domain,
      domainVerified: false,
      domainStatus: 'RESEND_API_KEY is not configured on backend server.',
    };
  }

  if (!resendKey && sendgridKey) {
    return {
      configured: true,
      provider: 'SendGrid',
      fromAddress,
      fromName,
      domain,
      domainVerified: env.EMAIL_DOMAIN_VERIFIED === 'true',
      domainStatus: env.EMAIL_DOMAIN_VERIFIED === 'true' ? 'verified' : 'configured (verify sender in SendGrid)',
    };
  }

  if (cachedDomainCheck && cachedDomainCheck.key === `${resendKey.slice(-6)}:${domain}` && Date.now() - cachedDomainCheck.checkedAtMs < 300_000) {
    return {
      configured: true,
      provider: 'Resend',
      fromAddress,
      fromName,
      domain,
      domainVerified: cachedDomainCheck.verified,
      domainStatus: cachedDomainCheck.status,
    };
  }

  try {
    const resp = await fetch('https://api.resend.com/domains', {
      headers: { Authorization: `Bearer ${resendKey}` },
      signal: AbortSignal.timeout(6_000),
    });
    if (resp.ok) {
      const json = (await resp.json()) as { data?: Array<{ name?: string; status?: string }> };
      const match = (json.data || []).find((d) => String(d.name || '').toLowerCase() === domain);
      const verified = match?.status === 'verified';
      const status = match ? `Resend domain ${domain}: ${match.status}` : `Domain ${domain} is not added in Resend yet`;
      cachedDomainCheck = { key: `${resendKey.slice(-6)}:${domain}`, checkedAtMs: Date.now(), verified, status };
      return { configured: true, provider: 'Resend', fromAddress, fromName, domain, domainVerified: verified, domainStatus: status };
    }
    return {
      configured: true,
      provider: 'Resend',
      fromAddress,
      fromName,
      domain,
      domainVerified: false,
      domainStatus: `Could not verify domain via Resend API (HTTP ${resp.status}).`,
    };
  } catch (err: any) {
    return {
      configured: true,
      provider: 'Resend',
      fromAddress,
      fromName,
      domain,
      domainVerified: false,
      domainStatus: `Resend domain check unreachable: ${err?.message || 'network error'}`,
    };
  }
}

export async function resolveUserEmailContext(
  supabase: SupabaseClient,
  userId: string,
  fallbackAccountEmail?: string | null,
): Promise<{
  email: string;
  accountEmail: string;
  preferences: NotificationPreferenceRecord;
}> {
  let accountEmail = typeof fallbackAccountEmail === 'string' ? fallbackAccountEmail.trim() : '';
  const adminClient = getSupabaseServiceRole();
  const lookupClient = adminClient ?? supabase;
  try {
    const { data: userRes } = await lookupClient.auth.admin.getUserById(userId);
    const u = userRes?.user;
    const isGoogleUser =
      u?.app_metadata?.provider === 'google'
      || (Array.isArray(u?.app_metadata?.providers) && u.app_metadata.providers.includes('google'));
    if (u?.email && (u.email_confirmed_at || isGoogleUser)) {
      accountEmail = u.email.trim();
    }
  } catch {
    // Non-admin scoped client fallback
  }

  let prefRow: Record<string, any> | null = null;
  try {
    const { data } = await supabase
      .from('notification_preferences')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();
    prefRow = data as Record<string, any> | null;
  } catch {
    prefRow = null;
  }

  const preferences: NotificationPreferenceRecord = {
    ...DEFAULT_EMAIL_PREFERENCES,
    ...(prefRow || {}),
  };

  const verifiedCustomEmail =
    preferences.notification_email_verified && typeof preferences.notification_email === 'string' && preferences.notification_email.trim()
      ? preferences.notification_email.trim()
      : '';

  return {
    email: verifiedCustomEmail || accountEmail,
    accountEmail,
    preferences,
  };
}

function isMissingColumnError(err: { message?: string; code?: string } | null | undefined): boolean {
  const msg = String(err?.message || '').toLowerCase();
  return err?.code === '42703' || err?.code === 'PGRST204' || msg.includes('column') || msg.includes('schema cache');
}

export async function safeUpsertDeliveryRow(
  supabase: SupabaseClient,
  payload: Record<string, unknown>,
  matchId?: string,
): Promise<{ id?: string; error?: string }> {
  const coreKeys = new Set([
    'user_id',
    'notification_id',
    'channel',
    'recipient',
    'status',
    'provider_message_id',
    'error_message',
    'attempt_count',
    'sent_at',
    'delivered_at',
    'updated_at',
  ]);
  const writeAttempt = async (dataObj: Record<string, unknown>) => {
    if (matchId) {
      return supabase.from('notification_deliveries').update(dataObj).eq('id', matchId).select('id').maybeSingle();
    }
    if (dataObj.idempotency_key) {
      return supabase
        .from('notification_deliveries')
        .upsert(dataObj, { onConflict: 'user_id,channel,idempotency_key', ignoreDuplicates: false })
        .select('id')
        .maybeSingle();
    }
    return supabase.from('notification_deliveries').insert(dataObj).select('id').maybeSingle();
  };

  let res = await writeAttempt(payload);
  if (res.error && isMissingColumnError(res.error)) {
    const legacyPayload: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(payload)) {
      if (coreKeys.has(k)) legacyPayload[k] = v;
    }
    if (legacyPayload.status === 'retrying') legacyPayload.status = 'failed';
    if (matchId) {
      res = await supabase.from('notification_deliveries').update(legacyPayload).eq('id', matchId).select('id').maybeSingle();
    } else {
      res = await supabase.from('notification_deliveries').insert(legacyPayload).select('id').maybeSingle();
    }
  }
  return { id: res.data?.id as string | undefined, error: res.error?.message };
}

export interface EmailEventInput {
  userId: string;
  type: string;
  title: string;
  message: string;
  priority?: string;
  severity?: NormalizedSeverity;
  link?: string | null;
  animalId?: string | null;
  relatedType?: string | null;
  relatedId?: string | null;
  eventKey?: string | null;
  metadata?: {
    animalTag?: string | null;
    animalName?: string | null;
    species?: string | null;
    condition?: string | null;
    recommendedAction?: string | null;
    recordedAt?: string | null;
    locationLabel?: string | null;
    mapsUrl?: string | null;
  };
  sendImmediately?: boolean;
}

/**
 * Enqueue (and optionally immediately deliver) an idempotent AlpasFarm notification + email.
 * Guaranteed safe to call from background workers, webhooks, and API endpoints even when offline.
 */
export async function recordAndSendAutomatedNotification(
  supabase: SupabaseClient,
  input: EmailEventInput,
  options?: { sendEmailFn?: typeof dispatchEmail; skipImmediateSend?: boolean },
): Promise<{ notificationId?: string; emailStatus: string; error?: string }> {
  const cleanTitle = sanitizeNotificationText(input.title).slice(0, 160);
  const cleanMsg = sanitizeNotificationText(input.message).slice(0, 4000);
  const severity = input.severity ?? normalizeSeverity(undefined, input.priority);
  const category = normalizeEmailCategory(input.type, input.relatedType);
  const baseOrigin = (process.env.APP_URL || process.env.VITE_APP_URL || DEFAULT_APP_ORIGIN).trim().replace(/\/+$/, '');
  const actionUrl = input.link
    ? (input.link.startsWith('http') ? input.link : `${baseOrigin}${input.link.startsWith('/') ? '' : '/'}${input.link}`)
    : `${baseOrigin}/daily-alerts`;

  let notificationId: string | undefined;
  const eventKey = input.eventKey?.trim() || null;

  if (eventKey) {
    const { data: existingNotif } = await supabase
      .from('notifications')
      .select('id')
      .eq('user_id', input.userId)
      .eq('event_key', eventKey)
      .maybeSingle();
    if (existingNotif?.id) {
      return { notificationId: existingNotif.id, emailStatus: 'duplicate' };
    }
  }

  const { data: insertedNotif, error: notifErr } = await supabase
    .from('notifications')
    .insert({
      user_id: input.userId,
      type: input.type || 'System',
      title: cleanTitle,
      description: cleanMsg,
      message: cleanMsg,
      priority: input.priority || (severity === 'critical' ? 'Critical' : severity === 'warning' ? 'Warning' : 'Normal'),
      severity,
      link: input.link || '/daily-alerts',
      animal_id: input.animalId || null,
      related_type: input.relatedType || category,
      related_id: input.relatedId || null,
      event_key: eventKey,
      read: false,
      is_read: false,
    })
    .select('id')
    .maybeSingle();

  if (notifErr && notifErr.code === '23505') {
    return { emailStatus: 'duplicate' };
  }
  notificationId = insertedNotif?.id as string | undefined;

  const isImportant = isImportantExternalAlert({
    type: input.type,
    relatedType: input.relatedType,
    eventKey,
    severity,
    priority: input.priority,
    title: cleanTitle,
    message: cleanMsg,
  });

  if (isImportant) {
    void dispatchWebPushToUser(supabase, input.userId, {
      title: cleanTitle,
      body: cleanMsg,
      url: input.link || '/daily-alerts',
      tag: eventKey || (notificationId ? `notif:${notificationId}` : undefined),
      priority: input.priority || (severity === 'critical' ? 'Critical' : severity === 'warning' ? 'Warning' : 'Normal'),
    }).catch(() => {});
  }

  if (options?.skipImmediateSend || input.sendImmediately === false) {
    return { notificationId, emailStatus: 'queued' };
  }

  const { email, preferences } = await resolveUserEmailContext(supabase, input.userId);
  const policy = evaluateEmailDeliveryPolicy(preferences, category, severity);
  const idempotencyKey = eventKey || (notificationId ? `notif:${notificationId}` : null);
  const subject = `ALPASFARM - ${cleanTitle}`;

  // Check if DB trigger already created a delivery row for this notification
  let existingDeliveryId: string | undefined;
  if (notificationId) {
    const { data: existingDeliv } = await supabase
      .from('notification_deliveries')
      .select('id, status')
      .eq('user_id', input.userId)
      .eq('notification_id', notificationId)
      .eq('channel', 'email')
      .maybeSingle();
    if (existingDeliv?.status === 'sent' || existingDeliv?.status === 'delivered') {
      return { notificationId, emailStatus: 'duplicate' };
    }
    existingDeliveryId = existingDeliv?.id as string | undefined;
  }

  if (!policy.allow) {
    await safeUpsertDeliveryRow(
      supabase,
      {
        user_id: input.userId,
        notification_id: notificationId || null,
        channel: 'email',
        recipient: email || '',
        subject,
        category: CATEGORY_LABELS[category],
        severity,
        status: 'skipped',
        error_message: policy.reason || 'Skipped by user notification preferences.',
        idempotency_key: idempotencyKey,
        attempt_count: 0,
        updated_at: new Date().toISOString(),
      },
      existingDeliveryId,
    );
    return { notificationId, emailStatus: 'skipped' };
  }

  if (!email) {
    await safeUpsertDeliveryRow(
      supabase,
      {
        user_id: input.userId,
        notification_id: notificationId || null,
        channel: 'email',
        recipient: '',
        subject,
        category: CATEGORY_LABELS[category],
        severity,
        status: 'failed',
        error_message: 'No verified email address found for user.',
        idempotency_key: idempotencyKey,
        attempt_count: 1,
        updated_at: new Date().toISOString(),
      },
      existingDeliveryId,
    );
    return { notificationId, emailStatus: 'failed', error: 'No verified email address.' };
  }

  if (policy.digestHold) {
    await safeUpsertDeliveryRow(
      supabase,
      {
        user_id: input.userId,
        notification_id: notificationId || null,
        channel: 'email',
        recipient: email,
        subject,
        category: CATEGORY_LABELS[category],
        severity,
        status: 'pending',
        idempotency_key: idempotencyKey,
        attempt_count: 0,
        next_retry_at: computeNextDigestAt(preferences.email_frequency).toISOString(),
        metadata: {
          title: cleanTitle,
          message: cleanMsg,
          link: input.link || '/daily-alerts',
          ...(input.metadata || {}),
        },
        updated_at: new Date().toISOString(),
      },
      existingDeliveryId,
    );
    return { notificationId, emailStatus: 'pending_digest' };
  }

  // Per-user hourly rate limit guard for non-critical traffic
  if (severity !== 'critical') {
    const rl = checkRateLimit(`email-user-hour:${input.userId}`, 30, 3_600_000);
    if (!rl.allowed) {
      const nextRetryAt = new Date(Date.now() + rl.retryAfterSeconds * 1000).toISOString();
      await safeUpsertDeliveryRow(
        supabase,
        {
          user_id: input.userId,
          notification_id: notificationId || null,
          channel: 'email',
          recipient: email,
          subject,
          category: CATEGORY_LABELS[category],
          severity,
          status: 'retrying',
          error_message: 'Per-user hourly email rate limit reached; deferred automatically.',
          idempotency_key: idempotencyKey,
          attempt_count: 1,
          next_retry_at: nextRetryAt,
          updated_at: new Date().toISOString(),
        },
        existingDeliveryId,
      );
      return { notificationId, emailStatus: 'retrying' };
    }
  }

  const template = buildEmailTemplate({
    title: cleanTitle,
    message: cleanMsg,
    category: CATEGORY_LABELS[category],
    relatedType: input.relatedType || category,
    actionUrl,
    severity,
    animalId: input.animalId,
    animalTag: input.metadata?.animalTag,
    animalName: input.metadata?.animalName,
    species: input.metadata?.species,
    condition: input.metadata?.condition,
    recommendedAction: input.metadata?.recommendedAction,
    recordedAt: input.metadata?.recordedAt,
    locationLabel: input.metadata?.locationLabel,
    mapsUrl: input.metadata?.mapsUrl,
  });

  const sendFn = options?.sendEmailFn ?? dispatchEmail;
  const result = await sendFn(email, subject, template.html, template.text, {
    idempotencyKey: idempotencyKey || undefined,
  });

  return persistEmailDeliveryOutcome(supabase, {
    deliveryId: existingDeliveryId,
    userId: input.userId,
    notificationId,
    recipient: email,
    subject,
    categoryLabel: CATEGORY_LABELS[category],
    severity,
    idempotencyKey,
    attemptCount: 1,
    maxAttempts: 3,
    result,
  });
}

export function computeNextDigestAt(frequency: EmailFrequency, fromDate = new Date()): Date {
  const next = new Date(fromDate.getTime());
  if (frequency === 'hourly_digest') {
    next.setMinutes(0, 0, 0);
    next.setHours(next.getHours() + 1);
    return next;
  }
  next.setUTCHours(24, 0, 0, 0);
  return next;
}

export async function persistEmailDeliveryOutcome(
  supabase: SupabaseClient,
  ctx: {
    deliveryId?: string;
    userId: string;
    notificationId?: string | null;
    recipient: string;
    subject: string;
    categoryLabel: string;
    severity: NormalizedSeverity;
    idempotencyKey?: string | null;
    attemptCount: number;
    maxAttempts: number;
    result: DispatchResult & { retryable?: boolean; statusCode?: number };
  },
): Promise<{ notificationId?: string; emailStatus: string; error?: string }> {
  const nowIso = new Date().toISOString();
  if (ctx.result.success) {
    await safeUpsertDeliveryRow(
      supabase,
      {
        user_id: ctx.userId,
        notification_id: ctx.notificationId || null,
        channel: 'email',
        recipient: ctx.recipient,
        subject: ctx.subject,
        category: ctx.categoryLabel,
        severity: ctx.severity,
        provider: ctx.result.provider,
        status: 'sent',
        provider_message_id: ctx.result.messageId || null,
        error_message: null,
        idempotency_key: ctx.idempotencyKey || null,
        attempt_count: ctx.attemptCount,
        next_retry_at: null,
        sent_at: nowIso,
        updated_at: nowIso,
      },
      ctx.deliveryId,
    );
    return { notificationId: ctx.notificationId || undefined, emailStatus: 'sent' };
  }

  const canRetry = Boolean(ctx.result.retryable) && ctx.attemptCount < ctx.maxAttempts;
  const backoffSec = BACKOFF_SECONDS[Math.min(ctx.attemptCount - 1, BACKOFF_SECONDS.length - 1)] || 300;
  const nextStatus = canRetry ? 'retrying' : 'failed';
  const cleanErr = sanitizeNotificationText(ctx.result.error || 'Email delivery failed.').slice(0, 1000);

  await safeUpsertDeliveryRow(
    supabase,
    {
      user_id: ctx.userId,
      notification_id: ctx.notificationId || null,
      channel: 'email',
      recipient: ctx.recipient,
      subject: ctx.subject,
      category: ctx.categoryLabel,
      severity: ctx.severity,
      provider: ctx.result.provider,
      status: nextStatus,
      error_message: cleanErr,
      idempotency_key: ctx.idempotencyKey || null,
      attempt_count: ctx.attemptCount,
      next_retry_at: canRetry ? new Date(Date.now() + backoffSec * 1000).toISOString() : null,
      updated_at: nowIso,
    },
    ctx.deliveryId,
  );

  return { notificationId: ctx.notificationId || undefined, emailStatus: nextStatus, error: cleanErr };
}

/**
 * Background Queue Processor:
 * 1) Catches any recent notifications inserted directly by SQL RPCs / legacy code paths without email rows
 * 2) Retries due 'pending' / 'retrying' email deliveries with exponential backoff
 */
export async function processEmailDeliveryQueue(
  supabaseOverride?: SupabaseClient | null,
  options?: { sendEmailFn?: typeof dispatchEmail; now?: Date; userId?: string },
): Promise<{ scannedNotifications: number; processed: number; sent: number; retrying: number; failed: number }> {
  const supabase = supabaseOverride ?? getSupabaseServiceRole();
  if (!supabase) {
    return { scannedNotifications: 0, processed: 0, sent: 0, retrying: 0, failed: 0 };
  }

  const now = options?.now ?? new Date();
  const nowIso = now.toISOString();
  const sendFn = options?.sendEmailFn ?? dispatchEmail;
  const scopedUserId = options?.userId?.trim() || undefined;
  let scannedNotifications = 0;

  // Step A: Backfill queue rows for notifications created via DB RPCs (last 24h) if DB trigger isn't installed yet
  try {
    const sinceIso = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    let recentQuery = supabase
      .from('notifications')
      .select('id, user_id, type, title, message, description, priority, severity, link, animal_id, related_type, related_id, event_key, created_at')
      .gte('created_at', sinceIso);
    if (scopedUserId) {
      recentQuery = recentQuery.eq('user_id', scopedUserId);
    }
    const { data: recentNotifs } = await recentQuery
      .order('created_at', { ascending: false })
      .limit(50);

    if (recentNotifs?.length) {
      scannedNotifications = recentNotifs.length;
      const notifIds = recentNotifs.map((n) => n.id);
      const { data: existingDelivs } = await supabase
        .from('notification_deliveries')
        .select('notification_id')
        .in('notification_id', notifIds)
        .eq('channel', 'email');
      const handledIds = new Set((existingDelivs || []).map((d) => d.notification_id));

      for (const notif of recentNotifs) {
        if (handledIds.has(notif.id)) continue;
        // Only auto-send external Email + Background Push for important/urgent events
        // (birth due today, missing animal in pen, QR code scan with phone location, critical emergency).
        if (!isImportantExternalAlert({
          type: notif.type,
          relatedType: notif.related_type,
          eventKey: notif.event_key,
          severity: notif.severity,
          priority: notif.priority,
          title: notif.title,
          message: notif.message || notif.description,
        })) {
          continue;
        }
        const category = normalizeEmailCategory(notif.type, notif.related_type);
        const severity = normalizeSeverity(notif.severity, notif.priority);
        const { email } = await resolveUserEmailContext(supabase, notif.user_id);
        await safeUpsertDeliveryRow(supabase, {
          user_id: notif.user_id,
          notification_id: notif.id,
          channel: 'email',
          recipient: email || '',
          subject: `ALPASFARM - ${notif.title}`,
          category: CATEGORY_LABELS[category],
          severity,
          status: 'pending',
          idempotency_key: notif.event_key || `notif:${notif.id}`,
          attempt_count: 0,
          next_retry_at: nowIso,
          metadata: {
            title: notif.title,
            message: notif.message || notif.description || notif.title,
            link: notif.link || '/daily-alerts',
            animal_id: notif.animal_id || null,
          },
          updated_at: nowIso,
        });

        void dispatchWebPushToUser(supabase, notif.user_id, {
          title: notif.title || 'ALPASFARM Alert',
          body: notif.message || notif.description || notif.title || 'May mahalagang alerto sa iyong bukid.',
          url: notif.link || '/daily-alerts',
          tag: notif.event_key || `notif:${notif.id}`,
          priority: notif.priority || (severity === 'critical' ? 'Critical' : severity === 'warning' ? 'Warning' : 'Normal'),
        }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn('[emailQueue] Notification backfill sweep warning:', err instanceof Error ? err.message : err);
  }

  // Step B: Process pending / retrying email rows whose retry window is due
  let processed = 0;
  let sent = 0;
  let retrying = 0;
  let failed = 0;

  let dueQuery = supabase
    .from('notification_deliveries')
    .select('*')
    .eq('channel', 'email')
    .in('status', ['pending', 'retrying']);
  if (scopedUserId) {
    dueQuery = dueQuery.eq('user_id', scopedUserId);
  }
  const { data: dueRows, error: queueErr } = await dueQuery
    .order('created_at', { ascending: true })
    .limit(25);

  if (queueErr || !dueRows?.length) {
    return { scannedNotifications, processed, sent, retrying, failed };
  }

  for (const row of dueRows) {
    if (row.next_retry_at && new Date(row.next_retry_at).getTime() > now.getTime()) {
      continue;
    }

    processed += 1;
    let notifData: Record<string, any> | null = null;
    if (row.notification_id) {
      const { data } = await supabase
        .from('notifications')
        .select('id, type, title, message, description, priority, severity, link, animal_id, related_type, created_at')
        .eq('id', row.notification_id)
        .maybeSingle();
      notifData = data as Record<string, any> | null;
    }

    const meta = (row.metadata && typeof row.metadata === 'object' ? row.metadata : {}) as Record<string, any>;
    const title = String(meta.title || notifData?.title || String(row.subject || '').replace(/^ALPASFARM\s*-\s*/i, '') || 'AlpasFarm Alert');
    const message = String(meta.message || notifData?.message || notifData?.description || title);
    const category = normalizeEmailCategory(row.category || notifData?.type, notifData?.related_type);
    const severity = normalizeSeverity(row.severity || notifData?.severity, notifData?.priority);
    const { email, preferences } = await resolveUserEmailContext(supabase, row.user_id);
    const recipient = email || String(row.recipient || '').trim();
    const policy = evaluateEmailDeliveryPolicy(preferences, category, severity);
    const subject = String(row.subject || `ALPASFARM - ${title}`);

    if (!policy.allow) {
      await safeUpsertDeliveryRow(
        supabase,
        { status: 'skipped', error_message: policy.reason || 'Skipped by user preference.', updated_at: nowIso },
        row.id,
      );
      continue;
    }

    if (!recipient) {
      await safeUpsertDeliveryRow(
        supabase,
        { status: 'failed', attempt_count: Number(row.attempt_count || 0) + 1, error_message: 'No verified email address for recipient.', updated_at: nowIso },
        row.id,
      );
      failed += 1;
      continue;
    }

    const baseOrigin = (process.env.APP_URL || process.env.VITE_APP_URL || DEFAULT_APP_ORIGIN).trim().replace(/\/+$/, '');
    const rawLink = String(meta.link || notifData?.link || '/daily-alerts');
    const actionUrl = rawLink.startsWith('http') ? rawLink : `${baseOrigin}${rawLink.startsWith('/') ? '' : '/'}${rawLink}`;

    const template = buildEmailTemplate({
      title,
      message,
      category: CATEGORY_LABELS[category],
      relatedType: notifData?.related_type || category,
      actionUrl,
      severity,
      animalId: notifData?.animal_id || meta.animal_id || null,
      animalTag: meta.animal_tag || null,
      animalName: meta.animal_name || null,
      species: meta.species || null,
      condition: meta.condition || null,
      recommendedAction: meta.recommended_action || null,
      recordedAt: meta.recorded_at || null,
      locationLabel: meta.location_label || meta.locationLabel || null,
      mapsUrl: meta.maps_url || meta.mapsUrl || null,
    });

    const nextAttempt = Number(row.attempt_count || 0) + 1;
    const maxAttempts = Number(row.max_attempts || 3);
    const result = await sendFn(recipient, subject, template.html, template.text, {
      idempotencyKey: row.idempotency_key || `delivery:${row.id}:a${nextAttempt}`,
    });

    const outcome = await persistEmailDeliveryOutcome(supabase, {
      deliveryId: row.id,
      userId: row.user_id,
      notificationId: row.notification_id,
      recipient,
      subject,
      categoryLabel: CATEGORY_LABELS[category],
      severity,
      idempotencyKey: row.idempotency_key,
      attemptCount: nextAttempt,
      maxAttempts,
      result,
    });

    if (outcome.emailStatus === 'sent') sent += 1;
    else if (outcome.emailStatus === 'retrying') retrying += 1;
    else if (outcome.emailStatus === 'failed') failed += 1;
  }

  return { scannedNotifications, processed, sent, retrying, failed };
}

/** Record system outage/recovery transition cleanly without duplicate alerts per incident. */
export async function reportSystemServiceState(params: {
  serviceKey: string;
  userId?: string | null;
  healthy: boolean;
  errorDetail?: string | null;
  offlineTitle: string;
  offlineMessage: string;
  recoveryTitle: string;
  recoveryMessage: string;
  link?: string;
}): Promise<void> {
  const supabase = getSupabaseServiceRole();
  const stateMapKey = `${params.serviceKey}:${params.userId || 'global'}`;
  const prevLocal = inMemoryServiceStates.get(stateMapKey);
  const nowIso = new Date().toISOString();

  if (params.healthy) {
    if (prevLocal?.status === 'offline') {
      inMemoryServiceStates.set(stateMapKey, { status: 'healthy', failures: 0 });
      if (supabase) {
        const recipients = await resolveAdminOrOwnerIds(supabase, params.userId);
        for (const uid of recipients) {
          await recordAndSendAutomatedNotification(supabase, {
            userId: uid,
            type: 'System',
            title: params.recoveryTitle,
            message: params.recoveryMessage,
            priority: 'Normal',
            severity: 'info',
            link: params.link || '/livestock-monitoring',
            relatedType: 'system',
            eventKey: `service-recovered:${params.serviceKey}:${uid}:${nowIso.slice(0, 16)}`,
            metadata: { recommendedAction: 'Patuloy na gumagana ang serbisyo. Maaaring ipagpatuloy ang monitoring.' },
          }).catch(() => {});
        }
      }
    } else {
      inMemoryServiceStates.set(stateMapKey, { status: 'healthy', failures: 0 });
    }
    if (supabase && params.userId) {
      await supabase
        .from('system_service_health_states')
        .upsert({
          service_key: params.serviceKey,
          user_id: params.userId,
          status: 'healthy',
          consecutive_failures: 0,
          recovered_at: prevLocal?.status === 'offline' ? nowIso : null,
          last_checked_at: nowIso,
          updated_at: nowIso,
        }, { onConflict: 'service_key,user_id' })
        .then(() => {}, () => {});
    }
    return;
  }

  const nextFailures = (prevLocal?.failures ?? 0) + 1;
  if (nextFailures < 2) {
    inMemoryServiceStates.set(stateMapKey, {
      status: prevLocal?.status || 'healthy',
      failures: nextFailures,
      lastError: params.errorDetail || undefined,
    });
    return;
  }

  if (prevLocal?.status !== 'offline') {
    inMemoryServiceStates.set(stateMapKey, {
      status: 'offline',
      failures: nextFailures,
      lastError: params.errorDetail || undefined,
    });

    if (supabase) {
      const recipients = await resolveAdminOrOwnerIds(supabase, params.userId);
      for (const uid of recipients) {
        await recordAndSendAutomatedNotification(supabase, {
          userId: uid,
          type: 'System',
          title: params.offlineTitle,
          message: params.offlineMessage,
          priority: 'Critical',
          severity: 'critical',
          link: params.link || '/livestock-monitoring',
          relatedType: 'system',
          eventKey: `service-offline:${params.serviceKey}:${uid}:${nowIso.slice(0, 13)}`,
          metadata: {
            condition: params.errorDetail || 'Service unreachable',
            recommendedAction: 'Suriin ang koneksyon ng server, ML scanner, o camera gateway sa Hostinger/site.',
          },
        }).catch(() => {});
      }
      if (params.userId) {
        await supabase
          .from('system_service_health_states')
          .upsert({
            service_key: params.serviceKey,
            user_id: params.userId,
            status: 'offline',
            consecutive_failures: nextFailures,
            last_error: params.errorDetail || null,
            outage_started_at: nowIso,
            last_checked_at: nowIso,
            updated_at: nowIso,
          }, { onConflict: 'service_key,user_id' })
          .then(() => {}, () => {});
      }
    }
  }
}

async function resolveAdminOrOwnerIds(supabase: SupabaseClient, ownerUserId?: string | null): Promise<string[]> {
  if (ownerUserId) return [ownerUserId];
  try {
    const { data } = await supabase
      .from('profiles')
      .select('id')
      .in('role', ['system_admin', 'super_admin'])
      .neq('is_active', false)
      .limit(10);
    return (data || []).map((row) => String(row.id));
  } catch {
    return [];
  }
}

/** Record security and account event alerts safely without ever leaking secrets or credentials. */
export async function recordSecurityAlertEvent(params: {
  userId: string;
  action: 'register' | 'verify' | 'password_changed' | 'email_updated' | 'login' | 'unauthorized_access';
  details?: string;
  ipAddress?: string;
  eventKey?: string;
}): Promise<void> {
  const supabase = getSupabaseServiceRole();
  if (!supabase || !params.userId) return;

  const titles: Record<typeof params.action, { title: string; priority: string; severity: NormalizedSeverity; defaultMsg: string; rec: string }> = {
    register: {
      title: 'Matagumpay ang Pagrehistro ng Account',
      priority: 'Normal',
      severity: 'info',
      defaultMsg: 'Nagrehistro ng bagong ALPASFARM account gamit ang iyong email address.',
      rec: 'Kumpirmahin ang iyong email upang magamit ang lahat ng features ng bukid.',
    },
    verify: {
      title: 'Na-verify na ang Iyong Account Email',
      priority: 'Normal',
      severity: 'info',
      defaultMsg: 'Matagumpay na na-verify ang iyong ALPASFARM email address.',
      rec: 'Maaari ka nang mag-configure ng email alerts sa Notification Settings.',
    },
    password_changed: {
      title: 'Nabago ang Password ng Account',
      priority: 'Critical',
      severity: 'critical',
      defaultMsg: 'Pinalitan kamakailan ang password ng iyong ALPASFARM account.',
      rec: 'Kung hindi ikaw ang gumawa nito, i-reset agad ang password at makipag-ugnayan sa System Admin.',
    },
    email_updated: {
      title: 'Na-update ang Email / Gmail ng Account',
      priority: 'High',
      severity: 'warning',
      defaultMsg: 'Pinalitan ang nakarehistrong Email / Gmail ng iyong ALPASFARM account.',
      rec: 'Kung hindi ikaw ang gumawa nito, makipag-ugnayan agad sa System Admin at palitan ang iyong password.',
    },
    login: {
      title: 'May Bagong Pag-sign In sa Iyong Account',
      priority: 'Normal',
      severity: 'normal',
      defaultMsg: 'Matagumpay na nakapag-sign in sa iyong ALPASFARM account.',
      rec: 'Kung hindi pamilyar ang pag-login na ito, magpalit agad ng password sa Settings.',
    },
    unauthorized_access: {
      title: 'Babala sa Seguridad: Hindi Awtorisadong Pagsubok',
      priority: 'Critical',
      severity: 'critical',
      defaultMsg: 'May naitalang pagtatangka ng hindi awtorisadong pag-access sa pinoprotektahang bahagi ng iyong account o sistema.',
      rec: 'Suriin ang iyong Activity Log at palitan ang password kung kinakailangan.',
    },
  };

  const spec = titles[params.action];
  const detailText = [spec.defaultMsg, params.details ? sanitizeNotificationText(params.details) : '', params.ipAddress ? `Pinagmulang IP: ${params.ipAddress}` : '']
    .filter(Boolean)
    .join(' ');

  await recordAndSendAutomatedNotification(supabase, {
    userId: params.userId,
    type: 'Security',
    title: spec.title,
    message: detailText,
    priority: spec.priority,
    severity: spec.severity,
    link: '/settings',
    relatedType: 'system',
    eventKey: params.eventKey || `security:${params.action}:${params.userId}:${new Date().toISOString().slice(0, 16)}`,
    metadata: { recommendedAction: spec.rec },
  });
}

/**
 * Periodic Server Health & Safety Scan (runs on 60s Hostinger worker interval):
 * - Probes Camera & Gateway heartbeats (offline / reconnect alerts)
 * - Probes AI Health Scanner ML backend (offline / reconnect alerts)
 * - Probes Supabase DB connectivity
 */
export async function runAutomatedSystemHealthChecks(): Promise<void> {
  const supabase = getSupabaseServiceRole();
  const mlUrl = (process.env.ML_BACKEND_URL || '').trim().replace(/\/+$/, '');

  // 1. Database check
  if (supabase) {
    try {
      const { error } = await supabase.from('profiles').select('id').limit(1);
      await reportSystemServiceState({
        serviceKey: 'supabase_database',
        healthy: !error,
        errorDetail: error?.message,
        offlineTitle: 'Kritikal: Problema sa Koneksyon ng Database',
        offlineMessage: `Hindi makakonekta nang maayos ang ALPASFARM API sa database (${error?.message || 'timeout'}).`,
        recoveryTitle: 'Naibalik na ang Koneksyon ng Database',
        recoveryMessage: 'Matagumpay na nakabalik sa normal ang koneksyon sa database.',
        link: '/dashboard',
      });
    } catch (err: any) {
      await reportSystemServiceState({
        serviceKey: 'supabase_database',
        healthy: false,
        errorDetail: err?.message || 'Database check error',
        offlineTitle: 'Kritikal: Problema sa Koneksyon ng Database',
        offlineMessage: 'Nakaranas ng kritikal na error habang sinusuri ang koneksyon sa database.',
        recoveryTitle: 'Naibalik na ang Koneksyon ng Database',
        recoveryMessage: 'Matagumpay na nakabalik sa normal ang koneksyon sa database.',
        link: '/dashboard',
      });
    }
  }

  // 2. AI Health Scanner ML service probe
  if (mlUrl) {
    try {
      const r = await fetch(`${mlUrl}/health`, { signal: AbortSignal.timeout(5_000) });
      await reportSystemServiceState({
        serviceKey: 'ml_health_scanner',
        healthy: r.ok,
        errorDetail: r.ok ? undefined : `ML service HTTP ${r.status}`,
        offlineTitle: 'Hindi Available ang AI Health Scanner API',
        offlineMessage: 'Pansamantalang hindi makapag-proseso ang AI Health Scanner backend service.',
        recoveryTitle: 'Bumalik na Online ang AI Health Scanner',
        recoveryMessage: 'Handa nang gumana muli ang AI Health Scanner at YOLO livestock detection.',
        link: '/health-screening',
      });
    } catch (err: any) {
      await reportSystemServiceState({
        serviceKey: 'ml_health_scanner',
        healthy: false,
        errorDetail: err?.message || 'ML service unreachable',
        offlineTitle: 'Hindi Available ang AI Health Scanner API',
        offlineMessage: `Hindi maabot ang AI Health Scanner API (${err?.message || 'timeout'}).`,
        recoveryTitle: 'Bumalik na Online ang AI Health Scanner',
        recoveryMessage: 'Handa nang gumana muli ang AI Health Scanner at YOLO livestock detection.',
        link: '/health-screening',
      });
    }
  }

  // 3. Camera Gateway & CCTV offline / reconnect detection from persisted timestamps
  if (supabase) {
    try {
      const { data: cameraRows } = await supabase
        .from('camera_gate_settings')
        .select('user_id, gateway_seen_at, gateway_service_seen_at')
        .limit(50);

      const nowMs = Date.now();
      for (const row of cameraRows || []) {
        if (!row.user_id) continue;
        const serviceSeenMs = row.gateway_service_seen_at ? Date.parse(row.gateway_service_seen_at) : 0;
        const frameSeenMs = row.gateway_seen_at ? Date.parse(row.gateway_seen_at) : 0;

        // Only monitor users who actually have an active/recent camera gateway (seen within last 7 days)
        const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
        if (serviceSeenMs > 0 && nowMs - serviceSeenMs < sevenDaysMs) {
          const gwHealthy = nowMs - serviceSeenMs <= 120_000;
          await reportSystemServiceState({
            serviceKey: 'camera_gateway_service',
            userId: row.user_id,
            healthy: gwHealthy,
            errorDetail: gwHealthy ? undefined : `No gateway heartbeat since ${row.gateway_service_seen_at}`,
            offlineTitle: 'Nadiskonekta ang Camera Gateway',
            offlineMessage: `Huminto ang heartbeat ng Camera Gateway (huling nakita: ${new Date(serviceSeenMs).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })}).`,
            recoveryTitle: 'Nakakonekta Muli ang Camera Gateway',
            recoveryMessage: 'Bumalik na sa normal ang koneksyon ng Camera Gateway sa iyong bukid.',
            link: '/livestock-monitoring',
          });
        }

        if (frameSeenMs > 0 && nowMs - frameSeenMs < sevenDaysMs) {
          const camHealthy = nowMs - frameSeenMs <= 120_000;
          await reportSystemServiceState({
            serviceKey: 'cctv_camera_feed',
            userId: row.user_id,
            healthy: camHealthy,
            errorDetail: camHealthy ? undefined : `No CCTV frame since ${row.gateway_seen_at}`,
            offlineTitle: 'Offline ang CCTV Camera',
            offlineMessage: `Hindi na nakakatanggap ng live frame mula sa CCTV camera (huling frame: ${new Date(frameSeenMs).toLocaleString('en-PH', { timeZone: 'Asia/Manila' })}).`,
            recoveryTitle: 'Bumalik Online ang CCTV Camera',
            recoveryMessage: 'Nakakatanggap na muli ng live video stream ang iyong AlpasFarm gate camera.',
            link: '/livestock-monitoring',
          });
        }
      }
    } catch {
      // Non-critical sweep
    }
  }
}
