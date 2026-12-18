// Thinking on the player's time (미리 생각). While it's my turn, the page asks the engine worker for short searches
// of the position I'm to move in, one after another, until I move. Alpha-beta workers keep their transposition table
// between searches and the Monte Carlo ones keep their tree, so what the engine learned about my likely replies is
// there when its own turn comes. Not when easing (봐주기): then Penopi is meant to think less.
// Every game with 미리 생각 uses this one (chess with 0.7 s searches).
// It stops, so a page left open doesn't keep the phone busy:
//   - after PONDER_CAP of thinking on one turn of mine (a game left alone mid-turn)
//   - while the page is hidden (another tab or app, the screen off); shown again on the same turn, it goes on with
//     what is left of the turn's PONDER_CAP
//
//   const pond = ponderer('reversi', think);           // think(ms) → info, or null when the worker was restarted
//   pond.start(() => still my turn in the same position);  // when my turn starts
//   await pond.settle();                               // before the engine's own search (waits for the running chunk)
//   pond.cancel();                                     // new game / leaving
import { easePlan } from './ease.js';

// PONDER_CAP is a guess, not measured: past some point a fixed-size transposition table stops gaining much
export const PONDER_MS = 500, PONDER_CAP = 60000;
const hidden = () => typeof document !== 'undefined' && document.hidden;

export function ponderer(game, think, ms = PONDER_MS, cap = PONDER_CAP) {
  let job = null, gen = 0, turn = null; // turn: {my, stillMine, spent, running}
  function run() {
    const t = turn;
    if (!t || t.running || t.my !== gen) return;
    t.running = true;
    job = (async () => {
      try {
        while (t.my === gen && t.stillMine() && t.spent < cap && !hidden()) {
          const t0 = Date.now();
          const info = await think(ms);
          t.spent += Date.now() - t0;
          if (!info) break;
        }
      } finally { t.running = false; }
    })();
  }
  if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (!hidden()) run(); });
  return {
    start(stillMine) {
      const my = ++gen;
      job = null; turn = null;
      if (easePlan(game, 1e6).time !== 1e6) return;
      turn = { my, stillMine, spent: 0, running: false };
      run();
    },
    async settle() {
      const j = job;
      job = null; turn = null; gen++;
      if (j) await j;
    },
    cancel() { job = null; turn = null; gen++; },
  };
}
