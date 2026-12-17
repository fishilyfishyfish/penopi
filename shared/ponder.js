// Thinking on the player's time (미리 생각). While it's my turn, the page asks the engine worker for short searches
// of the position I'm to move in, one after another, until I move. Alpha-beta workers keep their transposition table
// between searches and the Monte Carlo ones keep their tree, so what the engine learned about my likely replies is
// there when its own turn comes. Not when easing (봐주기): then Penopi is meant to think less.
// Chess, gomoku and draughts have their own copy of this (written first); the other games use this one.
//
//   const pond = ponderer('reversi', think);           // think(ms) → info, or null when the worker was restarted
//   pond.start(() => still my turn in the same position);  // when my turn starts
//   await pond.settle();                               // before the engine's own search (waits for the running chunk)
//   pond.cancel();                                     // new game / leaving
import { easePlan } from './ease.js';

export const PONDER_MS = 500;

export function ponderer(game, think, ms = PONDER_MS) {
  let job = null, gen = 0;
  return {
    start(stillMine) {
      const my = ++gen;
      job = null;
      if (easePlan(game, 1e6).time !== 1e6) return;
      job = (async () => {
        while (my === gen && stillMine()) {
          if (!(await think(ms))) break;
        }
      })();
    },
    async settle() {
      const j = job;
      job = null; gen++;
      if (j) await j;
    },
    cancel() { job = null; gen++; },
  };
}
