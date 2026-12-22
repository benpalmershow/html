// Service worker: two cache "boxes".
// - site-assets-v5: same-origin JS/JSON/markdown (stale-while-revalidate)
//   and HTML pages (network-first, cache only as offline fallback).
// - media-cache-v5: cover images from a fixed list of external hosts,
//   cache-first with a 7-day TTL and a size cap.
// Financial data JSON is never cached here: it changes daily and must
// never be served stale. CSS/fonts/images from our own origin are also
// left to normal HTTP caching (they are immutable + versioned already).
// Bump both cache names whenever the strategy below changes so old
// entries are discarded on activate.
const ASSET_CACHE = 'site-assets-v5';
const IMAGE_CACHE = 'media-cache-v5';
const IMAGE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const IMAGE_CACHE_MAX = 250;

const EXTERNAL_DOMAINS = [
  'upload.wikimedia.org',
  'photos.airmail.news',
  'cdn2.wwnorton.com',
  'ia600100.us.archive.org',
  'ia800505.us.archive.org',
  'ia801909.us.archive.org',
  'ia804605.us.archive.org',
  'ia600404.us.archive.org',
  'ia600505.us.archive.org',
  'ia801705.us.archive.org',
  'ia600202.us.archive.org',
  'ia600603.us.archive.org',
  'ia601705.us.archive.org',
  'ia800202.us.archive.org',
  'ia801405.us.archive.org',
  'ia800100.us.archive.org',
  'ia902800.us.archive.org',
  'ia902902.us.archive.org',
  'ia803405.us.archive.org',
  'ia804602.us.archive.org',
  'ia801404.us.archive.org',
  'ia801406.us.archive.org',
  'ia802301.us.archive.org',
  'ia902301.us.archive.org',
  'ia600604.us.archive.org',
  'covers.openlibrary.org',
  'yt3.googleusercontent.com',
  'i.ytimg.com',
  'img.youtube.com',
  'pics.filmaffinity.com',
  'assets.tuckercarlson.com',
  'hardlystrictlybluegrass.com',
  'hachettebookgroup.com'
];

self.addEventListener('install', event => {
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  const keep = [ASSET_CACHE, IMAGE_CACHE];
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
// next visit. Used for JS/JSON/markdown, which change on deploy/publish
// rather than minute to minute. Versioned (?v=) JS URLs stay correct
// because each version is its own cache key.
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
      const fallback = await cache.match('/index.html') || await cache.match('/');
      if (fallback) return fallback;
      return new Response('Offline', { status: 503, statusText: 'Offline', headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    }
  })());
}

async function putImage(cache, request, response) {
  const headers = new Headers(response.headers);
  headers.set('x-sw-cached-at', String(Date.now()));
  const body = await response.clone().arrayBuffer();
  await cache.put(request, new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers
  }));
  const keys = await cache.keys();
  if (keys.length > IMAGE_CACHE_MAX) {
    // Cache Storage keeps insertion order, so the first keys are oldest.
    await Promise.all(keys.slice(0, keys.length - IMAGE_CACHE_MAX).map(key => cache.delete(key)));
  }
}

// Cover images rarely change, but "cache forever" meant stale covers
// never refreshed. Reuse for up to a week, then fetch a fresh copy.
function cacheFirstImage(event) {
  event.respondWith((async () => {
    const cache = await caches.open(IMAGE_CACHE);
    const cached = await cache.match(event.request);
    if (cached) {
      const cachedAt = Number(cached.headers.get('x-sw-cached-at') || 0);
      if (Date.now() - cachedAt < IMAGE_TTL_MS) return cached;
      await cache.delete(event.request);
    }
    try {
      const response = await fetch(event.request, { credentials: 'omit' });
      if (response && response.status === 200 && response.type !== 'error') {
        // Caching must never break the image itself (e.g. quota errors).
        try { await putImage(cache, event.request, response); } catch (err) { /* serve uncached */ }
      }
      return response;
    } catch (err) {
      return new Response('Image fetch failed', { status: 404, statusText: 'Not Found' });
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

    // Cross-origin: only cache images from the known cover hosts.
    // Exact-domain or true-subdomain match only (no suffix spoofing).
    const isKnownImageHost = EXTERNAL_DOMAINS.some(
      domain => url.hostname === domain || url.hostname.endsWith('.' + domain)
    );
    if (isKnownImageHost && /\.(jpe?g|png|gif|webp|svg)$/i.test(url.pathname)) {
      cacheFirstImage(event);
    }
    // Everything else (CDN scripts etc.) is left to the browser's HTTP cache.
  });
}
