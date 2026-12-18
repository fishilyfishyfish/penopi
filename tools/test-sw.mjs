// Test of the offline worker (sw.js) in a pretend service-worker world (CI): on a deployed site (self.SITE set by
// tools/assemble.py) an install fetches every file of precache.json into that deploy's own cache and fails if any
// file fails, activating drops older copies, and online answers aren't written into the kept copy; without
// self.SITE (local) files are kept as they go by and a missing precache.json is fine.
//   node tools/test-sw.mjs
import fs from 'fs';
import path from 'path';
import vm from 'vm';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = fs.readFileSync(path.join(root, 'sw.js'), 'utf8');
const SCOPE = 'https://x.test/penopi/';
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };

class Req {
  constructor(input, init = {}) {
    const from = input instanceof Req ? input : null;
    this.url = new URL(from ? from.url : String(input), SCOPE).href;
    this.mode = init.mode || (from ? from.mode : 'cors');
    this.method = 'GET';
    this.cache = init.cache || (from ? from.cache : 'default');
  }
}
class Res {
  constructor(body, status = 200) { this.body = body; this.status = status; this.ok = status >= 200 && status < 300; }
  clone() { return new Res(this.body, this.status); }
  async json() { return JSON.parse(this.body); }
  static error() { return new Res(null, 0); }
}
const strip = (u) => { const x = new URL(u); x.search = ''; return x.href; };

