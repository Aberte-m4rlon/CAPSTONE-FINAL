// ALPASFARM Progressive Web App Service Worker
// Version: 10.0.0
const CACHE_NAME = 'alpasfarm-shell-v34';
const STATIC_CACHE = 'alpasfarm-static-v34';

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
