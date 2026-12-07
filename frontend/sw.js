'use strict';

const CACHE_VERSION = 'sortiq-v1';

const PRECACHE_URLS = [
  './',
  './index.html',
  './offline.html',
  './manifest.json',
  './css/variables.css',
  './css/styles.css',
  './js/state.js',
  './js/offline-auditor.js',
  './js/db.js',
  './js/api.js',
  './js/scanner.js',
  './js/rules.js',
  './js/impact.js',
  './js/quiz.js',
  './js/app.js',
  './data/offline_rules.json',
  './assets/icon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_VERSION);
      await cache.addAll(PRECACHE_URLS);
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

function isAppCodeOrDocument(url, isNavigate) {
  if (isNavigate) return true;
  if (url.origin !== self.location.origin) return false;
  return /\.(?:html|css|js|json|webmanifest)$/i.test(url.pathname || '') || url.pathname === '/';
}

async function handleAppNetworkFirst(request, isNavigate) {
  try {
    const netResp = await fetch(request, { cache: 'no-store' });
    if (netResp && netResp.status === 200) {
      const cache = await caches.open(CACHE_VERSION);
      cache.put(request, netResp.clone());
    }
    return netResp;
  } catch (_err) {
    const cached = await caches.match(request, { ignoreSearch: isNavigate });
    if (cached) return cached;
    if (isNavigate) {
      return (await caches.match('./index.html')) || (await caches.match('./offline.html'));
    }
    return new Response('Offline', { status: 503 });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/')) return;
  if (url.origin === self.location.origin) {
    const isNavigate = request.mode === 'navigate';
    if (isAppCodeOrDocument(url, isNavigate)) {
      event.respondWith(handleAppNetworkFirst(request, isNavigate));
    } else {
      event.respondWith(
        caches.match(request).then((c) => c || fetch(request))
      );
    }
  }
});
