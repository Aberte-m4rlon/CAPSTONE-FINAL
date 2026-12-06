import { createHash } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type * as WebPushNamespace from 'web-push';

type WebPushClient = typeof WebPushNamespace;
let cachedWebPush: WebPushClient | null = null;

async function getWebPushClient(): Promise<WebPushClient> {
  if (cachedWebPush) return cachedWebPush;
  // Static hint so Vercel NFT includes web-push in the serverless bundle without calling require() on ESM.
  try {
    if (false) require.resolve('web-push');
  } catch {
    // Ignore in ESM contexts
  }
  const runtimeImport = new Function('specifier', 'return import(specifier)') as (
    specifier: string,
  ) => Promise<WebPushClient & { default?: WebPushClient }>;
  const mod = await runtimeImport('web-push');
  cachedWebPush = (mod?.default || mod) as WebPushClient;
  return cachedWebPush;
}

export interface StoredPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface WebPushPayload {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  priority?: string;
}

let vapidConfiguredForKey: string | null = null;

export function getVapidPublicKey(): string {
  return (process.env.VAPID_PUBLIC_KEY || process.env.VITE_VAPID_PUBLIC_KEY || '').trim();
}

function getVapidPrivateKey(): string {
  return (process.env.VAPID_PRIVATE_KEY || '').trim();
}

function getVapidSubject(): string {
  const raw = (process.env.VAPID_SUBJECT || '').trim();
  if (raw.startsWith('mailto:') || raw.startsWith('https://')) return raw;
  return 'mailto:admin@alpasfarm.com';
}

export function isWebPushConfigured(): boolean {
  return Boolean(getVapidPublicKey() && getVapidPrivateKey());
}

async function ensureVapidConfigured(): Promise<WebPushClient | null> {
  const publicKey = getVapidPublicKey();
  const privateKey = getVapidPrivateKey();
  if (!publicKey || !privateKey) return null;
  const webpush = await getWebPushClient();
  const cacheKey = `${publicKey}:${privateKey.slice(0, 6)}`;
  if (vapidConfiguredForKey !== cacheKey) {
    webpush.setVapidDetails(getVapidSubject(), publicKey, privateKey);
    vapidConfiguredForKey = cacheKey;
  }
  return webpush;
}

export function hashPushEndpoint(endpoint: string): string {
  return createHash('sha256').update(endpoint).digest('hex').slice(0, 32);
}

