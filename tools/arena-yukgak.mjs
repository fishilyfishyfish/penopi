// Engine vs engine for yukgak/engine.js (육각잇기): node tools/arena-yukgak.mjs <A> <B> [pairs = 10] [size = 9] [threads = 4] [seed = 7]
// A player: "p:N" (playouts) or "ms:T", then ",key=value" engine options (expand, raveK, uct; fresh=1: a new tree every
// move; pond=1: also thinks as long again on the opponent's turn, like 미리 생각; par=K: K engines side by side, roots
// added up, like the page's parallel workers; sync=R: in R rounds, each tree sees the others' root counts). Each pair starts from the
// same random first stone (no swap) and swaps colours. Prints A's score (no draws).
import { Worker, isMainThread, parentPort, workerData } from 'worker_threads';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';

const here = fileURLToPath(import.meta.url), root = path.resolve(path.dirname(here), '..');
const require = createRequire(import.meta.url);
if (isMainThread) {
  const [A, B, pairsArg, sizeArg, threadsArg, seedArg] = process.argv.slice(2);
  const pairs = Number(pairsArg || 10), size = Number(sizeArg || 9), threads = Number(threadsArg || 4);
  let seed = Number(seedArg || 7);
  const rnd = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed % n; };
  const jobs = Array.from({ length: pairs }, (_, i) => ({ first: rnd(size * size), seed: i + 1 }));
  let score = 0, n = 0, next = 0, live = 0;
  const t0 = Date.now();
  const start = () => {
    if (next >= jobs.length) {
      if (!live) {
        const p = score / n, se = Math.sqrt(p * (1 - p) / n), elo = (q) => (q <= 0 ? -Infinity : q >= 1 ? Infinity : -400 * Math.log10(1 / q - 1));
        console.log(`${A} vs ${B} (${size}): ${score}/${n} (${(100 * p).toFixed(1)}% ± ${(196 * se).toFixed(1)}), Elo ${elo(p).toFixed(0)}, ${((Date.now() - t0) / 60000).toFixed(1)} min`);
      }
      return;
    }
    const job = jobs[next++]; live++;
    const wk = new Worker(here, { workerData: { A, B, size, job } });
    wk.on('message', (m) => { score += m; n += 2; });
    wk.on('exit', () => { live--; start(); });
  };
  for (let t = 0; t < threads; t++) start();
} else {
  const { HexEngine } = require(path.join(root, 'yukgak', 'engine.js'));
  const { A, B, size, job } = workerData;
  const player = (spec, k) => {
    const [head, ...kv] = spec.split(',');
    const [kind, val] = head.split(':');
    const o = { size, seed: job.seed * 7 + k };
    for (const x of kv) { const [a, b] = x.split('='); o[a] = Number(b); }
    const Es = Array.from({ length: o.par || 1 }, (_, i) => HexEngine({ ...o, seed: o.seed + 7919 * i }));
    const cfg = kind === 'ms' ? { time: Number(val) } : { playouts: Number(val) };
    if (o.fresh) cfg.fresh = true;
    const at = (moves) => { for (const E of Es) { E.setup(size); for (const m of moves) E.play(m); } };
    const go = (moves) => {
      at(moves);
      const sum = new Map();
      if (o.sync && Es.length > 1) { // rounds: each tree sees the others' root counts so far
        const P = cfg.playouts, R = o.sync, last = Es.map(() => []);
        for (let r = 0; r < R; r++) Es.forEach((E, i) => {
          const share = last.filter((_, j) => j !== i).flat();
          last[i] = E.think({ ...cfg, playouts: Math.ceil(P / R), share }).root;
        });
        for (const l of last) for (const [m, v] of l) sum.set(m, (sum.get(m) || 0) + v);
      } else for (const E of Es) for (const [m, v] of E.think(cfg).root) sum.set(m, (sum.get(m) || 0) + v);
      let r = -1, bv = -1;
      for (const [m, v] of sum) if (v > bv) { bv = v; r = m; }
      if (r < 0) { const l = Es[0].legal().filter((x) => x >= 0); r = l[0]; } // no swap in these games
      return r;
    };
    go.ponder = (moves) => { if (o.pond) { at(moves); for (const E of Es) E.think(cfg); } };
    return go;
  };
  const game = (black, white) => {
    const R = HexEngine({ size }), moves = [job.first];
    R.play(job.first);
    while (!R.winner()) {
      const [me, other] = R.toMove === 1 ? [black, white] : [white, black];
      other.ponder(moves);
      const m = me(moves); moves.push(m); R.play(m);
    }
    return R.winner();
  };
  let s = game(player(A, 1), player(B, 2)) === 1 ? 1 : 0;
  s += game(player(B, 3), player(A, 4)) === 2 ? 1 : 0;
  parentPort.postMessage(s);
}
