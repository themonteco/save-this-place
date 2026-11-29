// Save This Place service worker.
// Its one job: let the app open and work when there is no signal.
//
// Rules:
//  - The page itself is always fetched fresh when online, so updates arrive
//    immediately. The saved copy is used only when the network fails.
//  - Built files under /assets/ have unique names per version, so a saved
//    copy is always correct and is served instantly.
//  - Nothing from /api/, the database, or other sites is ever cached.

const VERSION = 'stp-v2';
const SHELL = `${VERSION}-shell`;
const STATIC = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'];

async function precache() {
  const cache = await caches.open(SHELL);
  await Promise.all(STATIC.map(async (path) => {
    try {
      const res = await fetch(path, { cache: 'no-store' });
      if (res.ok) await cache.put(path, res.clone());
      if (path === '/' && res.ok) {
        // Save the script and style files the page needs, so the very first
        // offline open works even if they were loaded before this worker existed.
        const html = await res.text();
        const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
        await Promise.all([...new Set(assets)].map(async (asset) => {
          try { const r = await fetch(asset); if (r.ok) await cache.put(asset, r); } catch (e) {}
        }));
      }
    } catch (e) { /* offline during install: fine, try again next time */ }
  }));
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names.filter((n) => n.startsWith('stp-') && !n.startsWith(VERSION)).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

function timeout(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms));
}

async function pageRequest(request) {
  const cache = await caches.open(SHELL);
  try {
    // Give the network a few seconds, then fall back to the saved copy so a
    // weak signal never leaves a blank screen.
    const res = await Promise.race([fetch(request), timeout(4000)]);
    if (res && res.ok) cache.put('/', res.clone());
    return res;
  } catch (e) {
    const saved = await cache.match('/');
    if (saved) return saved;
    // Nothing saved yet: wait for the network for as long as it takes.
    return fetch(request);
  }
}

async function assetRequest(request) {
  const cache = await caches.open(SHELL);
  // Built files have a unique name per version, so the name alone identifies them (ignore Vary headers).
  const saved = await cache.match(request, { ignoreVary: true });
  if (saved) return saved;
  const res = await fetch(request);
  if (res && res.ok) cache.put(request, res.clone());
  return res;
}

async function staticRequest(request) {
  const cache = await caches.open(SHELL);
  try {
    const res = await fetch(request);
    if (res && res.ok) cache.put(request, res.clone());
    return res;
  } catch (e) {
    const saved = await cache.match(request, { ignoreVary: true });
    if (saved) return saved;
    throw e;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') { event.respondWith(pageRequest(request)); return; }
  if (url.pathname.startsWith('/assets/')) { event.respondWith(assetRequest(request)); return; }
  if (STATIC.includes(url.pathname)) { event.respondWith(staticRequest(request)); return; }
});
