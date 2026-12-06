import { supabase } from './supabase';

export interface PushSyncResult {
  ok: boolean;
  reason?: 'unsupported' | 'denied' | 'prompt_needed' | 'missing_key' | 'unauthenticated' | 'error';
  subscribed?: boolean;
  error?: string;
}

export function isWebPushSupported(): boolean {
  return (
    typeof window !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window
  );
}

export function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

let cachedVapidPublicKey: string | null = null;

export async function fetchVapidPublicKey(): Promise<string> {
  const envKey = String(import.meta.env.VITE_VAPID_PUBLIC_KEY || '').trim();
  if (envKey) {
    cachedVapidPublicKey = envKey;
    return envKey;
  }
  if (cachedVapidPublicKey) return cachedVapidPublicKey;
  try {
    const res = await fetch('/api/push', { method: 'GET', cache: 'no-store' });
    if (!res.ok) return '';
    const data = await res.json().catch(() => ({}));
    const key = typeof data?.publicKey === 'string' ? data.publicKey.trim() : '';
    if (key) cachedVapidPublicKey = key;
    return key;
  } catch {
    return '';
  }
}

async function persistSubscriptionOnServer(subscription: PushSubscriptionJSON): Promise<boolean> {
  const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  const token = data?.session?.access_token;
  if (!token) return false;

  const res = await fetch('/api/push', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      subscription,
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'Browser',
    }),
  });
  return res.ok;
}

/**
 * Subscribe this device/PWA to true background Web Push notifications.
 * Notifications delivered through this channel appear even when the browser tab/app is closed.
 */
export async function ensureWebPushSubscribed(requestPermission: boolean = false): Promise<PushSyncResult> {
  if (!isWebPushSupported()) {
    return { ok: false, reason: 'unsupported' };
  }

  let permission = Notification.permission;
  if (permission === 'denied') {
    return { ok: false, reason: 'denied' };
  }

  if (permission === 'default') {
    if (!requestPermission) {
      return { ok: false, reason: 'prompt_needed' };
    }
    permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      return { ok: false, reason: permission === 'denied' ? 'denied' : 'prompt_needed' };
    }
  }

  const { data: sessionRes } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  if (!sessionRes?.session?.access_token) {
    return { ok: false, reason: 'unauthenticated' };
  }

  const publicKey = await fetchVapidPublicKey();
  if (!publicKey) {
    return { ok: false, reason: 'missing_key', error: 'Hindi pa handa ang VAPID push key sa server.' };
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    if (!registration.pushManager) {
      return { ok: false, reason: 'unsupported' };
    }

    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey) as unknown as BufferSource,
      });
    }

    const ok = await persistSubscriptionOnServer(subscription.toJSON());
    return ok ? { ok: true, subscribed: true } : { ok: false, reason: 'error', error: 'Hindi nai-save ang subscription sa server.' };
  } catch (err) {
    return {
      ok: false,
      reason: 'error',
      error: err instanceof Error ? err.message : 'Hindi ma-activate ang background push notifications.',
    };
  }
}

export async function getCurrentWebPushStatus(): Promise<{
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  subscribed: boolean;
}> {
  if (!isWebPushSupported()) {
    return { supported: false, permission: 'unsupported', subscribed: false };
  }
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return {
      supported: true,
      permission: Notification.permission,
      subscribed: Boolean(sub && Notification.permission === 'granted'),
    };
  } catch {
    return { supported: true, permission: Notification.permission, subscribed: false };
  }
}

export async function unsubscribeWebPush(): Promise<boolean> {
  if (!isWebPushSupported()) return false;
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return true;

    const endpoint = sub.endpoint;
    await sub.unsubscribe().catch(() => {});

    const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
    const token = data?.session?.access_token;
    if (token) {
      await fetch('/api/push', {
        method: 'DELETE',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ endpoint }),
      }).catch(() => {});
    }
    return true;
  } catch {
    return false;
  }
}

export async function sendServerTestPush(): Promise<{
  ok: boolean;
  sent?: number;
  message?: string;
  error?: string;
}> {
  const syncRes = await ensureWebPushSubscribed(true);
  if (!syncRes.ok) {
    return {
      ok: false,
      error: syncRes.reason === 'denied'
        ? 'Naka-block ang notifications sa browser settings. Paki-allow muna.'
        : (syncRes.error || 'Hindi naka-activate ang background push notifications.'),
    };
  }

  const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
  const token = data?.session?.access_token;
  if (!token) {
    return { ok: false, error: 'Kailangang naka-sign in bago mag-test push.' };
  }

  const res = await fetch('/api/push?action=test', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ action: 'test' }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    return { ok: false, error: payload?.error || 'Nabigo ang pagpapadala ng test push.' };
  }
  return {
    ok: Boolean(payload.ok),
    sent: Number(payload.sent || 0),
    message: payload.message,
    error: payload.ok ? undefined : payload.message,
  };
}
