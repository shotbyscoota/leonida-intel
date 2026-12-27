/* GTADROPZ service worker. Copied to dist/sw.js by tools/intel/build.mjs.
   Content deploys (twice a day) must show up without a manual refresh and without
   a new worker. HTML and the unhashed shell (feed.js, site.js, intel.js) are
   network-first with cache: "no-cache", so an online visit always revalidates.
   The copy in the cache is only for when the network fails.
   Hashed world tiles (pins.*.js, leonida.*.js) and images use
   stale-while-revalidate, with a byte cap so a phone does not fill up.
   The map renderers (map.<hash>.js, map-gl.<hash>.js) are network-first: a
   home-screen install must not keep painting an old renderer after a deploy.
   The GPU map's vector tiles (tiles/v<hash>/z/x/y.pbf) share the tile cache;
   its engine (vendor/maplibre-gl-<version>/) is versioned, so it is cached like data.
   Bump VERSION only when this file's behaviour changes. Old gtadropz-* caches
   are deleted on activate. sw.js itself is served Cache-Control: no-cache. */
const VERSION = '4';
const SHELL = 'gtadropz-shell-v' + VERSION;
const PAGES = 'gtadropz-pages-v' + VERSION;
const MAPS = 'gtadropz-map-v' + VERSION;
const IMGS = 'gtadropz-img-v' + VERSION;
const PAGE_CAP = 4 * 1024 * 1024;
const MAP_CAP = 8 * 1024 * 1024;
const IMG_CAP = 16 * 1024 * 1024;
const TILE_CAP_BYTES = 24 * 1024 * 1024;
const TILE_ENTRIES = 400;
const MAX_ITEM = 2 * 1024 * 1024;
const PAGE_ENTRIES = 40;
const MAP_ENTRIES = 80;
const IMG_ENTRIES = 80;

const SHELL_URLS = [
  '/',
  '/map',
  '/intel/',
  '/offline.html',
  '/site.js',
  '/intel/intel.css',
  '/intel/intel.js',
  '/world-worker.js',
  '/found.mjs',
  '/data/feed.js',
  '/data/map.js',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/icon-512-maskable.png',
  '/apple-touch-icon.png',
  '/manifest.webmanifest',
  '/fonts/anton-400.woff2',
  '/fonts/dm-sans-400.woff2',
  '/fonts/dm-sans-500.woff2',
  '/fonts/dm-sans-700.woff2',
  '/fonts/mr-dafoe-400.woff2',
  '/fonts/space-grotesk-500.woff2',
  '/fonts/space-grotesk-700.woff2',
  '/fonts/syne-800.woff2',
];
const SHELL_SET = new Set(SHELL_URLS);

function assetKind(path) {
  if (/^\/map(?:-gl)?\.[0-9a-f]{10}\.js$/.test(path)) return 'map-code';
  if (/^\/vendor\/maplibre-gl-[0-9.]+\/[a-z-]+\.(?:mjs|css)$/.test(path)) return 'map';
  if (/^\/data\/(?:pins|details|leonida)\.[0-9a-z.]+\.js$/.test(path)) return 'map';
  if (/^\/fonts\/[^/]+\.woff2$/.test(path)) return 'map';
  if (/^\/tiles\/.+\.(?:webp|pbf)$/.test(path)) return 'tile';
  if (/^\/img\/.+\.(?:webp|avif|png|jpe?g|gif|svg)$/i.test(path)) return 'img';
  if (path === '/og.jpg') return 'img';
  return '';
}

async function trim(cache, cap, maxEntries) {
  const keys = await cache.keys();
  const rows = [];
  let total = 0;
  for (const key of keys) {
    const hit = await cache.match(key);
    const n = hit ? Number(hit.headers.get('content-length')) || 0 : 0;
    rows.push({ key, n });
    total += n;
  }
  let i = 0;
  while (i < rows.length - 1 && (total > cap || rows.length - i > maxEntries)) {
    await cache.delete(rows[i].key);
    total -= rows[i].n;
    i += 1;
  }
}