// one world: a server (files, or null: offline), caches, and the worker's event listeners
function world({ site, files, caches: pre = {} }) {
  const server = { files, down: false, failing: new Set(), asked: [] };
  const store = new Map(Object.entries(pre).map(([k, v]) => [k, new Map(Object.entries(v))]));
  const cacheObj = (name) => {
    const m = store.get(name);
    return {
      async addAll(reqs) {
        const got = [];
        for (const r of reqs) { const q = r instanceof Req ? r : new Req(r); const res = await fetch(q); if (!res.ok) throw new TypeError('bad ' + q.url); got.push([q.url, res]); }
        for (const [u, res] of got) m.set(u, res); // all or nothing, like Cache.addAll
      },
      async put(r, res) { m.set((r instanceof Req ? r : new Req(r)).url, res); },
      async match(r, o = {}) {
        const u = (r instanceof Req ? r : new Req(r)).url;
        if (m.has(u)) return m.get(u);
        if (o.ignoreSearch) for (const [k, v] of m) if (strip(k) === strip(u)) return v;
        return undefined;
      },
      async keys() { return [...m.keys()].map((u) => new Req(u)); },
    };
  };
  const caches = {
    async open(n) { if (!store.has(n)) store.set(n, new Map()); return cacheObj(n); },
    async delete(n) { return store.delete(n); },
    async keys() { return [...store.keys()]; },
  };
  async function fetch(r, init) {
    const q = r instanceof Req ? r : new Req(r, init);
    server.asked.push(q);
    const rel = q.url.slice(SCOPE.length).split('?')[0];
    if (server.down || server.failing.has(rel)) throw new TypeError('network');
    const f = rel === '' ? server.files['index.html'] : server.files[rel] ?? server.files[rel + 'index.html'];
    return f === undefined ? new Res('', 404) : new Res(f);
  }
  const on = {};
  const self = {
    SITE: site,
    registration: { scope: SCOPE },
    addEventListener: (t, f) => { on[t] = f; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  const ctx = { self, caches, fetch, Request: Req, Response: Res, URL, location: new URL(SCOPE), console };
  vm.createContext(ctx);
  vm.runInContext((site ? `self.SITE = '${site}';\n` : '') + SRC, ctx);
  const run = async (type, extra = {}) => {
    let p = null, r = null;
    on[type]({ ...extra, waitUntil: (x) => { p = x; }, respondWith: (x) => { r = x; } });
    if (p) await p;
    return r ? await r : undefined;
  };
  return { server, store, run, page: (u, mode = 'navigate') => run('fetch', { request: new Req(u, { mode }) }) };
}

const FILES = { 'index.html': 'lobby', 'manifest.webmanifest': '{}', 'shared/paper.css': 'css', 'shared/fonts/Gaegu-Regular.woff2': 'f', 'shared/fonts/Gaegu-Bold.woff2': 'f',
  'go/index.html': 'go page', 'go/game.js': 'go v2', 'sw.js': 'sw' };
const LIST = ['index.html', './', 'manifest.webmanifest', 'shared/paper.css', 'shared/fonts/Gaegu-Regular.woff2', 'shared/fonts/Gaegu-Bold.woff2', 'go/index.html', 'go/', 'go/game.js'];
const deployed = { ...FILES, 'precache.json': JSON.stringify(LIST) };
const OLD = { penopi: { [SCOPE + 'go/game.js']: new Res('go v1'), [SCOPE + 'amazons/game.js']: new Res('gone game') }, 'penopi-old': { [SCOPE + 'x.js']: new Res('x') }, other: { a: new Res('a') } };

{ // a deployed install: every file in a cache of its own, then older copies dropped
  const w = world({ site: 'abc', files: deployed, caches: OLD });
  await w.run('install');
  const c = w.store.get('penopi-abc');
  check(c && LIST.every((u) => c.has(new URL(u, SCOPE).href)), 'deployed install keeps every file of precache.json in penopi-abc');
  check(w.server.asked.filter((q) => q.url !== SCOPE + 'precache.json').every((q) => q.cache === 'no-cache'), 'precache fetches skip the browser cache');
  check(w.store.has('penopi') && w.store.has('penopi-old'), 'older copies stay until the new worker activates');
  await w.run('activate');
  check(!w.store.has('penopi') && !w.store.has('penopi-old') && w.store.has('penopi-abc') && w.store.has('other'), 'activate drops older copies of the site, nothing else');
  // online: no writing into the kept copy
  const before = w.store.get('penopi-abc').size;
  w.server.files['go/game.js'] = 'go v3';
  const r = await w.page(SCOPE + 'go/game.js', 'cors');
  await new Promise((s) => setTimeout(s, 0));
  check(r.body === 'go v3' && w.store.get('penopi-abc').get(SCOPE + 'go/game.js').body === 'go v2' && w.store.get('penopi-abc').size === before, 'deployed: online answers are not written into the kept copy');
  // offline: the kept copy
  w.server.down = true;
  check((await w.page(SCOPE + 'go/game.js', 'cors')).body === 'go v2', 'offline: kept file');
  check((await w.page(SCOPE + 'go/?hat=1')).body === 'go page', 'offline: page with a query');
  check((await w.page(SCOPE + 'nope.js', 'cors')).status === 0, 'offline: unknown file is an error');
}
{ // one file can't be fetched: the install fails and nothing changes
  const w = world({ site: 'abc', files: deployed, caches: OLD });
  w.server.failing.add('go/game.js');
  let threw = false;
  try { await w.run('install'); } catch { threw = true; }
  check(threw, 'deployed install fails when a file fails');
  check(!(w.store.get('penopi-abc') || new Map()).size && w.store.get('penopi').size === 2, 'a failed install keeps nothing new and leaves the old copy');
}
{ // precache.json itself fails or is missing on a deployed site: the install fails
  for (const how of ['down', 'missing']) {
    const files = { ...deployed }; if (how === 'missing') delete files['precache.json'];
    const w = world({ site: 'abc', files });
    if (how === 'down') w.server.failing.add('precache.json');
    let threw = false;
    try { await w.run('install'); } catch { threw = true; }
    check(threw, `deployed install fails when precache.json is ${how}`);
  }
}
{ // local (no SITE): the shell is kept, a missing precache.json is fine, files are kept as they go by
  const w = world({ site: '', files: FILES });
  await w.run('install');
  check(w.store.get('penopi').has(SCOPE + 'shared/paper.css'), 'local install keeps the shell');
  await w.page(SCOPE + 'go/game.js', 'cors');
  await new Promise((s) => setTimeout(s, 0));
  check(w.store.get('penopi').get(SCOPE + 'go/game.js')?.body === 'go v2', 'local: files are kept as they go by');
  await w.run('activate');
  check(w.store.has('penopi'), 'local activate keeps the copy');
}

if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('ok');
