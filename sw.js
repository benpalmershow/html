// Service worker: one cache box.
// - site-assets-v9: same-origin JS/other JSON (stale-while-revalidate),
//   and HTML pages, journal/article-index JSON, and markdown bodies
//   (network-first, cache only as offline fallback).
// Financial data JSON is never cached here: it changes daily and must
// never be served stale. CSS/fonts/images from our own origin are also
// left to normal HTTP caching (they are immutable + versioned already).
// Cross-origin cover images are NOT intercepted: the worker's fetch()
// is blocked by the CSP served on sw.js (connect-src 'self' + Google),
// and no-cors <img> responses are opaque (status 0), so the old
// cache-first image path could never populate its cache and answered
// every such cover with a synthetic 404. The browser HTTP cache
// handles those hosts fine on its own.
// Bump the cache name whenever the strategy below changes so old
// entries are discarded on activate.
const ASSET_CACHE = 'site-assets-v9';

self.addEventListener('install', event => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  const keep = [ASSET_CACHE];
  event.waitUntil(
    caches.keys()
      .then(names => Promise.all(
        names.filter(name => !keep.includes(name)).map(name => caches.delete(name))
      ))
      .then(() => clients.claim())
  );
});

function isCacheable(response) {
  return response && response.status === 200;
}

// Serve the cached copy instantly, refresh it in the background for the
// next visit. Used for versioned JS and non-journal JSON, which change on
// deploy rather than minute to minute. Versioned (?v=) JS URLs stay
// correct because each version is its own cache key.
function staleWhileRevalidate(event) {
  event.respondWith((async () => {
    const cache = await caches.open(ASSET_CACHE);
    const cached = await cache.match(event.request);
    const networkFetch = fetch(event.request).then(response => {
      if (isCacheable(response)) cache.put(event.request, response.clone()).catch(() => {});
      return response;
    });
    if (cached) {
      event.waitUntil(networkFetch.catch(() => {}));
      return cached;
    }
    try {
      return await networkFetch;
    } catch (err) {
      return new Response('Network error', { status: 502, statusText: 'Bad Gateway' });
    }
  })());
}

// Pages: always try the network first so deploys show up immediately;
// the cache is only an offline fallback. On a first-ever offline visit
// (nothing cached for this URL) fall back to a cached app shell so the
// reader sees the site chrome instead of a browser error page.
function networkFirst(event) {
  event.respondWith((async () => {
    const cache = await caches.open(ASSET_CACHE);
    try {
      const response = await fetch(event.request);
      if (isCacheable(response)) cache.put(event.request, response.clone());
      return response;
    } catch (err) {
      const cached = await cache.match(event.request);
      if (cached) return cached;
      if (event.request.mode !== 'navigate') {
        return new Response('Offline', { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
      const fallback = await cache.match('/index.html') || await cache.match('/');
      if (fallback) return fallback;
      return new Response('Offline', { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
}

if (self.location.hostname === 'localhost' || self.location.hostname === '127.0.0.1') {
  // No caching during local development: always fetch fresh.
  self.addEventListener('fetch', event => {
    event.respondWith(fetch(event.request));
  });
} else {
  self.addEventListener('fetch', event => {
    if (event.request.method !== 'GET') return;

    const url = new URL(event.request.url);
    if (!url.protocol.startsWith('http')) return;

    if (url.origin === self.location.origin) {
      const path = url.pathname;
      // Daily-changing financial data bypasses the service worker entirely.
      if (/(financials-data|financials-prediction-markets)\.json$/i.test(path)) return;
      // Feed metadata and article bodies must agree on the same visit:
      // network-first, or stale-while-revalidate shows the old .md body
      // under a fresh journal.json title until the following visit.
      if (/\.md$/i.test(path) || /(journal|article-index)\.json$/i.test(path)) {
        networkFirst(event);
        return;
      }
      if (/\.(js|json|md)$/i.test(path)) {
        staleWhileRevalidate(event);
        return;
      }
      const lastSegment = path.split('/').pop() || '';
      if (/\.html?$/.test(path) || path === '/' || !lastSegment.includes('.')) {
        networkFirst(event);
      }
      return;
    }

    // Cross-origin requests (cover images, CDN scripts, etc.) are not
    // intercepted: they are left to the browser's HTTP cache. See the
    // header comment for why the old image-cache path was removed.
  });
}
