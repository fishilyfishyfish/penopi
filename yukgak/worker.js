// 육각잇기 engine (engine.js) in a background worker (shared/engine.js protocol).
// A request is the board size and the game so far (cells, −2 = swap) plus how long to think (and, searching side by side
// with other workers, their root counts: share); the answer is the engine's info.
importScripts('engine.js');
let E = null;
onmessage = (e) => {
  const { id, size, moves, time, share } = e.data;
  try {
    if (!E) E = HexEngine({ size, seed: (Math.random() * 0x7fffffff) | 1 }); // own playout randomness per worker
    E.setup(size);
    for (const m of moves) E.play(m);
    postMessage({ id, result: E.think({ time, share }) });
  } catch (err) {
    postMessage({ id, error: String((err && err.stack) || err) });
  }
};
