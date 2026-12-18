// shared/ponder.js (미리 생각) in node with a stand-in page: it stops after the turn's cap, stops while the page is
// hidden and goes on when it's shown again on the same turn (with what is left of the cap), not on a later turn.
//   node tools/test-ponder.mjs
const listeners = [];
globalThis.document = { hidden: false, addEventListener: (t, f) => { if (t === 'visibilitychange') listeners.push(f); } };
const setHidden = (h) => { document.hidden = h; for (const f of listeners) f(); };
const { ponderer } = await import('../shared/ponder.js');

let failed = 0;
const check = (ok, what) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`); if (!ok) failed++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let calls = 0;
const think = async (ms) => { calls++; await sleep(ms); return {}; };

// the cap: chunks of 20 ms, cap 100 ms → about 5 chunks, then it stops though it is still my turn
{
  calls = 0;
  const pond = ponderer('reversi', think, 20, 100);
  pond.start(() => true);
  await sleep(300);
  check(calls >= 4 && calls <= 6, `stops after the turn's cap (${calls} searches of 20 ms, cap 100 ms)`);
  await pond.settle();
}
// hidden: stops after the running chunk; shown again on the same turn: goes on, up to the rest of the cap
{
  calls = 0;
  const pond = ponderer('reversi', think, 20, 200);
  pond.start(() => true);
  await sleep(50);
  setHidden(true);
  await sleep(30);
  const atHide = calls;
  await sleep(200);
  check(calls === atHide, `no searches while hidden (${atHide} before, ${calls} after)`);
  setHidden(false);
  await sleep(400);
  check(calls > atHide && calls <= 11, `shown again on the same turn: goes on within the cap (${calls} in all, cap 10)`);
  await pond.settle();
}
// shown again after the turn ended: nothing
{
  calls = 0;
  let mine = true;
  const pond = ponderer('reversi', think, 20, 1000);
  pond.start(() => mine);
  await sleep(30);
  setHidden(true);
  mine = false;
  await pond.settle();
  const n = calls;
  setHidden(false);
  await sleep(100);
  check(calls === n, `shown again after my turn ended: no searches (${calls - n})`);
}
// a new turn starts with the whole cap again
{
  calls = 0;
  const pond = ponderer('reversi', think, 20, 60);
  pond.start(() => true);
  await sleep(150);
  await pond.settle();
  const first = calls;
  pond.start(() => true);
  await sleep(150);
  await pond.settle();
  check(calls - first >= 2, `a new turn thinks again (${first}, then ${calls - first})`);
}
// settle while a chunk runs: waits for it, and nothing runs after
{
  calls = 0;
  const pond = ponderer('reversi', think, 30, 1000);
  pond.start(() => true);
  await sleep(10);
  await pond.settle();
  const n = calls;
  await sleep(100);
  check(calls === n, 'settle: nothing runs after it');
}
if (failed) { console.log(`${failed} failed`); process.exit(1); }
console.log('ok');
