/**
 * Equilibria Service Worker
 * Offline-first caching with strictly prefix-scoped cleanup.
 * Cache name: equilibria-v7
 * Cleanup: only deletes caches starting with 'equilibria-'
 */

const CACHE_NAME = 'equilibria-v7';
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

// Fetch: cache-first strategy with network fallback
self.addEventListener('fetch', (event) => {
  // Only handle GET requests
  if (event.request.method !== 'GET') return;

  // Only handle same-origin requests
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    caches.match(event.request)
      .then((cachedResponse) => {
        if (cachedResponse) {
          return cachedResponse;
        }
        return fetch(event.request)
          .then((networkResponse) => {
            // Cache successful responses
            if (networkResponse.ok) {
              const responseClone = networkResponse.clone();
              caches.open(CACHE_NAME)
                .then((cache) => cache.put(event.request, responseClone));
            }
            return networkResponse;
          })
          .catch(() => {
            // Offline fallback for navigation requests
            if (event.request.mode === 'navigate') {
              return caches.match('./index.html');
            }
            return new Response('Offline', { status: 503 });
          });
      })
  );
});
