// Engine vs engine for draughts/engine.js: node tools/arena-draughts.mjs <A> <B> [pairs=10]
// A player is "nodes:N" (node budget) or "ms:T" (time per move), optionally with ",key=value" weight overrides, e.g. nodes:20000,king=250,
// or file=<path> to load another engine file (an older version) for the comparison.
// Each pair starts from the same 2 random opening moves and swaps colours. Prints A's score.
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { DraughtsEngine } = require(path.join(root, 'draughts', 'engine.js'));
const [specA, specB, pairsArg] = process.argv.slice(2);
const pairs = Number(pairsArg || 10);
let seed = Number(process.env.SEED || 7);
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed % n; };

function player(spec) {
  const [head, ...kv] = spec.split(',');
  const [kind, amount] = head.split(':');
  const weights = {};
  let Eng = DraughtsEngine, pond = 0; const eo = {}; // pond=T: also thinks T ms per slice about the position before the opponent's last move (my time on the site)
  for (const p of kv) { const [k, v] = p.split('='); if (k === 'file') Eng = require(v).DraughtsEngine; else if (k === 'pond') pond = Number(v); else if (['lmri', 'lmr2'].includes(k)) eo[k] = Number(v); else weights[k] = Number(v); }
  const E = Eng({ ttBits: 18, weights, ...eo });
  const cfg = kind === 'ms' ? { time: Number(amount), soft: 0.5 } : { nodes: Number(amount), soft: 1 };
  return (moves) => {
    if (pond && moves.length > 3) { E.setStart(); for (const m of moves.slice(0, -1)) E.play(m); for (let t = 0; t < (cfg.time || 0); t += pond) E.think({ time: pond }); }
    E.setStart(); for (const m of moves) E.play(m); return E.think(cfg).move;
  };
}
function game(white, black, opening) {
  const R = DraughtsEngine({ ttBits: 8 });
  const moves = opening.slice();
  R.setStart(); for (const m of moves) R.play(m);
  for (let k = 0; k < 400; k++) {
    const side = R.stm;
    const m = (side === 1 ? white : black)(moves);
    moves.push(m); R.play(m);
    const st = R.status();
    if (st === 'win') return side;
    if (st) return 0;
  }
  return 0;
}
let score = 0, n = 0;
const t0 = Date.now();
for (let i = 0; i < pairs; i++) {
  const R = DraughtsEngine({ ttBits: 8 }), opening = [];
  R.setStart();
  for (let k = 0; k < 2; k++) { const l = R.legalMoves(); const m = l[rnd(l.length)]; opening.push(m); R.play(m); }
  const a = player(specA), b = player(specB);
  const w1 = game(a, b, opening); score += w1 === 1 ? 1 : w1 === 0 ? 0.5 : 0;
  const a2 = player(specA), b2 = player(specB);
  const w2 = game(b2, a2, opening); score += w2 === 2 ? 1 : w2 === 0 ? 0.5 : 0;
  n += 2;
}
const p = score / n, se = Math.sqrt(p * (1 - p) / n);
const elo = (q) => (q <= 0 ? -Infinity : q >= 1 ? Infinity : -400 * Math.log10(1 / q - 1));
console.log(`${specA} vs ${specB}: ${score}/${n} = ${(100 * p).toFixed(0)}% ±${(196 * se).toFixed(0)}, Elo ${elo(p).toFixed(0)} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
