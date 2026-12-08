// ALPASFARM Progressive Web App Service Worker
// Version: 11.9.0
const CACHE_NAME = 'alpasfarm-shell-v73';
const STATIC_CACHE = 'alpasfarm-static-v73';

// Static assets forming the core application shell
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/manifest.json',
  '/favicon.ico?v=3',
  '/icons/icon-192.png?v=3',
  '/icons/icon-512.png?v=3',
  '/icons/icon-maskable-192.png?v=3',
  '/icons/icon-maskable-512.png?v=3',
  '/icons/apple-touch-icon.png?v=3',
  '/icons/favicon-32.png?v=3'
];

// Installation: Cache App Shell + all built JS/CSS route chunks so every farm page works offline
self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      try {
        const shellCache = await caches.open(CACHE_NAME);
        await shellCache.addAll(APP_SHELL);
      } catch (err) {
        console.warn('[SW] Pre-caching app shell error (non-fatal):', err);
      }
      try {
        const manifestRes = await fetch('/offline-assets.json', { cache: 'no-store' });
        if (manifestRes.ok) {
          const manifest = await manifestRes.json();
          const assets = Array.isArray(manifest?.assets) ? manifest.assets : [];
          if (assets.length > 0) {
            const staticCache = await caches.open(STATIC_CACHE);
            // Cache in batches so one missing/slow asset never blocks the rest
            const BATCH = 10;
            for (let i = 0; i < assets.length; i += BATCH) {
              const slice = assets.slice(i, i + BATCH);
              await Promise.allSettled(
                slice.map(async (assetUrl) => {
                  const cached = await staticCache.match(assetUrl);
                  if (!cached) {
                    const res = await fetch(assetUrl);
                    if (res.ok) await staticCache.put(assetUrl, res);
                  }
                })
              );
            }
          }
        }
      } catch (err) {
        console.warn('[SW] Pre-caching route chunks skipped (non-fatal):', err);
      }
    })()
  );
});

// Activation: Clean up old cache versions
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((name) => {
          if (name !== CACHE_NAME && name !== STATIC_CACHE) {
            console.log('[SW] Deleting old cache:', name);
            return caches.delete(name);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// Update Listener: Activate when user clicks 'I-update'
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Background Web Push Listener: Fires even when the app or browser tabs are closed
self.addEventListener('push', (event) => {
  let payload = {};
  try {
    if (event.data) {
      payload = event.data.json();
    }
  } catch {
    try {
      payload = { body: event.data ? event.data.text() : '' };
    } catch {
      payload = {};
    }
  }

  const title = typeof payload.title === 'string' && payload.title.trim()
    ? payload.title.trim()
    : 'ALPASFARM Paalala';
  const body = typeof payload.body === 'string' && payload.body.trim()
    ? payload.body.trim()
    : 'May bagong abiso o alerto sa iyong bukid.';
  const targetUrl = typeof payload.url === 'string' && payload.url.startsWith('/')
    ? payload.url
    : '/daily-alerts';
  const priority = String(payload.priority || 'Normal');

  const options = {
    body,
    icon: payload.icon || '/icons/icon-192.png?v=3',
    badge: payload.badge || '/icons/favicon-32.png?v=3',
    tag: typeof payload.tag === 'string' && payload.tag ? payload.tag : `alpas-push-${Date.now()}`,
    renotify: true,
    requireInteraction: priority === 'Critical' || priority === 'High',
    vibrate: priority === 'Critical' ? [220, 100, 220, 100, 220] : [160, 80, 160],
    data: {
      url: targetUrl,
      priority,
      receivedAt: Date.now(),
    },
  };

  event.waitUntil(self.registration.showNotification(title, options));
});

// Notification Click: Open or focus ALPASFARM at the alert's destination
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetPath =
    (event.notification && event.notification.data && typeof event.notification.data.url === 'string')
      ? event.notification.data.url
      : '/daily-alerts';
  const resolvedUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windowClients) => {
      for (const client of windowClients) {
        if (client.url && client.url.startsWith(self.location.origin)) {
          if (typeof client.navigate === 'function' && client.url !== resolvedUrl) {
            return client.navigate(resolvedUrl).then((navClient) => (navClient || client).focus());
          }
          if (typeof client.focus === 'function') {
            return client.focus();
          }
        }
      }
      if (typeof self.clients.openWindow === 'function') {
        return self.clients.openWindow(resolvedUrl);
      }
      return undefined;
    })
  );
});