async function putCapped(cache, req, res, cap, maxEntries) {
  if (!res || !res.ok || res.type !== 'basic') return;
  const buf = await res.clone().arrayBuffer();
  if (!buf.byteLength || buf.byteLength > MAX_ITEM) return;
  const headers = new Headers(res.headers);
  headers.set('content-length', String(buf.byteLength));
  const make = () => new Response(buf.slice(0), { status: res.status, statusText: res.statusText, headers });
  try {
    await cache.put(req, make());
  } catch (err) {
    await trim(cache, cap, maxEntries);
    try { await cache.put(req, make()); } catch (again) { return; }
  }
  await trim(cache, cap, maxEntries);
}

async function fromCache(path) {
  const shell = await caches.open(SHELL);
  const pages = await caches.open(PAGES);
  const direct = await shell.match(path) || await pages.match(path);
  if (direct) return direct;
  if (path === '/map.html') return shell.match('/map');
  if (path === '/index.html') return shell.match('/');
  if (path === '/intel' || path === '/intel/index.html') return shell.match('/intel/');
  return null;
}

async function networkFirst(req, navigate) {
  const path = new URL(req.url).pathname;
  const shellish = SHELL_SET.has(path);
  try {
    // Only a real navigation may take redirect: 'manual'. A script fetch that accepts HTML
    // keeps its own mode (follow): an opaque redirect handed to it would be a network error.
    const res = await fetch(req, req.mode === 'navigate'
      ? { cache: 'no-cache', redirect: 'manual' }
      : { cache: 'no-cache' });
    // A 301/302 to a navigation comes back as an 'opaqueredirect' with status 0. It is the
    // server answering, not a network failure: hand it to the browser so it follows it
    // (/intel/x -> /intel/x/, /howto.html -> /howto). It must be checked before the line below.
    if (res && res.type === 'opaqueredirect') return res;
    // Offline Chrome sometimes resolves with a status-0 error response instead of throwing.
    if (!res || res.type === 'error' || res.status === 0) throw new Error('network');
    if (res && res.ok && res.type === 'basic') {
      try {
        if (shellish) {
          const cache = await caches.open(SHELL);
          await cache.put(req, res.clone());
        } else if (navigate) {
          const cache = await caches.open(PAGES);
          await putCapped(cache, req, res, PAGE_CAP, PAGE_ENTRIES);
        }
      } catch (err) { /* a full disk must not hide the page the network just returned */ }
    }
    return res;
  } catch (err) {
    const hit = await fromCache(path) || await fromCache(req.url);
    if (hit) return hit;
    if (navigate) {
      const off = await caches.match('/offline.html');
      if (off) return off;
    }
    return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  }
}

function staleWhileRevalidate(event, req, cacheName, cap, maxEntries) {
  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    const cached = await cache.match(req);
    const updating = fetch(req).then(async (res) => {
      if (res && res.ok && res.type === 'basic') await putCapped(cache, req, res, cap, maxEntries);
      return res;
    }).catch(() => null);
    if (cached) {
      event.waitUntil(updating.then(() => {}));
      return cached;
    }
    const res = await updating;
    if (res) return res;
    return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
  })());
}

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((cache) => cache.addAll(SHELL_URLS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  const keep = new Set([SHELL, PAGES, MAPS, IMGS]);
  event.waitUntil(caches.keys().then((names) => Promise.all(
    names.filter((name) => name.startsWith('gtadropz-') && !keep.has(name)).map((name) => caches.delete(name))
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
  if (req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname === '/sw.js') return;
  if (url.pathname === '/tiles/manifest.js') { event.respondWith(networkFirst(req, false)); return; }
  const navigate = req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html');
  if (navigate || SHELL_SET.has(url.pathname)) {
    event.respondWith(networkFirst(req, navigate));
    return;
  }
  const kind = assetKind(url.pathname);
  // Renderer changes must win over a cached copy. Tiles stay stale-while-revalidate:
  // their names already include a content hash.
  if (kind === 'map-code') { event.respondWith(networkFirst(req, false)); return; }
  if (kind === 'tile') staleWhileRevalidate(event, req, MAPS, TILE_CAP_BYTES, TILE_ENTRIES);
  else if (kind === 'map') staleWhileRevalidate(event, req, MAPS, MAP_CAP, MAP_ENTRIES);
  else if (kind === 'img') staleWhileRevalidate(event, req, IMGS, IMG_CAP, IMG_ENTRIES);
});