export function validatePushSubscription(raw: unknown): StoredPushSubscription | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  const endpoint = typeof obj.endpoint === 'string' ? obj.endpoint.trim() : '';
  if (!endpoint || endpoint.length > 2000) return null;
  try {
    const parsed = new URL(endpoint);
    if (parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  const keys = obj.keys && typeof obj.keys === 'object' && !Array.isArray(obj.keys)
    ? (obj.keys as Record<string, unknown>)
    : null;
  const p256dh = typeof keys?.p256dh === 'string' ? keys.p256dh.trim() : '';
  const auth = typeof keys?.auth === 'string' ? keys.auth.trim() : '';
  if (!p256dh || !auth || p256dh.length > 512 || auth.length > 256) return null;

  return {
    endpoint,
    expirationTime: typeof obj.expirationTime === 'number' ? obj.expirationTime : null,
    keys: { p256dh, auth },
  };
}

export function foldActivePushSubscriptions(rows: any[]): Array<{
  entityId: string;
  subscription: StoredPushSubscription;
}> {
  const map = new Map<string, { subscription: StoredPushSubscription | null; active: boolean }>();
  const ordered = [...(rows || [])].sort(
    (a, b) => Date.parse(String(a?.created_at || 0)) - Date.parse(String(b?.created_at || 0)),
  );

  for (const row of ordered) {
    if (!row || row.module !== 'WebPush') continue;
    const entityId = String(row.entity_id || '').trim();
    if (!entityId) continue;
    const details = row.details && typeof row.details === 'object' ? row.details : {};

    if (row.action === 'push_subscribe') {
      const sub = validatePushSubscription(details.subscription);
      if (sub) {
        map.set(entityId, { subscription: sub, active: details.active !== false });
      }
    } else if (row.action === 'push_unsubscribe' || row.action === 'push_gone') {
      const existing = map.get(entityId);
      map.set(entityId, { subscription: existing?.subscription || null, active: false });
    }
  }

  const out: Array<{ entityId: string; subscription: StoredPushSubscription }> = [];
  for (const [entityId, entry] of map.entries()) {
    if (entry.active && entry.subscription) {
      out.push({ entityId, subscription: entry.subscription });
    }
  }
  return out;
}

export async function saveUserPushSubscription(
  adminClient: SupabaseClient,
  userId: string,
  rawSubscription: unknown,
  userAgent?: string,
): Promise<{ ok: true; endpointHash: string } | { ok: false; error: string }> {
  const sub = validatePushSubscription(rawSubscription);
  if (!sub) {
    return { ok: false, error: 'Hindi wastong push subscription.' };
  }

  const endpointHash = hashPushEndpoint(sub.endpoint);
  const { error } = await adminClient.from('activity_logs').insert({
    actor_id: userId,
    actor_name: userId,
    farm_user_id: userId,
    module: 'WebPush',
    action: 'push_subscribe',
    entity_id: endpointHash,
    entity_name: (userAgent || 'Browser Device').slice(0, 120),
    status: 'success',
    details: {
      active: true,
      endpoint: sub.endpoint,
      subscription: sub,
      updatedAt: new Date().toISOString(),
    },
  });

  if (error) {
    return { ok: false, error: 'Hindi nai-save ang device push subscription.' };
  }
  return { ok: true, endpointHash };
}

export async function removeUserPushSubscription(
  adminClient: SupabaseClient,
  userId: string,
  endpoint: string,
): Promise<void> {
  const clean = endpoint.trim();
  if (!clean) return;
  const endpointHash = hashPushEndpoint(clean);
  await adminClient.from('activity_logs').insert({
    actor_id: userId,
    actor_name: userId,
    farm_user_id: userId,
    module: 'WebPush',
    action: 'push_unsubscribe',
    entity_id: endpointHash,
    entity_name: 'Push disabled',
    status: 'success',
    details: { active: false, endpoint: clean },
  });
}

export async function dispatchWebPushToUser(
  adminClient: SupabaseClient | null,
  userId: string,
  payload: WebPushPayload,
): Promise<{ sent: number; totalDevices: number; failed: number }> {
  const webpush = adminClient && userId ? await ensureVapidConfigured().catch(() => null) : null;
  if (!adminClient || !userId || !webpush) {
    return { sent: 0, totalDevices: 0, failed: 0 };
  }

  try {
    const { data: rows, error } = await adminClient
      .from('activity_logs')
      .select('id, module, action, entity_id, details, created_at')
      .eq('module', 'WebPush')
      .eq('farm_user_id', userId)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error || !rows?.length) {
      return { sent: 0, totalDevices: 0, failed: 0 };
    }

    const activeSubs = foldActivePushSubscriptions(rows);
    if (activeSubs.length === 0) {
      return { sent: 0, totalDevices: 0, failed: 0 };
    }

    const notificationJson = JSON.stringify({
      title: payload.title.slice(0, 140),
      body: payload.body.slice(0, 400),
      url: payload.url && payload.url.startsWith('/') ? payload.url : '/daily-alerts',
      tag: payload.tag || `alpas-${Date.now()}`,
      priority: payload.priority || 'Normal',
      icon: '/icons/icon-192.png?v=3',
      badge: '/icons/favicon-32.png?v=3',
    });

    const priorityLower = String(payload.priority || '').toLowerCase();
    const urgency = priorityLower === 'critical' || priorityLower === 'high' ? 'high' : 'normal';

    let sent = 0;
    let failed = 0;

    await Promise.all(
      activeSubs.map(async ({ entityId, subscription }) => {
        try {
          await webpush.sendNotification(subscription, notificationJson, {
            TTL: 86_400,
            urgency,
          });
          sent += 1;
        } catch (err: any) {
          failed += 1;
          const statusCode = Number(err?.statusCode || 0);
          if (statusCode === 404 || statusCode === 410) {
            await adminClient.from('activity_logs').insert({
              actor_id: userId,
              actor_name: userId,
              farm_user_id: userId,
              module: 'WebPush',
              action: 'push_gone',
              entity_id: entityId,
              entity_name: `HTTP ${statusCode}`,
              status: 'failure',
              details: { active: false, statusCode },
            }).then(() => {}, () => {});
          }
        }
      }),
    );

    return { sent, totalDevices: activeSubs.length, failed };
  } catch {
    return { sent: 0, totalDevices: 0, failed: 0 };
  }
}
