// Engine vs engine for gomoku/engine.js: node tools/arena-gomoku.mjs <A> <B> [pairs=10] [rule=renju]
// A player is "nodes:N" or "ms:T", optionally with ",key=value" engine options (beam=, ttBits=), or file=<path> to load another engine file.
// Each pair starts from the same 3 random opening stones near the centre and swaps colours. Prints A's score.
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { GomokuEngine } = require(path.join(root, 'gomoku', 'engine.js'));
const [specA, specB, pairsArg, ruleArg] = process.argv.slice(2);
const pairs = Number(pairsArg || 10), rule = ruleArg || 'renju';
let seed = Number(process.env.SEED || 7);
const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >> 8) % n; };

function player(spec) {
  const [head, ...kv] = spec.split(',');
  const [kind, amount] = head.split(':');
  const o = { rule };
  let Eng = GomokuEngine;
  for (const p of kv) { const [k, v] = p.split('='); if (k === 'file') Eng = require(v).GomokuEngine; else if (k === 'T') o.T = [0, ...v.split('/').map(Number), 0]; else o[k] = Number(v); }
  const E = Eng(o);
  const cfg = kind === 'ms' ? { time: Number(amount) } : { nodes: Number(amount) };
  // pond=T: before each move it also thinks T ms about the position before the opponent's last move (the opponent's
  // time on the real site, where the engine ponders while I think)
  const pond = o.pond || 0; delete o.pond;
  return (moves) => {
    if (pond && moves.length > 3) { E.setStart(); for (const m of moves.slice(0, -1)) E.play(m); for (let t = 0; t < (cfg.time || 0); t += pond) E.think({ time: pond }); }
    E.setStart(); for (const m of moves) E.play(m); return E.think(cfg).move;
  };
}
function game(black, white, opening) {
  const R = GomokuEngine({ ttBits: 8, rule });
  const moves = opening.slice();
  R.setStart(); for (const m of moves) R.play(m);
  for (let k = 0; k < 230; k++) {
    const side = R.stm;
    const m = (side === 1 ? black : white)(moves);
    if (m < 0) return 3 - side;
    if (side === 1 && R.forbidden(m)) return 2;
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
  const R = GomokuEngine({ ttBits: 8, rule }), opening = [];
  R.setStart();
  for (let k = 0; k < 3; k++) {
    let m;
    do { m = (5 + rnd(5)) * 15 + 5 + rnd(5); } while (R.board[m] || R.forbidden(m));
    opening.push(m); R.play(m);
  }
  const a = player(specA), b = player(specB);
  const w1 = game(a, b, opening); score += w1 === 1 ? 1 : w1 === 0 ? 0.5 : 0;
  const a2 = player(specA), b2 = player(specB);
  const w2 = game(b2, a2, opening); score += w2 === 2 ? 1 : w2 === 0 ? 0.5 : 0;
  n += 2;
}
const p = score / n, se = Math.sqrt(p * (1 - p) / n);
const elo = (q) => (q <= 0 ? -Infinity : q >= 1 ? Infinity : -400 * Math.log10(1 / q - 1));
console.log(`${specA} vs ${specB} (${rule}): ${score}/${n} = ${(100 * p).toFixed(0)}% ±${(196 * se).toFixed(0)}, Elo ${elo(p).toFixed(0)} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
