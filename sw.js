/**
 * Equilibria Service Worker
 * Offline-first caching with strictly prefix-scoped cleanup.
 * Cache name: equilibria-v10
 * Cleanup: only deletes caches starting with 'equilibria-'
 */

const CACHE_NAME = 'equilibria-v10';
const CACHE_PREFIX = 'equilibria-';

const PRECACHE_URLS = [
  './',
  './index.html',
  './src/ui/styles.css',
  './src/ui/app.js',
  './src/ui/charts.js',
  './src/ui/verdict.js',
  './src/ui/walkthrough.js',
  './src/ui/params.js',
  './src/ui/format.js',
  './src/ui/chart-contrast.js',
  './src/ui/sensitivity-panel.js',
  './src/engine/ode.js',
  './src/engine/models.js',
  './src/engine/sensitivity.js',
  './src/engine/export.js',
];

// Install: precache core assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(PRECACHE_URLS))
      .then(() => self.skipWaiting())
  );
});

// Activate: clean up old equilibria-prefixed caches only
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames
            .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
            .map((name) => caches.delete(name))
        );
      })
      .then(() => self.clients.claim())
  );
});

// Fetch: cache-first strategy with network fallback.
// All cache reads go through caches.open(CACHE_NAME) so nothing outside the
// Equilibria cache namespace is ever matched or served.
self.addEventListener('fetch', (event) => {
  // Only handle GET requests
  if (event.request.method !== 'GET') return;

  // Only handle same-origin requests
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Open the named cache once per fetch; every read and write stays in scope.
  const cachePromise = caches.open(CACHE_NAME);

  // Register event.waitUntil synchronously during fetch dispatch (never inside
  // a .then callback, which throws InvalidStateError in real browsers).
  let settleCacheWrite;
  const cacheWritePromise = new Promise((resolve) => {
    settleCacheWrite = resolve;
  });
  event.waitUntil(cacheWritePromise);

  event.respondWith(
    cachePromise
      .then((cache) => cache.match(event.request, { ignoreSearch: true }))
      .then((cachedResponse) => {
        if (cachedResponse) {
          settleCacheWrite();
          return cachedResponse;
        }
        return fetch(event.request)
          .then((networkResponse) => {
            // Cache successful responses while keeping the worker alive via the
            // synchronously registered cacheWritePromise. A quota error must
            // never break serving the response, so swallow it.
            if (networkResponse.ok) {
              const responseClone = networkResponse.clone();
              cachePromise
                .then((cache) => cache.put(event.request, responseClone))
                .catch(() => {})
                .then(settleCacheWrite, settleCacheWrite);
            } else {
              settleCacheWrite();
            }
            return networkResponse;
          })
          .catch(() => {
            settleCacheWrite();
            // Offline fallback for navigation requests only
            if (event.request.mode === 'navigate') {
              return cachePromise.then((cache) =>
                cache.match('./index.html', { ignoreSearch: true })
              );
            }
            return new Response('Offline', { status: 503 });
          });
      })
  );
});
