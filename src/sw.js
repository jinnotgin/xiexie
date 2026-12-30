// Service worker: makes the app installable and usable offline.
// Built into dist/sw.js by the "service-worker" plugin in vite.config.ts, which prepends
// VERSION (changes whenever the built files change) and PRECACHE (every built file).
// HOST is where to get the big files instead of here, or "" (see src/lib/hosted.ts).
/* global VERSION, PRECACHE, HOST */

const APP = "xiexie-app-" + VERSION;
const FONTS = "xiexie-fonts";
const BIG = /\.(gz|woff2)$/;   // the stroke data, the handwriting model and the brush font
const HOST_WAIT_MS = 5000;     // as in src/lib/hosted.ts

self.addEventListener("install", e => {
  e.waitUntil(caches.open(APP).then(c => Promise.all([
    c.addAll(PRECACHE.filter(f => !(HOST && BIG.test(f)))),
    ...PRECACHE.filter(f => HOST && BIG.test(f)).map(f => storeFromHost(c, f)),
  ])).then(() => self.skipWaiting()));
});

// Kept under this site's own address, so it is found whichever one the page asks for.
async function storeFromHost(cache, file) {
  const url = new URL(file, self.location.href);
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), HOST_WAIT_MS);
  try {
    const res = await fetch(HOST + url.pathname, { signal: stop.signal });
    clearTimeout(timer);
    if (res.ok) return await cache.put(url.href, res);
  } catch { /* unreachable, stuck or cut off: use this site's own copy */ }
  clearTimeout(timer);
  await cache.add(url.href);
}

// Drop caches from older builds, so old hashed bundles don't pile up.
self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith("xiexie-app-") && k !== APP).map(k => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Pages: network first so a new deploy shows up straight away, cached shell when offline. That shell is only ever the
  // one stored with this version's files: a newer page would ask for files that aren't here.
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).catch(() => caches.match("./", { cacheName: APP })),
    );
    return;
  }

  // Google Fonts: serve the cached copy, refresh it in the background.
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") {
    e.respondWith(caches.open(FONTS).then(async c => {
      const hit = await c.match(req);
      const fresh = fetch(req).then(res => { if (res.ok || res.type === "opaque") c.put(req, res.clone()); return res; });
      return hit || fresh;
    }));
    return;
  }

  // A big file, asked for from the other host: ours if we have it.
  if (HOST && url.origin === HOST && BIG.test(url.pathname)) {
    e.respondWith(caches.match(self.location.origin + url.pathname, { cacheName: APP }).then(hit => hit || fetch(req)));
    return;
  }

  // Our own files (hashed bundles, stroke data, icons): cache first. Everything else (Firebase etc.) goes straight to the network.
  if (url.origin === self.location.origin) {
    e.respondWith(caches.match(req, { cacheName: APP }).then(hit => hit || fetch(req)));
  }
});