// Keep push subscription fresh if browser rotates keys in the background
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const res = await fetch('/api/push', { cache: 'no-store' });
        if (!res.ok) return;
        const data = await res.json();
        const publicKey = typeof data?.publicKey === 'string' ? data.publicKey.trim() : '';
        if (!publicKey || !self.registration.pushManager) return;

        const padding = '='.repeat((4 - (publicKey.length % 4)) % 4);
        const base64 = (publicKey + padding).replace(/-/g, '+').replace(/_/g, '/');
        const raw = atob(base64);
        const keyBytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i += 1) keyBytes[i] = raw.charCodeAt(i);

        const nextSub = await self.registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyBytes,
        });
        const clientsList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of clientsList) {
          client.postMessage({ type: 'PUSH_SUBSCRIPTION_ROTATED', subscription: nextSub.toJSON() });
        }
      } catch (err) {
        console.warn('[SW] pushsubscriptionchange skipped:', err);
      }
    })()
  );
});

// Fetch Interceptor: Caching Strategies & Strict Security Rules
self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Non-GET requests (mutations, uploads) always go directly to network
  if (req.method !== 'GET') {
    return;
  }

  const url = new URL(req.url);

  // Ignore non-http/https schemes (e.g. chrome-extension, blob, data)
  if (!url.protocol.startsWith('http')) {
    return;
  }

  // =========================================================================
  // STRICT DATA SECURITY & MULTI-TENANCY RULE:
  // NEVER cache API responses, Supabase calls, Auth tokens, or Private data!
  // =========================================================================
  const isSupabase = url.hostname.includes('supabase.co');
  const isLocalApi = url.pathname.startsWith('/api/');
  const isAuthRedirectFlow = url.pathname.startsWith('/api/auth/');
  const isLiveCameraStream = url.pathname.startsWith('/api/camera/stream');
  const isAuthOrPrivate =
    url.pathname.includes('/auth/v1/') ||
    url.pathname.includes('/rest/v1/') ||
    url.pathname.includes('/storage/v1/');

  // Never intercept OAuth / auth API redirects, live MJPEG streams, or Range/MP4 media
  // so browsers handle 302s, HttpOnly cookies, 206 partial content, and streaming natively.
  if (
    isAuthRedirectFlow
    || isLiveCameraStream
    || req.headers.has('range')
    || url.pathname.endsWith('.mp4')
  ) {
    return;
  }

  if (isSupabase || isLocalApi || isAuthOrPrivate) {
    // Network-only, bypass cache completely
    event.respondWith(
      fetch(req).catch(() => {
        return new Response(
          JSON.stringify({
            error: 'Offline',
            message: 'Walang internet connection. Kailangan ng koneksyon para sa impormasyong ito.'
          }),
          {
            status: 503,
            statusText: 'Service Unavailable (Offline)',
            headers: { 'Content-Type': 'application/json' }
          }
        );
      })
    );
    return;
  }

  // 1. Navigation Requests (Page loads / URL routing): Network-First with Cache Fallback
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200) {
            const resClone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
          }
          return networkRes;
        })
        .catch(async () => {
          const cachedNavigate = await caches.match(req);
          if (cachedNavigate) return cachedNavigate;
          const cachedIndex = await caches.match('/index.html');
          if (cachedIndex) return cachedIndex;
          return caches.match('/');
        })
    );
    return;
  }

  // 2. Static Assets (JS, CSS, Images, Icons, Fonts): Stale-While-Revalidate
  const isStaticAsset =
    url.pathname.match(/\.(js|css|png|jpg|jpeg|gif|svg|ico|woff|woff2|ttf|eot)$/) ||
    url.hostname.includes('fonts.googleapis.com') ||
    url.hostname.includes('fonts.gstatic.com');

  if (isStaticAsset) {
    event.respondWith(
      caches.match(req).then((cachedResponse) => {
        const fetchPromise = fetch(req)
          .then((networkResponse) => {
            if (networkResponse && networkResponse.status === 200) {
              const clone = networkResponse.clone();
              caches.open(STATIC_CACHE).then((cache) => cache.put(req, clone));
            }
            return networkResponse;
          })
          .catch(() => cachedResponse);

        return cachedResponse || fetchPromise;
      })
    );
    return;
  }

  // Default fallback: Network with cache fallback
  event.respondWith(
    fetch(req).catch(() => caches.match(req))
  );
});
