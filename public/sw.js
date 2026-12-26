const SHELL_CACHE = 'epoca-ar-shell-v10';
const TOUR_MEDIA_CACHE = 'epoca-ar-media-v2';

const APP_SHELL_URLS = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(APP_SHELL_URLS))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== SHELL_CACHE && key !== TOUR_MEDIA_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'CACHE_TOUR_MEDIA' && Array.isArray(event.data.urls)) {
    const urls = event.data.urls.filter((u) => typeof u === 'string' && !u.startsWith('data:'));
    event.waitUntil(
      caches.open(TOUR_MEDIA_CACHE).then(async (cache) => {
        const results = await Promise.allSettled(
          urls.map(async (url) => {
            const res = await fetch(url, { mode: 'cors' }).catch(() => fetch(url));
            if (res && res.ok) {
              await cache.put(url, res.clone()).catch(() => {});
            }
          })
        );
        const cachedCount = results.filter((r) => r.status === 'fulfilled').length;
        if (event.source && 'postMessage' in event.source) {
          event.source.postMessage({
            type: 'CACHE_TOUR_MEDIA_DONE',
            tourId: event.data.tourId,
            cachedCount,
          });
        }
      })
    );
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept API, MediaPipe large WASM/TFLite files, or Firebase/Auth hosts
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/mediapipe/') ||
    url.hostname.includes('googleapis.com') ||
    url.hostname.includes('firebaseapp.com') ||
    url.hostname.includes('firebaseio.com')
  ) {
    return;
  }

  // Cache-first for historical images and app icons
  if (url.pathname.startsWith('/images/') || url.pathname.startsWith('/icons/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches
              .open(TOUR_MEDIA_CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
          }
          return response;
        });
      })
    );
    return;
  }

  // Network-first with cache fallback for same-origin navigation and static bundles
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok && response.status === 200) {
            const copy = response.clone();
            caches
              .open(SHELL_CACHE)
              .then((cache) => cache.put(request, copy))
              .catch(() => {});
          }
          return response;
        })
        .catch(() =>
          caches
            .match(request)
            .then((cached) => cached || (request.mode === 'navigate' ? caches.match('/') : undefined))
        )
    );
  }
});
