// Checks of how a game's record is kept when the page goes away and comes back (CI), in Chromium:
//  1. back to a game page restored from the back/forward cache, left on my turn: the abandoned game counts once
//  2. the same, left while Penopi was thinking: counted once, and the board starts over
//  3. a practice game (chess) restored the same way: no record, the board stays
//  4. two tabs of one game: opening the second doesn't count the first tab's game as abandoned, and neither tab
//     writes its old numbers over the other's
//  5. a game left unnoticed (no other tab has it): counted as a loss on the next visit, as before
//  6. backgammon, the engine stops answering mid-game: the game isn't counted, and "새 게임" doesn't ask to resign
//  7. the lobby's 전적 내보내기 / 가져오기: the file has the records; bringing one back overwrites only its games, after
//     asking, and a game page open in another tab adds to the imported record rather than writing its old one back
// Chromium is started with its back/forward cache on (Playwright turns it off by default). A check that needs the
// cache says "no result" if the page wasn't really restored from it, rather than passing.
//   node tools/record-test.mjs          (case 6 needs backgammon/pkg: tools/build-wasm.sh)
import { createRequire } from 'module';
import http from 'http';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml',
  '.json': 'application/json', '.woff2': 'font/woff2', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.join(root, p);
  if (!file.startsWith(root) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(0);
const base = `http://localhost:${server.address().port}/`;
// the full Chromium in its new headless mode (the default headless shell keeps no back/forward cache)
const browser = await chromium.launch({ channel: 'chromium', ignoreDefaultArgs: ['--disable-back-forward-cache'] });
let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function context() {
  const ctx = await browser.newContext({ viewport: { width: 400, height: 860 }, serviceWorkers: 'block' });
  await ctx.addInitScript(() => {
    globalThis.__restored = false;
    addEventListener('pageshow', (e) => { if (e.persisted) globalThis.__restored = true; });
    // case 6: when the test sets __hang, the page's messages to engine workers are dropped, so the engine never answers
    const post = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (...a) { if (globalThis.__hang) return; return post.apply(this, a); };
  });
  return ctx;
}
async function open(ctx, url) {
  const p = await ctx.newPage();
  // why a page wasn't kept in the back/forward cache, for the "no result" lines
  const cdp = await ctx.newCDPSession(p);
  await cdp.send('Page.enable');
  p.notKept = [];
  cdp.on('Page.backForwardCacheNotUsed', (e) => p.notKept.push(...e.notRestoredExplanations.map((x) => x.reason)));
  const errors = [];
  p.on('pageerror', (e) => errors.push(String(e.stack || e)));
  await p.goto(url);
  await p.waitForTimeout(600);
  return { p, errors };
}
const dbg = (p) => p.evaluate(() => globalThis.__penopi.debug());
const games = (p, id) => p.evaluate((k) => { const r = JSON.parse(localStorage.getItem(k) || 'null'); return r ? r.games : 0; }, `penopi.${id}.record`);
const hasRecord = (p, id) => p.evaluate((k) => localStorage.getItem(k) !== null, `penopi.${id}.record`);
const picking = (p) => p.evaluate(() => !document.getElementById('pick').hidden);
async function myTurn(p, ms = 12000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const d = await dbg(p); if (d.over || (d.legal.length && d.stm === d.human)) return d; await sleep(100); }
  return null;
}
// one random move on a breakthrough or chess board (as tools/smoke.mjs does)
async function move(p) {
  const d = await myTurn(p);
  if (!d || d.over) return false;
  const chess = (await p.evaluate(() => location.pathname)).includes('chess');
  const sq = (i) => p.locator('#board button').nth(i);
  const m = d.legal[Math.floor(Math.random() * d.legal.length)];
  const [mask, shift] = chess ? [127, 7] : [63, 6];
  const cell = (s) => (d.cells ? d.cells[s] : s);
  await sq(cell(m & mask)).click();
  await sq(cell((m >> shift) & mask)).click();
  if (chess && (await dbg(p)).promo) await p.click(`#tray [data-promo="${(m >> 14) & 7}"]`);
  const t0 = Date.now();
  while (Date.now() - t0 < 3000) { if ((await dbg(p)).plies > d.plies) return true; await sleep(50); }
  return false;
}
// away to the lobby and back with the browser's back button; true if the page came back from the cache
async function awayAndBack(p) {
  await p.goto(base);
  await p.waitForTimeout(400);
  await p.goBack({ waitUntil: 'commit' });
  await p.waitForTimeout(500);
  const restored = await p.evaluate(() => globalThis.__restored).catch(() => false);
  if (!restored) console.log(`  not kept: ${[...new Set(p.notKept)].join(', ') || 'no reason given'}`);
  p.notKept = [];
  return restored;
}

