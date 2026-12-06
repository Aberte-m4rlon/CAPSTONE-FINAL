import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../_lib/cors';
import { authenticateSupabaseRequest } from '../_lib/supabaseAuth';
import { getSupabaseServiceRole } from '../_lib/supabaseServer';
import { checkRateLimit } from '../_lib/rateLimit';
import { buildEmailTemplate, DEFAULT_APP_ORIGIN, dispatchEmail } from '../_lib/sender';
import {
  createNotificationEmailVerifyToken,
  DEFAULT_EMAIL_PREFERENCES,
  getEmailProviderStatus,
  persistEmailDeliveryOutcome,
  processEmailDeliveryQueue,
  resolveUserEmailContext,
  runAutomatedSystemHealthChecks,
  verifyNotificationEmailToken,
} from '../_lib/emailNotifications';

import { syncBreedingDueAlertsIfNeeded } from '../_lib/breedingAlertSync';

export async function runAutomatedNotificationWorker(): Promise<void> {
  await runAutomatedSystemHealthChecks();
  await processEmailDeliveryQueue();
}

export { syncBreedingDueAlertsIfNeeded };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function getAction(req: VercelRequest): string {
  const raw = req.query.action || req.body?.action || '';
  return String(Array.isArray(raw) ? raw[0] : raw).trim().toLowerCase();
}

function isMissingColumnError(err: { message?: string; code?: string } | null | undefined): boolean {
  const msg = String(err?.message || '').toLowerCase();
  return err?.code === '42703' || err?.code === 'PGRST204' || msg.includes('column') || msg.includes('schema cache');
}

