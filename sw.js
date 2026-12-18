// Offline support for the whole site (registered by every page via shared/offline.js).
// Network first, so an online visit always gets the newest files; the kept copy is used only when the network is
// unreachable.
//
// Deployed site: tools/assemble.py puts `self.SITE = '<hash of every deployed file>';` on this file's first line, so
// any deploy that changes a file changes this file's bytes, and only then does the browser install this worker again.
// Installing fetches every file in precache.json into a new cache for that deploy; if any of them fails (a dropped
// connection), the install fails and the browser tries again on a later visit, while the old worker keeps serving its
// own complete copy. Once installed, older deploys' caches are deleted (a game taken off the site must not live on in
// someone's offline copy). Files served online are not written into the kept copy, so it is always exactly one deploy,
// never new shared code mixed with an old game.
//
// Not deployed (no self.SITE, e.g. python3 -m http.server): every file served is kept as it goes by.
'use strict';
const SITE = self.SITE || '';
const PREFIX = 'penopi';
const CACHE = SITE ? `${PREFIX}-${SITE}` : PREFIX;
const SHELL = ['./', 'manifest.webmanifest', 'shared/paper.css', 'shared/fonts/Gaegu-Regular.woff2', 'shared/fonts/Gaegu-Bold.woff2'];

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    if (SITE) {
      // a failed fetch, a bad answer or one file that won't come throws here, and the install fails
      const res = await fetch('precache.json', { cache: 'no-store' });
      if (!res.ok) throw new Error(`precache.json: ${res.status}`);
      const list = await res.json();
      // no-cache: GitHub Pages lets the browser keep files 10 minutes, and a fresh deploy must not get old ones.
      // addAll keeps nothing unless every file came.
      await c.addAll(list.map((u) => new Request(u, { cache: 'no-cache' })));
    } else {
      await c.addAll(SHELL).catch(() => {});
    }
    await self.skipWaiting();
  })());
});
// The new deploy's copy is complete: drop every other copy of this site (the one an older worker kept included).
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    if (SITE) {
      for (const k of await caches.keys()) if ((k === PREFIX || k.startsWith(PREFIX + '-')) && k !== CACHE) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  // always ask the server (cheap: unchanged files come back as 304), so the browser's own cache of up to
  // 10 minutes (GitHub Pages sends max-age=600) can't show an old version, e.g. a game just taken off the site
  const fresh = req.mode === 'navigate' ? new Request(req.url, { cache: 'no-cache' }) : new Request(req, { cache: 'no-cache' });
  e.respondWith((async () => {
    try {
      const res = await fetch(fresh);
      if (res.ok && !SITE) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    } catch {
      const c = await caches.open(CACHE);
      const hit = (await c.match(req, { ignoreSearch: true })) || (req.mode === 'navigate' ? await c.match(new URL('./', req.url)) : undefined);
      return hit || Response.error();
    }
  })());
});