// ---------- 1, 2: back/forward cache, a game with a record ----------
// (up to three tries each: a page isn't always kept in the cache, and a try that wasn't kept tells nothing)
for (const when of ['my turn', 'Penopi thinking']) {
  let tried = 0;
  for (; tried < 3; tried++) {
    const ctx = await context();
    const { p, errors } = await open(ctx, base + 'breakthrough/');
    await p.click('[data-side="0"]'); // 백: I move first
    if (!(await move(p))) { check(false, `cache, left on ${when}: couldn't play a move`); await ctx.close(); break; }
    if (when === 'my turn') await myTurn(p);
    const restored = await awayAndBack(p);
    if (!restored) { await ctx.close(); continue; }
    await sleep(when === 'my turn' ? 300 : 5000); // Penopi's answer, if it was thinking, comes back now
    const n1 = await games(p, 'breakthrough');
    check(n1 === 1, `cache, left on ${when}: the abandoned game counted once on leaving (${n1})`);
    check(await picking(p), `cache, left on ${when}: back on the page, the board starts over`);
    // whatever the page shows, playing on and leaving again must not count that game a second time
    if (!(await picking(p))) { await move(p); await p.goto(base); await p.waitForTimeout(300); }
    const n2 = await games(p, 'breakthrough');
    check(n2 === 1, `cache, left on ${when}: still counted once after playing on and leaving again (${n2})`);
    check(!errors.length, `cache, left on ${when}: no page errors ${errors.join(' | ')}`);
    await ctx.close();
    break;
  }
  if (tried === 3) console.log(`no result: cache, left on ${when}: the page was not restored from the back/forward cache in 3 tries`);
}

// ---------- 3: back/forward cache, a practice game ----------
{
  const ctx = await context();
  const { p, errors } = await open(ctx, base + 'chess/');
  await p.click('[data-side="0"]');
  await move(p); await myTurn(p);
  const plies = (await dbg(p)).plies;
  const restored = await awayAndBack(p);
  if (!restored) console.log('no result: practice game: the page was not restored from the back/forward cache');
  else {
    check(!(await hasRecord(p, 'chess')), 'practice game restored: no record');
    check(!(await picking(p)) && (await dbg(p)).plies === plies, 'practice game restored: the board stays');
  }
  check(!errors.length, `practice game: no page errors ${errors.join(' | ')}`);
  await ctx.close();
}

// ---------- 4: two tabs of one game ----------
{
  const ctx = await context();
  const a = await open(ctx, base + 'breakthrough/');
  await a.p.click('[data-side="0"]');
  await move(a.p); await myTurn(a.p);
  const b = await open(ctx, base + 'breakthrough/');
  await b.p.waitForTimeout(800);
  check((await games(b.p, 'breakthrough')) === 0, 'two tabs: opening a second tab doesn\'t count the first tab\'s game');
  await a.p.goto(base); await a.p.waitForTimeout(300); // the first tab leaves its game: a loss
  check((await games(b.p, 'breakthrough')) === 1, 'two tabs: leaving the first tab\'s game counts it');
  await b.p.click('[data-side="0"]');
  await move(b.p); await myTurn(b.p);
  await b.p.goto(base); await b.p.waitForTimeout(300); // the second tab leaves its own game
  const n = await games(b.p, 'breakthrough');
  check(n === 2, `two tabs: both games counted, neither tab writing over the other (${n})`);
  check(!a.errors.length && !b.errors.length, `two tabs: no page errors ${a.errors.concat(b.errors).join(' | ')}`);
  await ctx.close();
}

// ---------- 5: a game left unnoticed ----------
{
  const ctx = await context();
  const { p } = await open(ctx, base);
  await p.evaluate(() => localStorage.setItem('penopi.reversi.live', String(Date.now() - 60000)));
  await p.goto(base + 'reversi/');
  await p.waitForTimeout(800);
  check((await games(p, 'reversi')) === 1, 'left unnoticed: counted as a loss on the next visit');
  check((await p.evaluate(() => localStorage.getItem('penopi.reversi.live'))) === '0', 'left unnoticed: the mark is cleared');
  await ctx.close();
}

