import type { VercelRequest, VercelResponse } from '@vercel/node';
import { applyApiCors } from '../_lib/cors';
import {
  processEmailDeliveryQueue,
  runAutomatedSystemHealthChecks,
} from '../_lib/emailNotifications';
import { syncBreedingDueAlertsIfNeeded } from '../_lib/breedingAlertSync';
import { syncTodayScheduledAlerts } from '../_lib/scheduledTodaySync';
import { checkRateLimit } from '../_lib/rateLimit';
import { authenticateSupabaseRequest } from '../_lib/supabaseAuth';
import { getSupabaseServiceRole } from '../_lib/supabaseServer';
import {
  dispatchWebPushToUser,
  getVapidPublicKey,
  isWebPushConfigured,
  removeUserPushSubscription,
  saveUserPushSubscription,
} from '../_lib/webPush';

function getAction(req: VercelRequest): string {
  const raw = req.query?.action || req.body?.action || '';
  return String(Array.isArray(raw) ? raw[0] : raw).trim().toLowerCase();
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  applyApiCors(req, res);
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  const action = getAction(req);
  const adminClient = getSupabaseServiceRole();

  // ── GET: Return VAPID Public Key OR run background cron sweep ───────────────
  if (req.method === 'GET') {
    if (action === 'cron') {
      const cronSecret = (process.env.CRON_SECRET || '').trim();
      const authHeader = String(req.headers.authorization || '');
      const isVercelCron = Boolean(req.headers['x-vercel-cron']);
      const secretValid = cronSecret ? authHeader === `Bearer ${cronSecret}` : isVercelCron;

      if (!secretValid && process.env.VERCEL === '1') {
        res.status(401).json({ error: 'Unauthorized cron trigger.' });
        return;
      }

      const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim();
      const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_KEY || '').trim();
      if (supabaseUrl && serviceKey) {
        await syncBreedingDueAlertsIfNeeded(supabaseUrl, serviceKey).catch(() => {});
      }
      const scheduledToday = await syncTodayScheduledAlerts(adminClient).catch(() => null);
      await runAutomatedSystemHealthChecks().catch(() => {});
      const queueRes = await processEmailDeliveryQueue(adminClient).catch(() => ({
        scannedNotifications: 0,
        processed: 0,
        sent: 0,
        retrying: 0,
        failed: 0,
      }));
      res.status(200).json({ ok: true, scheduledToday, worker: queueRes });
      return;
    }

    res.status(200).json({
      ok: true,
      configured: isWebPushConfigured(),
      publicKey: getVapidPublicKey(),
    });
    return;
  }

  // ── Authenticated actions (Subscribe / Test / Unsubscribe) ─────────────────
  const auth = await authenticateSupabaseRequest(req.headers.authorization);
  if (!auth.ok) {
    res.status(auth.status).json({ error: auth.error });
    return;
  }

  if (!adminClient) {
    res.status(503).json({ error: 'Hindi available ang push notification storage sa server.' });
    return;
  }

  const userId = auth.user.id;

  if (req.method === 'POST') {
    if (action === 'test') {
      const rl = checkRateLimit(`webpush-test:${userId}`, 6, 60_000);
      if (!rl.allowed) {
        res.setHeader('Retry-After', String(rl.retryAfterSeconds));
        res.status(429).json({ error: 'Maghintay ng ilang segundo bago mag-test push muli.' });
        return;
      }

      if (!isWebPushConfigured()) {
        res.status(503).json({ error: 'Hindi pa naka-configure ang Web Push VAPID keys sa server.' });
        return;
      }

      const result = await dispatchWebPushToUser(adminClient, userId, {
        title: 'ALPASFARM Background Push Aktibo',
        body: 'Matatanggap mo na ang mga alerto ng hayop, camera, at suporta kahit sarado ang app.',
        url: '/daily-alerts',
        tag: `alpas-test-push-${userId}`,
        priority: 'Normal',
      });

      res.status(200).json({
        ok: result.sent > 0,
        ...result,
        message: result.sent > 0
          ? `Naipadala ang background push sa ${result.sent} device.`
          : 'Walang aktibong push subscription ang natagpuan. I-enable muna ang Notifications sa device na ito.',
      });
      return;
    }

    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};
    const subscription = body.subscription ?? body;
    const userAgent = typeof body.userAgent === 'string'
      ? body.userAgent
      : String(req.headers['user-agent'] || 'Web Browser');

    const saved = await saveUserPushSubscription(adminClient, userId, subscription, userAgent);
    if (!saved.ok) {
      res.status(400).json({ error: saved.error });
      return;
    }

    res.status(200).json({ ok: true, endpointHash: saved.endpointHash });
    return;
  }

  if (req.method === 'DELETE') {
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body)
      ? (req.body as Record<string, unknown>)
      : {};
    const endpoint = typeof body.endpoint === 'string' ? body.endpoint : '';
    await removeUserPushSubscription(adminClient, userId, endpoint);
    res.status(200).json({ ok: true });
    return;
  }

  res.status(405).json({ error: 'Method not allowed.' });
}