function renderVerifyHtml(success: boolean, message: string): string {
  const appOrigin = (process.env.APP_URL || process.env.VITE_APP_URL || DEFAULT_APP_ORIGIN).trim().replace(/\/+$/, '');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>AlpasFarm Notification Email Verification</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; background: #eef2f6; color: #0f172a; display: flex; min-height: 100vh; align-items: center; justify-content: center; margin: 0; padding: 16px; }
    .card { max-width: 440px; width: 100%; background: #fff; border-radius: 16px; padding: 28px; border: 1px solid #e2e8f0; box-shadow: 0 8px 30px rgba(15,23,42,0.08); text-align: center; }
    .badge { display: inline-block; padding: 5px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; margin-bottom: 12px; background: ${success ? '#dcfce7' : '#fee2e2'}; color: ${success ? '#15803d' : '#b91c1c'}; }
    .btn { display: inline-block; margin-top: 18px; padding: 11px 22px; border-radius: 10px; background: #1f7a3e; color: #fff; text-decoration: none; font-weight: 700; font-size: 14px; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${success ? 'Verified' : 'Verification Failed'}</div>
    <h1 style="font-size: 20px; margin: 0 0 10px;">AlpasFarm Email Notifications</h1>
    <p style="font-size: 14px; color: #475569; line-height: 1.55; margin: 0;">${message}</p>
    <a class="btn" href="${appOrigin}/settings?tab=notifications">Return to Notification Settings</a>
  </div>
</body>
</html>`;
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  const action = getAction(req);

  // Public 1-click verification link for alternate notification email address
  if (req.method === 'GET' && action === 'verify-email') {
    const tokenParam = req.query.token;
    const token = String(Array.isArray(tokenParam) ? tokenParam[0] : tokenParam || '').trim();
    const verified = verifyNotificationEmailToken(token);
    if (!verified) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.status(400).end(renderVerifyHtml(false, 'The verification link is invalid or has expired. Request a new one in Notification Settings.'));
      return;
    }

    const admin = getSupabaseServiceRole();
    if (!admin) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.status(503).end(renderVerifyHtml(false, 'Server database verification is unavailable.'));
      return;
    }

    const nowIso = new Date().toISOString();
    const { error } = await admin.from('notification_preferences').upsert(
      {
        user_id: verified.uid,
        notification_email: verified.email,
        pending_notification_email: null,
        notification_email_verified: true,
        notification_email_verified_at: nowIso,
        updated_at: nowIso,
      },
      { onConflict: 'user_id' },
    );

    if (error) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.status(500).end(renderVerifyHtml(false, 'Could not confirm your notification email in database. Run the latest AlpasFarm email migration first.'));
      return;
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.status(200).end(renderVerifyHtml(true, `Your notification email (${verified.email}) is verified and active for AlpasFarm alerts.`));
    return;
  }

  const auth = await authenticateSupabaseRequest(req.headers.authorization);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }

  const supabase = auth.client;
  const adminDb = getSupabaseServiceRole() ?? supabase;
  const userId = auth.user.id;
  const isGoogleVerified =
    auth.user.app_metadata?.provider === 'google'
    || (Array.isArray(auth.user.app_metadata?.providers) && auth.user.app_metadata.providers.includes('google'));
  const verifiedAuthEmail = (auth.user.email_confirmed_at || isGoogleVerified) ? auth.user.email?.trim() || '' : '';

  if (req.method === 'GET') {
    if (action === 'status') {
      const providerStatus = await getEmailProviderStatus();
      const ctx = await resolveUserEmailContext(adminDb, userId, verifiedAuthEmail);
      res.status(200).json({
        ...providerStatus,
        verifiedAccountEmail: ctx.accountEmail || auth.user.email || '',
        activeRecipientEmail: ctx.email || auth.user.email || '',
        customEmailVerified: Boolean(ctx.preferences.notification_email_verified),
        pendingNotificationEmail: ctx.preferences.pending_notification_email || null,
      });
      return;
    }

    // Fetch strictly owner-isolated email delivery history + joined notification context
    const rl = checkRateLimit(`email-history:${userId}`, 60, 60_000);
    if (!rl.allowed) {
      res.status(429).json({ error: 'Too many history requests.' });
      return;
    }

    const statusFilter = typeof req.query.status === 'string' ? req.query.status.trim().toLowerCase() : '';
    const limitParam = Math.min(100, Math.max(10, Number(req.query.limit || 50) || 50));

    let query = supabase
      .from('notification_deliveries')
      .select('*')
      .eq('user_id', userId)
      .eq('channel', 'email')
      .order('created_at', { ascending: false })
      .limit(limitParam);

    if (statusFilter && ['pending', 'retrying', 'sent', 'delivered', 'failed', 'skipped'].includes(statusFilter)) {
      query = query.eq('status', statusFilter);
    }

    const { data: rows, error } = await query;
    if (error) {
      res.status(500).json({ error: 'Hindi ma-load ang email notification history.' });
      return;
    }

    const notifIds = (rows || []).map((r) => r.notification_id).filter(Boolean) as string[];
    const notifMap = new Map<string, Record<string, any>>();
    if (notifIds.length > 0) {
      const { data: notifs } = await supabase
        .from('notifications')
        .select('id, type, title, priority, severity, link, created_at')
        .eq('user_id', userId)
        .in('id', notifIds);
      for (const n of notifs || []) notifMap.set(n.id, n);
    }

    const history = (rows || []).map((row) => {
      const linked = row.notification_id ? notifMap.get(row.notification_id) : null;
      return {
        id: row.id,
        notification_id: row.notification_id || null,
        subject: row.subject || (linked?.title ? `ALPASFARM - ${linked.title}` : 'ALPASFARM Notification'),
        recipient: row.recipient || auth.user.email || '',
        category: row.category || linked?.type || 'System',
        severity: row.severity || linked?.severity || 'normal',
        provider: row.provider || null,
        status: row.status,
        attempt_count: Number(row.attempt_count || 1),
        error_message: row.error_message || null,
        sent_at: row.sent_at || null,
        next_retry_at: row.next_retry_at || null,
        created_at: row.created_at,
        link: linked?.link || '/daily-alerts',
      };
    });

    res.status(200).json({ history });
    return;
  }

  if (req.method === 'POST') {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? req.body as Record<string, unknown>
      : {};

    if (action === 'update-preferences') {
      const rl = checkRateLimit(`email-prefs:${userId}`, 30, 60_000);
      if (!rl.allowed) {
        res.status(429).json({ error: 'Too many preference updates.' });
        return;
      }

      const allowedBooleanFields = new Set([
        'email_enabled',
        'health_in_app', 'health_sms', 'health_email',
        'monitoring_in_app', 'monitoring_sms', 'monitoring_email',
        'medication_in_app', 'medication_sms', 'medication_email',
        'vaccination_in_app', 'vaccination_sms', 'vaccination_email',
        'inventory_in_app', 'inventory_sms', 'inventory_email',
        'breeding_in_app', 'breeding_sms', 'breeding_email',
        'sales_in_app', 'sales_sms', 'sales_email',
        'security_in_app', 'security_sms', 'security_email',
        'system_in_app', 'system_sms', 'system_email',
        'critical_bypass',
      ]);

      const patch: Record<string, unknown> = {
        user_id: userId,
        updated_at: new Date().toISOString(),
      };
      for (const [k, v] of Object.entries(body)) {
        if (allowedBooleanFields.has(k) && typeof v === 'boolean') {
          patch[k] = v;
        }
      }

      if (typeof body.min_email_severity === 'string' && ['all', 'normal', 'warning', 'critical'].includes(body.min_email_severity)) {
        patch.min_email_severity = body.min_email_severity;
      }
      if (typeof body.email_frequency === 'string' && ['immediate', 'hourly_digest', 'daily_digest'].includes(body.email_frequency)) {
        patch.email_frequency = body.email_frequency;
      }
      if (typeof body.security_critical_policy === 'string' && ['always_notify', 'respect_preferences'].includes(body.security_critical_policy)) {
        patch.security_critical_policy = body.security_critical_policy;
      }
      if (typeof body.system_critical_policy === 'string' && ['always_notify', 'respect_preferences'].includes(body.system_critical_policy)) {
        patch.system_critical_policy = body.system_critical_policy;
      }

      let verificationNotice: string | null = null;
      if (typeof body.notification_email === 'string') {
        const requestedEmail = body.notification_email.trim().toLowerCase();
        const accountEmail = (auth.user.email || '').trim().toLowerCase();
        if (!requestedEmail || requestedEmail === accountEmail) {
          patch.notification_email = accountEmail || null;
          patch.pending_notification_email = null;
          patch.notification_email_verified = Boolean(auth.user.email_confirmed_at || auth.user.app_metadata?.provider === 'google');
          patch.notification_email_verified_at = patch.notification_email_verified ? new Date().toISOString() : null;
        } else {
          if (!EMAIL_RE.test(requestedEmail) || requestedEmail.length > 320) {
            res.status(400).json({ error: 'Ilagay ang wastong format ng email address.' });
            return;
          }
          const verifyToken = createNotificationEmailVerifyToken(userId, requestedEmail);
          const appOrigin = (process.env.APP_URL || process.env.VITE_APP_URL || DEFAULT_APP_ORIGIN).trim().replace(/\/+$/, '');
          const verifyUrl = `${appOrigin}/api/notifications/history?action=verify-email&token=${encodeURIComponent(verifyToken)}`;
          const tpl = buildEmailTemplate({
            title: 'Kumpirmahin ang Iyong Notification Email Address',
            message: `Hiniling mong itakda ang ${requestedEmail} bilang email receiver para sa iyong AlpasFarm farm notifications.\n\nI-click ang button sa ibaba upang kumpirmahin na sa iyo ang inbox na ito.`,
            category: 'Account & Security Alerts',
            severity: 'info',
            actionUrl: verifyUrl,
            actionLabel: 'Verify Notification Email',
            recommendedAction: 'Kung hindi ikaw ang humiling nito, huwag pindutin ang link.',
          });
          const sendRes = await dispatchEmail(
            requestedEmail,
            'ALPASFARM - Verify Your Notification Email Address',
            tpl.html,
            tpl.text,
          );
          if (sendRes.success) {
            patch.pending_notification_email = requestedEmail;
            verificationNotice = `Nagpadala ng verification link sa ${requestedEmail}. Buksan ito upang ma-activate ang bagong email.`;
          } else {
            patch.pending_notification_email = requestedEmail;
            verificationNotice = `Nai-save bilang pending (${requestedEmail}), ngunit hindi naipadala ang verification email: ${sendRes.error}`;
          }
        }
      }

      const legacyKeys = new Set([
        'user_id', 'updated_at',
        'health_in_app', 'health_sms', 'health_email',
        'inventory_in_app', 'inventory_sms', 'inventory_email',
        'breeding_in_app', 'breeding_sms', 'breeding_email',
        'vaccination_in_app', 'vaccination_sms', 'vaccination_email',
        'medication_in_app', 'medication_sms', 'medication_email',
        'sales_in_app', 'sales_sms', 'sales_email',
        'system_in_app', 'system_sms', 'system_email',
        'critical_bypass',
      ]);

      let { data: savedRow, error: saveErr } = await supabase
        .from('notification_preferences')
        .upsert(patch, { onConflict: 'user_id' })
        .select('*')
        .maybeSingle();

      if (saveErr && isMissingColumnError(saveErr)) {
        const fallbackPatch: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(patch)) {
          if (legacyKeys.has(k)) fallbackPatch[k] = v;
        }
        const retrySave = await supabase
          .from('notification_preferences')
          .upsert(fallbackPatch, { onConflict: 'user_id' })
          .select('*')
          .maybeSingle();
        savedRow = retrySave.data;
        saveErr = retrySave.error;
      }

      if (saveErr) {
        res.status(500).json({ error: saveErr.message || 'Hindi na-save ang email preferences.' });
        return;
      }

      res.status(200).json({
        success: true,
        preferences: { ...DEFAULT_EMAIL_PREFERENCES, ...(savedRow || patch) },
        verificationNotice,
      });
      return;
    }

    if (action === 'retry') {
      const rl = checkRateLimit(`email-retry:${userId}`, 15, 60_000);
      if (!rl.allowed) {
        res.status(429).json({ error: 'Too many retry requests. Please wait a minute.' });
        return;
      }

      const deliveryId = typeof body.deliveryId === 'string' ? body.deliveryId.trim() : '';
      if (!deliveryId) {
        res.status(400).json({ error: 'deliveryId is required.' });
        return;
      }

      const { data: row, error: fetchErr } = await supabase
        .from('notification_deliveries')
        .select('*')
        .eq('id', deliveryId)
        .eq('user_id', userId)
        .eq('channel', 'email')
        .maybeSingle();

      if (fetchErr || !row) {
        res.status(404).json({ error: 'Email delivery record not found for your account.' });
        return;
      }

      const ctx = await resolveUserEmailContext(adminDb, userId, verifiedAuthEmail);
      const targetEmail = ctx.email || String(row.recipient || '').trim();
      if (!targetEmail) {
        res.status(400).json({ error: 'Walang verified email address sa iyong account.' });
        return;
      }

      let title = String(row.subject || 'ALPASFARM Alert').replace(/^ALPASFARM\s*-\s*/i, '');
      let message = title;
      let link = '/daily-alerts';
      let categoryLabel = String(row.category || 'System');
      let severity = (row.severity || 'normal') as 'info' | 'normal' | 'warning' | 'critical';

      if (row.notification_id) {
        const { data: notif } = await supabase
          .from('notifications')
          .select('title, message, description, link, type, severity')
          .eq('id', row.notification_id)
          .eq('user_id', userId)
          .maybeSingle();
        if (notif) {
          title = notif.title || title;
          message = notif.message || notif.description || message;
          link = notif.link || link;
          categoryLabel = notif.type || categoryLabel;
          severity = (notif.severity || severity) as typeof severity;
        }
      }

      const appOrigin = (process.env.APP_URL || process.env.VITE_APP_URL || DEFAULT_APP_ORIGIN).trim().replace(/\/+$/, '');
      const actionUrl = link.startsWith('http') ? link : `${appOrigin}${link.startsWith('/') ? '' : '/'}${link}`;
      const tpl = buildEmailTemplate({ title, message, category: categoryLabel, actionUrl, severity });
      const subject = `ALPASFARM - ${title}`;
      const nextAttempt = Number(row.attempt_count || 0) + 1;
      const result = await dispatchEmail(targetEmail, subject, tpl.html, tpl.text, {
        idempotencyKey: `retry:${row.id}:a${nextAttempt}`,
      });

      const outcome = await persistEmailDeliveryOutcome(adminDb, {
        deliveryId: row.id,
        userId,
        notificationId: row.notification_id,
        recipient: targetEmail,
        subject,
        categoryLabel,
        severity,
        idempotencyKey: row.idempotency_key || `delivery:${row.id}`,
        attemptCount: nextAttempt,
        maxAttempts: Math.max(Number(row.max_attempts || 3), nextAttempt),
        result,
      });

      res.status(200).json({
        success: outcome.emailStatus === 'sent',
        status: outcome.emailStatus,
        error: outcome.error || null,
      });
      return;
    }

    if (action === 'process-user-queue') {
      const rl = checkRateLimit(`email-user-queue:${userId}`, 10, 60_000);
      if (!rl.allowed) {
        res.status(429).json({ error: 'Too many queue flush requests. Please wait a minute.' });
        return;
      }
      const stats = await processEmailDeliveryQueue(adminDb, { userId });
      res.status(200).json({ success: true, stats });
      return;
    }

    if (action === 'process-queue') {
      const { data: profile } = await supabase.from('profiles').select('role').eq('id', userId).maybeSingle();
      if (!profile || !['system_admin', 'super_admin'].includes(profile.role)) {
        res.status(403).json({ error: 'Only admins can trigger global queue processing manually.' });
        return;
      }
      const stats = await processEmailDeliveryQueue();
      res.status(200).json({ success: true, stats });
      return;
    }

    res.status(400).json({ error: 'Unsupported history action.' });
    return;
  }

  res.status(405).json({ error: 'Method not allowed.' });
}
