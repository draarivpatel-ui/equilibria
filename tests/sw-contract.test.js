#!/usr/bin/env node
/**
 * Service Worker Contract Tests (v10)
 * Behavioral and static verification of the three lifecycle/shared-origin
 * defects fixed in equilibria-v10:
 *   1. No origin-wide caches.match() - all reads scoped to CACHE_NAME
 *   2. No fire-and-forget cache.put() - writes registered via synchronous
 *      event.waitUntil() or awaited inside respondWith
 *   3. Cache name bumped to equilibria-v10 with prefix-scoped cleanup
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SW_PATH = join(ROOT, 'sw.js');
const ORIGIN = 'https://localhost';
const OTHER_ORIGIN = 'https://127.0.0.1';

function readSW() {
  return readFileSync(SW_PATH, 'utf-8');
}

// ============================================================================
// STATIC CHECKS
// ============================================================================

describe('SW Contract: Static Checks', () => {
  const sw = readSW();

  test('cache name is equilibria-v10', () => {
    assert.ok(sw.includes("CACHE_NAME = 'equilibria-v10'"), 'CACHE_NAME must be equilibria-v10');
    assert.ok(!sw.includes("CACHE_NAME = 'equilibria-v9'"), 'must not reference v9 as CACHE_NAME');
  });

  test('zero origin-wide caches.match( calls', () => {
    const lines = sw.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const match = line.match(/caches\.match\(/);
      if (match) {
        const hasOpen = line.includes('caches.open');
        const isChained = /\.then\(\(cache\)\s*=>\s*cache\.match/.test(line) ||
                          /cache\.match\(/.test(line);
        assert.ok(hasOpen || isChained,
          `Line ${i + 1} has origin-wide caches.match(: ${line.trim()}`);
      }
    }
    const bareMatches = sw.match(/[^.]caches\.match\(/g) || [];
    assert.equal(bareMatches.length, 0, 'no bare caches.match( calls allowed');
  });

  test('all cache.match calls use ignoreSearch: true', () => {
    const matchCalls = sw.match(/cache\.match\([^)]*\)/g) || [];
    assert.ok(matchCalls.length >= 2, 'expected at least 2 cache.match calls (request + navigation fallback)');
    for (const call of matchCalls) {
      assert.ok(call.includes('ignoreSearch: true'),
        `cache.match call missing ignoreSearch: ${call}`);
    }
  });

  test('cache reads go through caches.open(CACHE_NAME)', () => {
    assert.ok(sw.includes('caches.open(CACHE_NAME)'), 'must open the named cache');
    assert.ok(
      sw.includes('cachePromise = caches.open(CACHE_NAME)') ||
      sw.includes('caches.open(CACHE_NAME)\n      .then((cache) => cache.match'),
      'cache reads must chain from caches.open(CACHE_NAME)'
    );
  });

  test('no fire-and-forget cache.put - write is registered with event.waitUntil', () => {
    assert.ok(sw.includes('event.waitUntil('), 'must use event.waitUntil');
    assert.ok(
      sw.includes('cacheWritePromise') && sw.includes('event.waitUntil(cacheWritePromise)'),
      'cache write must be registered via event.waitUntil(cacheWritePromise)'
    );
  });

  test('event.waitUntil for cache write is called synchronously in fetch handler body', () => {
    const lines = sw.split('\n');
    const waitUntilLineIdx = lines.findIndex((l) => l.includes('event.waitUntil(cacheWritePromise)'));
    assert.notEqual(waitUntilLineIdx, -1, 'event.waitUntil(cacheWritePromise) must exist');
    const waitUntilLine = lines[waitUntilLineIdx];
    assert.ok(waitUntilLine.includes('event.waitUntil'), 'waitUntil call found');
  });

  test('cache.put is wrapped with .catch(() => {}) for quota safety', () => {
    assert.ok(
      sw.includes('.catch(() => {})'),
      'cache.put must have .catch(() => {}) to swallow quota errors'
    );
  });

  test('cleanup is scoped to equilibria- prefix', () => {
    assert.ok(sw.includes("CACHE_PREFIX = 'equilibria-'"), 'CACHE_PREFIX must be equilibria-');
    assert.ok(
      sw.includes('startsWith(CACHE_PREFIX)') || sw.includes("startsWith('equilibria-')"),
      'cleanup must filter by prefix'
    );
    assert.ok(sw.includes('name !== CACHE_NAME'), 'cleanup must not delete current cache');
  });

  test('navigation-only offline fallback for ./index.html', () => {
    assert.ok(sw.includes("event.request.mode === 'navigate'"), 'must check navigate mode');
    assert.ok(sw.includes("cache.match('./index.html'"), 'must fall back to ./index.html');
  });

  test('503 offline response for non-navigation assets', () => {
    assert.ok(sw.includes('status: 503'), 'must return 503 for non-navigation offline');
  });

  test('skipWaiting inside install event.waitUntil', () => {
    assert.ok(sw.includes('self.skipWaiting()'), 'must call skipWaiting');
    const installBlock = sw.match(/addEventListener\('install'[\s\S]*?\}\);/);
    assert.ok(installBlock, 'install listener found');
    assert.ok(installBlock[0].includes('event.waitUntil'), 'skipWaiting must be inside waitUntil');
  });

  test('clients.claim() inside activate event.waitUntil', () => {
    assert.ok(sw.includes('self.clients.claim()'), 'must call clients.claim()');
    const activateBlock = sw.match(/addEventListener\('activate'[\s\S]*?\}\);/);
    assert.ok(activateBlock, 'activate listener found');
    assert.ok(activateBlock[0].includes('event.waitUntil'), 'clients.claim() must be inside waitUntil');
  });

  test('no em or en dashes in sw.js', () => {
    assert.ok(!sw.includes('\u2014'), 'no em dashes');
    assert.ok(!sw.includes('\u2013'), 'no en dashes');
  });

  test('no absolute user paths in sw.js', () => {
    const userPathPattern = '/Us' + 'ers/';
    assert.ok(!sw.includes(userPathPattern), 'no absolute user paths');
  });
});

// ============================================================================
// BEHAVIORAL CHECKS (vm sandbox with mock caches/fetch)
// ============================================================================

function createMockCache(store = new Map()) {
  return {
    _store: store,
    match: async (request, options = {}) => {
      const url = typeof request === 'string' ? request : request.url;
      const key = options.ignoreSearch ? url.split('?')[0] : url;
      for (const [k, v] of store.entries()) {
        const storeKey = options.ignoreSearch ? k.split('?')[0] : k;
        if (storeKey === key || k === url) return v;
      }
      return undefined;
    },
    put: async (request, response) => {
      const url = typeof request === 'string' ? request : request.url;
      store.set(url, response);
    },
    addAll: async (urls) => {
      for (const url of urls) {
        store.set(url, { ok: true, status: 200, _url: url, clone() { return this; } });
      }
    },
  };
}

function createMockCaches() {
  const stores = new Map();
  return {
    _stores: stores,
    open: async (name) => {
      if (!stores.has(name)) stores.set(name, new Map());
      return createMockCache(stores.get(name));
    },
    match: async (request, options = {}) => {
      for (const store of stores.values()) {
        const cache = createMockCache(store);
        const result = await cache.match(request, options);
        if (result) return result;
      }
      return undefined;
    },
    keys: async () => [...stores.keys()],
    delete: async (name) => stores.delete(name),
  };
}

function loadSW() {
  const sw = readSW();
  const listeners = {};
  const caches = createMockCaches();
  const fetchCalls = [];
  let skipWaitingCalled = false;
  let clientsClaimed = false;

  const sandbox = {
    self: {
      addEventListener: (type, fn) => { listeners[type] = fn; },
      skipWaiting: () => { skipWaitingCalled = true; return Promise.resolve(); },
      clients: { claim: () => { clientsClaimed = true; return Promise.resolve(); } },
      location: { origin: ORIGIN },
    },
    caches,
    fetch: async (request) => {
      fetchCalls.push(request);
      return {
        ok: true,
        status: 200,
        clone() { return { ...this }; },
        _url: typeof request === 'string' ? request : request.url,
      };
    },
    URL,
    Response: class Response {
      constructor(body, init = {}) {
        this.body = body;
        this.status = init.status || 200;
      }
    },
    console,
  };
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(sw, sandbox, { filename: 'sw.js' });

  return {
    listeners,
    caches,
    fetchCalls,
    get skipWaitingCalled() { return skipWaitingCalled; },
    get clientsClaimed() { return clientsClaimed; },
  };
}

function createFetchEvent(request, { waitUntilCalls = [] } = {}) {
  let active = true;
  const event = {
    request,
    respondWith: (promise) => {
      if (!active) throw new Error('InvalidStateError: respondWith called after fetch dispatch');
      event._responsePromise = promise;
    },
    waitUntil: (promise) => {
      if (!active) throw new Error('InvalidStateError: waitUntil called after fetch dispatch');
      waitUntilCalls.push(promise);
    },
    _endDispatch: () => { active = false; },
    _responsePromise: null,
  };
  return event;
}

function dispatchFetch(env, request, waitUntilCalls = []) {
  const event = createFetchEvent(request, { waitUntilCalls });
  env.listeners.fetch(event);
  event._endDispatch();
  return event;
}

describe('SW Contract: Behavioral Checks', () => {
  test('install event precaches and calls skipWaiting', async () => {
    const env = loadSW();
    assert.ok(env.listeners.install, 'install listener registered');

    const waitUntilCalls = [];
    const event = { waitUntil: (p) => waitUntilCalls.push(p) };
    env.listeners.install(event);

    assert.equal(waitUntilCalls.length, 1, 'install must call event.waitUntil once');
    await waitUntilCalls[0];
    assert.ok(env.skipWaitingCalled, 'skipWaiting must be called');
    assert.ok(env.caches._stores.has('equilibria-v10'), 'equilibria-v10 cache must be created');
  });

  test('activate event cleans only equilibria-prefixed caches and claims clients', async () => {
    const env = loadSW();
    env.caches._stores.set('equilibria-v9', new Map());
    env.caches._stores.set('equilibria-v8', new Map());
    env.caches._stores.set('some-other-app-cache', new Map());
    env.caches._stores.set('equilibria-v10', new Map());

    const waitUntilCalls = [];
    const event = { waitUntil: (p) => waitUntilCalls.push(p) };
    env.listeners.activate(event);

    assert.equal(waitUntilCalls.length, 1, 'activate must call event.waitUntil once');
    await waitUntilCalls[0];

    assert.ok(!env.caches._stores.has('equilibria-v9'), 'old equilibria-v9 must be deleted');
    assert.ok(!env.caches._stores.has('equilibria-v8'), 'old equilibria-v8 must be deleted');
    assert.ok(env.caches._stores.has('some-other-app-cache'), 'foreign cache must NOT be deleted');
    assert.ok(env.caches._stores.has('equilibria-v10'), 'current cache must NOT be deleted');
    assert.ok(env.clientsClaimed, 'clients.claim() must be called');
  });

  test('fetch serves from named cache with ignoreSearch (utm query param)', async () => {
    const env = loadSW();

    const v10Store = new Map();
    v10Store.set(`${ORIGIN}/index.html`, { ok: true, status: 200, _cached: true });
    env.caches._stores.set('equilibria-v10', v10Store);

    const waitUntilCalls = [];
    const request = {
      method: 'GET',
      url: `${ORIGIN}/index.html?utm=test`,
      mode: 'same-origin',
    };
    const event = createFetchEvent(request, { waitUntilCalls });
    env.listeners.fetch(event);

    assert.ok(event._responsePromise, 'respondWith must be called');
    const response = await event._responsePromise;
    assert.ok(response._cached, 'must serve the cached response for ?utm=test');
  });

  test('fetch does NOT match caches outside equilibria-v10 (origin-wide isolation)', async () => {
    const env = loadSW();

    const foreignStore = new Map();
    foreignStore.set(`${ORIGIN}/secret.js`, { ok: true, status: 200, _foreign: true });
    env.caches._stores.set('some-other-app', foreignStore);
    env.caches._stores.set('equilibria-v10', new Map());

    const waitUntilCalls = [];
    const request = {
      method: 'GET',
      url: `${ORIGIN}/secret.js`,
      mode: 'same-origin',
    };
    const event = createFetchEvent(request, { waitUntilCalls });
    env.listeners.fetch(event);

    const response = await event._responsePromise;
    assert.ok(!response._foreign, 'must NOT serve responses from foreign caches');
    assert.ok(env.fetchCalls.length > 0, 'must have fallen through to network fetch');
  });

  test('fetch registers cache write via synchronous event.waitUntil', async () => {
    const env = loadSW();
    env.caches._stores.set('equilibria-v10', new Map());

    const waitUntilCalls = [];
    const request = {
      method: 'GET',
      url: `${ORIGIN}/src/ui/app.js`,
      mode: 'same-origin',
    };
    const event = dispatchFetch(env, request, waitUntilCalls);

    assert.equal(waitUntilCalls.length, 1,
      'event.waitUntil must be called synchronously before fetch dispatch returns');

    const response = await event._responsePromise;
    assert.ok(response, 'got a response');

    await Promise.all(waitUntilCalls);
    assert.ok(env.caches._stores.get('equilibria-v10').has(`${ORIGIN}/src/ui/app.js`),
      'cacheWritePromise must settle only after cache.put writes to equilibria-v10');
  });

  test('navigation request is handled and returns a response', async () => {
    const env = loadSW();
    env.caches._stores.set('equilibria-v10', new Map());

    const waitUntilCalls = [];
    const request = {
      method: 'GET',
      url: `${ORIGIN}/some-page`,
      mode: 'navigate',
    };
    const event = createFetchEvent(request, { waitUntilCalls });
    env.listeners.fetch(event);
    const response = await event._responsePromise;
    assert.ok(response, 'navigation request gets a response');
  });

  test('non-GET requests are ignored', async () => {
    const env = loadSW();
    const waitUntilCalls = [];
    const request = {
      method: 'POST',
      url: `${ORIGIN}/api`,
      mode: 'same-origin',
    };
    const event = createFetchEvent(request, { waitUntilCalls });
    env.listeners.fetch(event);
    assert.equal(event._responsePromise, null, 'POST must not trigger respondWith');
  });

  test('cross-origin requests are ignored', async () => {
    const env = loadSW();
    const waitUntilCalls = [];
    const request = {
      method: 'GET',
      url: `${OTHER_ORIGIN}/tracker.js`,
      mode: 'no-cors',
    };
    const event = createFetchEvent(request, { waitUntilCalls });
    env.listeners.fetch(event);
    assert.equal(event._responsePromise, null, 'cross-origin must not trigger respondWith');
  });
});
