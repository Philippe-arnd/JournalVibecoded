// Service worker: PWA installability plus an app-shell cache, so the app starts from disk and
// still opens offline (the timeline then comes from its IndexedDB copy, utils/entryCache.js).
// Never touches API calls, cross-origin requests or non-GET methods.
const CACHE_NAME = 'journal-shell-v3';
// Live dictation's language packs (src/speech/): large, and managed by the app itself.
const SPEECH_CACHE_PREFIX = 'journal-speech-';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name !== CACHE_NAME && !name.startsWith(SPEECH_CACHE_PREFIX))
      .map((name) => caches.delete(name)));
    await clients.claim();
  })());
});

async function cacheFirst(request) {
  const cache = await caches.open(CACHE_NAME);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  if (response.ok) cache.put(request, response.clone());
  return response;
}

// Pages: always the network when it answers (a new release lands at once), the cached shell
// when offline.
async function networkFirstShell(request) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put('/index.html', response.clone());
    return response;
  } catch (error) {
    const shell = await cache.match('/index.html');
    if (shell) return shell;
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);

  // Only same-origin GETs. Everything else (the API on another subdomain, analytics POSTs) goes
  // straight to the network: proxying them through respondWith() breaks CORS preflights and
  // fails with NS_ERROR_INTERCEPTION_FAILED.
  if (url.origin !== self.location.origin || event.request.method !== 'GET') return;
  // Same-origin /api (the health probe): untouched, crucial for auth and SSL/CORS.
  if (url.pathname.startsWith('/api')) return;
  // The API guide is not a page of the app: it must not replace the cached shell.
  if (url.pathname === '/llms.txt') return;

  if (url.pathname.startsWith('/assets/')) {
    // Hashed file names: a cached copy is always the right one.
    event.respondWith(cacheFirst(event.request));
  } else if (event.request.mode === 'navigate') {
    event.respondWith(networkFirstShell(event.request));
  }
  // Anything else (icons, manifest): the browser's normal handling.
});