// ---------- 6: backgammon, the engine stops answering ----------
if (fs.existsSync(path.join(root, 'backgammon/pkg'))) {
  const ctx = await context();
  const { p, errors } = await open(ctx, base + 'backgammon/');
  await p.click('[data-side="1"]');
  let hung = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 60000) { // play until I have moved once and it's my turn to finish a move again
    const d = await dbg(p);
    const acts = await p.evaluate(() => [...document.querySelectorAll('#tray [data-act]:not([disabled])')].map((e) => e.dataset.act));
    if (acts.includes('done') && d.turns >= 1) {
      hung = await p.evaluate(() => localStorage.getItem('penopi.backgammon.live') > 0);
      if (hung) { await p.evaluate(() => { globalThis.__hang = true; }); await p.click('#tray [data-act="done"]'); break; }
    }
    if (acts.includes('roll')) await p.click('#tray [data-act="roll"]');
    else if (acts.includes('take')) await p.click('#tray [data-act="take"]');
    else if (acts.includes('done')) await p.click('#tray [data-act="done"]');
    else {
      const hits = await p.$$('rect.hit[tabindex="0"][data-point]');
      if (hits.length) await hits[Math.floor(Math.random() * hits.length)].click({ force: true }).catch(() => {});
    }
    await sleep(250);
  }
  if (!hung) check(false, 'engine stops: couldn\'t get to a game in play');
  else {
    let live = 1;
    const t1 = Date.now();
    while (Date.now() - t1 < 60000 && live > 0) { await sleep(500); live = Number(await p.evaluate(() => localStorage.getItem('penopi.backgammon.live'))); }
    check(live === 0, 'engine stops: the game is no longer in play');
    await p.click('#btn-new');
    await p.waitForTimeout(300);
    check(await picking(p), 'engine stops: "새 게임" starts over without asking to resign');
    check((await games(p, 'backgammon')) === 0, 'engine stops: the game is not counted');
    await p.goto(base); await p.waitForTimeout(300);
    check((await games(p, 'backgammon')) === 0, 'engine stops: leaving doesn\'t count it either');
  }
  check(!errors.length, `engine stops: no page errors ${errors.join(' | ')}`);
  await ctx.close();
} else console.log('skip: engine stops (backgammon/pkg not built)');

// ---------- 7: records out and back in ----------
{
  const ctx = await context();
  const { p: lobby, errors } = await open(ctx, base);
  await lobby.evaluate(() => {
    localStorage.setItem('penopi.reversi.record', JSON.stringify({ games: 3, penopi: 2, human: 1, draws: 0, streak: 1, hstreak: 0 }));
    localStorage.setItem('penopi.oware.record', JSON.stringify({ games: 7, penopi: 7, human: 0, draws: 0, streak: 7, hstreak: 0 }));
  });
  await lobby.reload(); await lobby.waitForTimeout(400);
  const [dl] = await Promise.all([lobby.waitForEvent('download'), lobby.click('#btn-export')]);
  const file = JSON.parse(fs.readFileSync(await dl.path(), 'utf8'));
  check(file.records && file.records.reversi && file.records.reversi.games === 3 && file.records.oware.games === 7 && !file.records.chess,
    'records out: the file has every game\'s record (and no practice game)');
  // a game page open in another tab, in the middle of a game, read breakthrough's record before the import
  const game = await open(ctx, base + 'breakthrough/');
  await game.p.click('[data-side="0"]');
  await move(game.p); await myTurn(game.p);
  const back = { format: 'penopi-records', version: 1, records: { breakthrough: { games: 5, penopi: 1, human: 4, draws: 0, streak: 0, hstreak: 2 }, reversi: file.records.reversi } };
  back.records.reversi = { ...back.records.reversi, games: 10, penopi: 5, human: 5 };
  await lobby.bringToFront();
  await lobby.setInputFiles('#file-import', { name: 'records.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(back)) });
  await lobby.waitForTimeout(300);
  check(await lobby.evaluate(() => document.getElementById('import').open), 'records in: asks before overwriting');
  check((await lobby.locator('#import-list li').count()) === 2, 'records in: lists the two games in the file');
  await lobby.click('#import button[value="no"]');
  check((await games(lobby, 'reversi')) === 3, 'records in: 그만두기 changes nothing');
  await lobby.setInputFiles('#file-import', { name: 'records.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(back)) });
  await lobby.waitForTimeout(300);
  await lobby.click('#import button[value="yes"]');
  await lobby.waitForTimeout(300);
  check((await games(lobby, 'reversi')) === 10 && (await games(lobby, 'breakthrough')) === 5, 'records in: the games in the file are overwritten');
  check((await games(lobby, 'oware')) === 7, 'records in: a game not in the file stays as it was');
  check((await lobby.textContent('#tally')).includes('22판'), `records in: the lobby's total shows the new records ("${await lobby.textContent('#tally')}")`);
  await game.p.goto(base); await game.p.waitForTimeout(300); // the open game page leaves its game: one more loss on top of the imported 5
  const n = await games(lobby, 'breakthrough');
  check(n === 6, `records in: the game page open before adds to the imported record (${n})`);
  await lobby.setInputFiles('#file-import', { name: 'x.json', mimeType: 'application/json', buffer: Buffer.from('{"nope": 1}') });
  await lobby.waitForTimeout(300);
  check(!(await lobby.evaluate(() => document.getElementById('import').open)), 'records in: a file that isn\'t a records file is refused');
  check(!errors.length && !game.errors.length, `records: no page errors ${errors.concat(game.errors).join(' | ')}`);
  await ctx.close();
}

await browser.close();
server.close();
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('ok');
