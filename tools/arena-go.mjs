// Engine vs engine for go/engine.js: node tools/arena-go.mjs <A> <B> [games=10] [seed=1]
// A player is "playouts:N" (or "ms:T") with ",key=value" engine options (patterns=0, raveK=…, uct=…; pond=1: also thinks
// as long again on the opponent's turn, like 미리 생각; par=K: K engines search side by side and add up their roots,
// like the page's parallel workers; sync=R: in R rounds, each tree sees the others' root counts) or ",file=path" for
// another engine file. Colours alternate; the first two moves are random; the result is counted by a referee engine.
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { GoEngine } = require(path.join(root, 'go', 'engine.js'));
const [specA, specB, gamesArg, seedArg] = process.argv.slice(2);
const GAMES = Number(gamesArg || 10);
let seed = Number(seedArg || 1);
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed % n; };
function player(spec) {
  const [head, ...kv] = spec.split(',');
  const [kind, val] = head.split(':'), o = {};
  let Eng = GoEngine;
  for (const p of kv) { const [k, v] = p.split('='); if (k === 'file') Eng = require(path.resolve(v)).GoEngine; else o[k] = Number(v); }
  const K = o.par || 1, cfg = kind === 'ms' ? { time: Number(val) } : { playouts: Number(val) };
  const Es = Array.from({ length: K }, (_, i) => Eng({ ...o, seed: o.seed ? o.seed + i : (i ? 1000003 * i + 7 : undefined) })), E = Es[0];
  const think = () => {
    if (K === 1) return E.think(cfg);
    let parts;
    if (o.sync) { // rounds: each tree sees the others' root counts so far
      parts = Es.map(() => ({ root: [], playouts: 0 }));
      for (let r = 0; r < o.sync; r++) Es.forEach((x, i) => {
        const share = parts.filter((_, j) => j !== i).flatMap((p) => p.root);
        const got = x.think({ playouts: Math.ceil(cfg.playouts / o.sync), part: 'search', share });
        parts[i] = { root: got.root, playouts: parts[i].playouts + got.playouts };
      });
    } else parts = Es.map((x) => x.think({ ...cfg, part: 'search' }));
    const extra = parts.slice(1).flatMap((r) => r.root), total = parts.reduce((t, r) => t + r.playouts, 0);
    return E.think({ part: 'decide', extra, total });
  };
  return { E, play: (m) => { for (const x of Es) x.play(m); }, move: () => { const i = think(); return i.resign ? 'resign' : i.move; },
    ponder: () => { if (o.pond) for (const x of Es) x.think(cfg); } };
}
let score = 0;
const t0 = Date.now();
for (let g = 0; g < GAMES; g++) {
  const a = player(specA), b = player(specB), ref = GoEngine();
  const aBlack = g % 2 === 0;
  let result = null;
  for (let k = 0; k < 2; k++) { const l = ref.legalMoves().filter((m) => m >= 0); const m = l[rnd(l.length)]; a.play(m); b.play(m); ref.play(m); }
  for (let k = 0; k < 220 && ref.status() !== 'over'; k++) {
    const mover = (ref.stm === 1) === aBlack ? a : b;
    (mover === a ? b : a).ponder();
    const m = mover.move();
    if (m === 'resign') { result = mover === a ? 'B' : 'A'; break; }
    a.play(m); b.play(m); ref.play(m);
  }
  if (!result) { const est = ref.estimate(300); const blackWon = est.margin > 0; result = blackWon === aBlack ? 'A' : 'B'; }
  if (result === 'A') score++;
}
console.log(`${specA} vs ${specB}: ${score}/${GAMES} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
