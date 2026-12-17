// Gomoku engine (written for Penopi). Plain script, no build: loaded by worker.js (importScripts), by the page
// (rules) and by node (tools/test-gomoku.mjs).
//
// 15×15, Black moves first, five in a row wins. Three rule sets:
//   'free'   five or more in a row wins, for both sides
//   'ban33'  as free, but Black may not make two open threes at once (double three)
//   'renju'  Black may not make a double three, a double four or an overline (six or more), and Black wins only
//            with exactly five; White wins with five or more. A move that makes Black's five is never forbidden.
// A full board is a draw.
//
// Board: Int8Array(225), sq = row*15 + col; 0 empty, 1 black, 2 white.
// Evaluation: every 5-square window on the board (572 of them) counts the stones of each colour in it; a window
// holding only one colour is worth T[count] to that colour. The counts and both totals are kept up to date
// on every move, so evaluation is O(1). Move ordering uses the same windows (what a stone there would add for
// me plus what it would take away from the opponent).
// Search: alpha-beta (PVS) with iterative deepening, a transposition table, only the best-looking candidates
// near the stones, and the forcing facts at every node: a five now wins, an opponent's five threat must be
// blocked (two threats lose), and a search of continuous fours (VCF) for a forced win.
'use strict';

function GomokuEngine(opts) {
  opts = opts || {};
  const N = 15, NN = N * N, BLACK = 1, WHITE = 2;
  const WIN = 100000, WIN_BOUND = WIN - 1000, INF = WIN + 1;
  const DIRS = [[0, 1], [1, 0], [1, 1], [1, -1]];
  const T = opts.T || [0, 2, 24, 240, 2400, 0]; // a window's worth by stones of one colour in it (five ends the game)
  let rule = opts.rule || 'free';

  const board = new Int8Array(NN);
  let stm = BLACK, count = 0;
  const history = [];
  // ---------- windows ----------
  const WIN_CELLS = [];                 // window → its 5 squares
  const OF = Array.from({ length: NN }, () => []); // square → windows containing it
  const OFD = Array.from({ length: NN }, () => []); // …and the direction of each of those windows
  for (let di = 0; di < 4; di++) for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    const [dr, dc] = DIRS[di];
    const er = r + 4 * dr, ec = c + 4 * dc;
    if (er < 0 || er >= N || ec < 0 || ec >= N) continue;
    const w = WIN_CELLS.length, cells = [];
    for (let k = 0; k < 5; k++) cells.push((r + k * dr) * N + (c + k * dc));
    WIN_CELLS.push(cells);
    for (const s of cells) { OF[s].push(w); OFD[s].push(di); }
  }
  const NW = WIN_CELLS.length;
  const cnt = [null, new Int8Array(NW), new Int8Array(NW)];
  const total = [0, 0, 0];
  // windows by how many stones of one colour they hold (and none of the other): H[colour][1..5]
  const H = [null, new Int32Array(6), new Int32Array(6)];
  const worth = (w, color) => (cnt[3 - color][w] ? 0 : T[cnt[color][w]]);
  // squares within two of a stone (candidate moves)
  const near = new Int16Array(NN);
  const NEAR = Array.from({ length: NN }, (_, s) => {
    const r = Math.floor(s / N), c = s % N, out = [];
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
      const rr = r + dr, cc = c + dc;
      if ((dr || dc) && rr >= 0 && rr < N && cc >= 0 && cc < N) out.push(rr * N + cc);
    }
    return out;
  });
  // Zobrist keys
  let seed = 0x1b873593 | 0;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return seed | 0; };
  const Z1 = new Int32Array(3 * NN), Z2 = new Int32Array(3 * NN);
  for (let i = 0; i < Z1.length; i++) { Z1[i] = rnd(); Z2[i] = rnd(); }
  let h1 = 0, h2 = 0;

  // windows with 2 / 3 / 4 stones of one colour and none of the other, kept as lists (hot[colour][2|3|4]) so that
  // five threats and four-making moves are found without scanning every window
  const hot = [null, [null, null, [], [], []], [null, null, [], [], []]];
  const hpos = [null, new Int16Array(NW), new Int16Array(NW)];
  function hotOff(w) {
    for (let c = 1; c <= 2; c++) {
      const l = cnt[c][w];
      if (l >= 2 && l <= 4 && !cnt[3 - c][w]) {
        const list = hot[c][l], i = hpos[c][w], last = list.pop();
        if (last !== w) { list[i] = last; hpos[c][last] = i; }
      }
    }
  }
  function hotOn(w) {
    for (let c = 1; c <= 2; c++) {
      const l = cnt[c][w];
      if (l >= 2 && l <= 4 && !cnt[3 - c][w]) { const list = hot[c][l]; hpos[c][w] = list.length; list.push(w); }
    }
  }
  // hot-list bookkeeping for window w of colour c whose count of c's stones is `a` (the other colour has none)
  function hotRemove(c, a, w) { const list = hot[c][a], i = hpos[c][w], last = list.pop(); if (last !== w) { list[i] = last; hpos[c][last] = i; } }
  function hotAdd(c, a, w) { const list = hot[c][a]; hpos[c][w] = list.length; list.push(w); }
  // the totals: a window with stones of only one colour is worth T[count] to it. Placing a stone of `color` (count a -> a+1, the
  // other colour has b): if b = 0 the window's worth for color grows; if b > 0 and a = 0 the window stops being the other
  // colour's.
  function place(s, color) {
    const opp = 3 - color, cc = cnt[color], oo = cnt[opp], ws = OF[s];
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i], a = cc[w], b = oo[w];
      if (b === 0) {
        if (a >= 2 && a <= 4) hotRemove(color, a, w);
        cc[w] = a + 1; total[color] += T[a + 1] - T[a]; H[color][a]--; H[color][a + 1]++;
        if (a >= 1 && a <= 3) hotAdd(color, a + 1, w);
      } else {
        cc[w] = a + 1;
        if (a === 0) { total[opp] -= T[b]; H[opp][b]--; if (b >= 2 && b <= 4) hotRemove(opp, b, w); }
      }
    }
    board[s] = color; count++;
    for (const t of NEAR[s]) near[t]++;
    h1 ^= Z1[color * NN + s]; h2 ^= Z2[color * NN + s];
  }
  function lift(s) {
    const color = board[s], opp = 3 - color, cc = cnt[color], oo = cnt[opp], ws = OF[s];
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i], a = cc[w], b = oo[w]; // a >= 1: the stone is in the window
      if (b === 0) {
        if (a >= 2 && a <= 4) hotRemove(color, a, w);
        cc[w] = a - 1; total[color] += T[a - 1] - T[a]; H[color][a]--; H[color][a - 1]++;
        if (a >= 3 && a <= 5) hotAdd(color, a - 1, w);
      } else {
        cc[w] = a - 1;
        if (a === 1) { total[opp] += T[b]; H[opp][b]++; if (b >= 2 && b <= 4) hotAdd(opp, b, w); }
      }
    }
    board[s] = 0; count--;
    for (const t of NEAR[s]) near[t]--;
    h1 ^= Z1[color * NN + s]; h2 ^= Z2[color * NN + s];
  }
  function make(s) { place(s, stm); history.push(s); stm = 3 - stm; }
  function unmake() { const s = history.pop(); lift(s); stm = 3 - stm; }

  // ---------- lines (exact rule checks) ----------
  const at = (r, c) => (r < 0 || r >= N || c < 0 || c >= N ? -1 : board[r * N + c]);
  // stones of `color` in a row through s along d, counting s as `color`
  function run(s, color, dr, dc) {
    const r = Math.floor(s / N), c = s % N;
    let n = 1;
    for (let k = 1; at(r + k * dr, c + k * dc) === color; k++) n++;
    for (let k = 1; at(r - k * dr, c - k * dc) === color; k++) n++;
    return n;
  }
  const exactFive = (color) => rule === 'renju' && color === BLACK;
  // would a stone of `color` on empty s make a winning five?
  function makesFive(s, color) {
    for (const [dr, dc] of DIRS) {
      const n = run(s, color, dr, dc);
      if (exactFive(color) ? n === 5 : n >= 5) return true;
    }
    return false;
  }
  function overline(s, color) { for (const [dr, dc] of DIRS) if (run(s, color, dr, dc) >= 6) return true; return false; }
  // The line through s along d as 13 cells (s in the middle, index 6): 1 = color, 0 = empty, 2 = blocked.
  function line(s, color, dr, dc, out) {
    const r = Math.floor(s / N), c = s % N;
    for (let k = -6; k <= 6; k++) { const v = at(r + k * dr, c + k * dc); out[k + 6] = v === color ? 1 : v === 0 ? 0 : 2; }
    return out;
  }
  const L = new Int8Array(13);
  // fives a stone on line index e would complete together with the centre (s already placed): count the
  // distinct sets of four existing stones that make a five with e — so a straight four counts once and
  // two fours on one line count twice
  function foursOnLine(ln, exact) {
    const keys = new Set();
    for (let e = 2; e <= 10; e++) {
      if (ln[e] !== 0) continue;
      ln[e] = 1;
      let a = 6, b = 6;
      while (ln[a - 1] === 1) a--;
      while (ln[b + 1] === 1) b++;
      const len = b - a + 1;
      if (a <= e && e <= b && (exact ? len === 5 : len >= 5)) {
        // the four stones besides e (for length 5); an overline-capable run under 'free' is still one five
        const k = [];
        for (let i = a; i <= b; i++) if (i !== e) k.push(i);
        keys.add(k.join(','));
      }
      ln[e] = 0;
    }
    return keys.size;
  }
  // does placing on line index e make a straight four (_XXXX_ that becomes five at either end) with the centre?
  function straightFourAt(ln, e, exact) {
    if (ln[e] !== 0) return false;
    ln[e] = 1;
    let a = 6, b = 6;
    while (ln[a - 1] === 1) a--;
    while (ln[b + 1] === 1) b++;
    let ok = a <= e && e <= b && b - a + 1 === 4 && ln[a - 1] === 0 && ln[b + 1] === 0;
    if (ok && exact) ok = ln[a - 2] !== 1 && ln[b + 2] !== 1; // filling an end must not make six
    ln[e] = 0;
    return ok;
  }
  // Is a black stone on empty s forbidden under the current rule? (white is never restricted)
  function forbidden(s, depth = 0) {
    if (rule === 'free' || board[s] !== 0) return false;
    if (makesFive(s, BLACK)) return false; // a five takes precedence
    // quick no: a double three needs open windows holding two black stones in two directions; a double four or an overline
    // needs a window holding three
    {
      const ws = OF[s], ds = OFD[s], cb = cnt[BLACK], cw = cnt[WHITE];
      let dmask = 0, strong = false;
      for (let i = 0; i < ws.length; i++) {
        const w = ws[i];
        if (cw[w]) continue;
        const b = cb[w];
        if (b >= 3) { strong = true; break; }
        if (b === 2) dmask |= 1 << ds[i];
      }
      if (!strong && (dmask & (dmask - 1)) === 0) return false;
    }
    const exact = rule === 'renju';
    place(s, BLACK);
    let bad = false;
    if (exact && overline(s, BLACK)) bad = true;
    let fours = 0, threes = 0;
    if (!bad) for (const [dr, dc] of DIRS) {
      line(s, BLACK, dr, dc, L);
      if (exact) fours += foursOnLine(L, true);
      // an open three: some empty point on this line makes a straight four (and isn't itself forbidden, for renju)
      const r = Math.floor(s / N), c = s % N;
      for (let e = 2; e <= 10; e++) {
        if (e === 6 || !straightFourAt(L, e, exact)) continue;
        if (exact && depth < 2) {
          const k = e - 6, es = (r + k * dr) * N + (c + k * dc);
          if (forbidden(es, depth + 1)) continue;
          line(s, BLACK, dr, dc, L); // restore the buffer after the nested check
        }
        threes++; break;
      }
    }
    if (exact && fours >= 2) bad = true;
    if (threes >= 2) bad = true;
    lift(s);
    return bad;
  }

  // for the page's remarks: what the stone on s (already placed) makes — fours (five threats through it) and
  // open threes (lines through it that one more stone turns into a straight four)
  function shape(s) {
    const color = board[s], exact = exactFive(color);
    let fours = 0, threes = 0;
    if (!color) return { fours, threes };
    for (const [dr, dc] of DIRS) {
      line(s, color, dr, dc, L);
      const f = foursOnLine(L, exact);
      fours += f;
      if (!f) for (let e = 2; e <= 10; e++) if (e !== 6 && straightFourAt(L, e, exact)) { threes++; break; }
    }
    return { fours, threes };
  }
  // the five in a row through s, if any (for drawing the winning line)
  function fiveLine(s) {
    const color = board[s], r = Math.floor(s / N), c = s % N;
    for (const [dr, dc] of DIRS) {
      let a = 0, b = 0;
      while (at(r + (a - 1) * dr, c + (a - 1) * dc) === color) a--;
      while (at(r + (b + 1) * dr, c + (b + 1) * dc) === color) b++;
      if (b - a + 1 >= 5) return [(r + a * dr) * N + (c + a * dc), (r + b * dr) * N + (c + b * dc)];
    }
    return null;
  }
  // squares that complete a winning five for `color` right now
  function fivePoints(color, out) {
    out.length = 0;
    const list = hot[color][4];
    for (let i = 0; i < list.length; i++) {
      for (const s of WIN_CELLS[list[i]]) if (!board[s] && !out.includes(s) && makesFive(s, color)) out.push(s);
    }
    return out;
  }

  // ---------- evaluation and ordering ----------
  // opts.ev = {me: [w1..w4], them: [w1..w4], tempo}: windows with 1–4 stones of the side to move and of the other side weighed apart
  // (optionally by colour: ev.black / ev.white with the same shape). Without it: T for both, + 30.
  // Default fitted 2026-12-17 to 2.5만 self-play positions (see CLAUDE.md); ev: 0 gives the old T + 30.
  const EV0 = { me: [14.8, 103.9, 299.7, 2400], them: [9.7, 62.6, 363.5, 2400], tempo: 30.7 };
  const ev = opts.ev === undefined ? EV0 : opts.ev;
  const EV = ev ? [null, ev.black || ev, ev.white || ev] : null;
  const evaluate = EV
    ? () => {
      const e = EV[stm], a = H[stm], b = H[3 - stm];
      return Math.round(e.me[0] * a[1] + e.me[1] * a[2] + e.me[2] * a[3] + e.me[3] * a[4]
        - e.them[0] * b[1] - e.them[1] * b[2] - e.them[2] * b[3] - e.them[3] * b[4] + e.tempo);
    }
    : () => total[stm] - total[3 - stm] + 30;
  // what one more stone adds to a window that holds `n` stones of my colour and none of theirs (GA), or takes away from a window
  // that holds n of theirs and none of mine (GB)
  const GA = [], GB = [];
  for (let n = 0; n <= 4; n++) {
    GA.push(T[n + 1 > 4 ? 4 : n + 1] * (n + 1 >= 5 ? 50 : 1) - T[n]);
    GB.push((T[n + 1 > 4 ? 4 : n + 1] * (n + 1 >= 5 ? 40 : 1) - T[n]) * 0.8);
  }
  function gain(s, color) { // what a stone here adds for color, plus what it takes from the other side
    let g = 0;
    const cm = cnt[color], co = cnt[3 - color], ws = OF[s];
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i], me = cm[w], them = co[w];
      if (!them) g += GA[me];
      if (!me) g += GB[them];
    }
    return g;
  }
  const KEYS = new Float64Array(NN);
  function candidates(limit) {
    const out = [];
    if (!count) { out.push(7 * N + 7); return out; }
    // sort by score (best first, ties by square number): score and square in one number, sorted natively
    let n = 0;
    for (let s = 0; s < NN; s++) if (!board[s] && near[s]) KEYS[n++] = Math.floor(gain(s, stm) * 8) * 256 + (255 - s);
    const keys = KEYS.subarray(0, n).sort();
    const take = limit && n > limit * 2 ? limit * 2 : n; // twice the limit: forbidden ones are dropped later
    for (let i = 0; i < take; i++) out.push(255 - (((keys[n - 1 - i] % 256) + 256) % 256));
    return out;
  }

  // ---------- VCF: a win by continuous fours ----------
  const FP = [[], [], []];
  for (let i = 0; i < 64; i++) FP.push([]);
  function vcf(depth, p) {
    const me = stm, opp = 3 - me;
    const mine = fivePoints(me, FP[p % FP.length]);
    if (mine.length) return true;
    if (depth <= 0) return false;
    const theirs = fivePoints(opp, []);
    if (theirs.length) return false; // they threaten five: a four of ours doesn't answer that (unless it's five)
    // moves of mine that make a four (a new five threat)
    const tried = [];
    const ws = hot[me][3].slice(); // the lists change while we make moves
    for (let wi = 0; wi < ws.length; wi++) {
      for (const s of WIN_CELLS[ws[wi]]) {
        if (board[s] || tried.includes(s)) continue;
        tried.push(s);
        if (me === BLACK && forbidden(s)) continue;
        make(s);
        const threats = fivePoints(me, []);
        let win = false;
        if (threats.length >= 2) win = !fivePoints(opp, []).length; // two threats, and they have no five of their own
        else if (threats.length === 1) {
          const b = threats[0];
          if (!fivePoints(opp, []).length || fivePoints(opp, []).includes(b)) {
            const blockedByForbidden = opp === BLACK && forbidden(b);
            if (blockedByForbidden) win = true;
            else { make(b); if (!makesFiveAfter(b, opp)) win = vcf(depth - 1, p + 2); unmake(); }
          }
        }
        unmake();
        if (win) return true;
      }
    }
    return false;
  }
  // ---------- VCT: a win by fours and open threes ----------
  // attack(): the side to move tries to force a win with moves that make a four (a five threat) or an open
  // three; defend(): the other side's replies are every move that could answer (the empty squares of the
  // attacker's three- and four-windows, their own fours), and every one of them must lose. vd / td = how many
  // more fours / threes the attacker may play.
  const STAMP = new Int32Array(NN);
  let stampN = 0, vctBudget = 0, vctMove = -1;
  function attack(vd, td, p) {
    const me = stm, opp = 3 - me;
    if (fivePoints(me, FP[p % FP.length]).length) return true;
    const theirs = fivePoints(opp, []);
    if (theirs.length >= 2) return false;
    if (theirs.length === 1) {
      const b = theirs[0];
      if (me === BLACK && forbidden(b)) return false;
      make(b);
      const r = defend(vd, td, p + 1);
      unmake();
      return r;
    }
    if (vd <= 0 || vctBudget <= 0) return false;
    const stamp = ++stampN, cand = [];
    const ws = hot[me][3];
    for (let i = 0; i < ws.length; i++) for (const s of WIN_CELLS[ws[i]]) if (!board[s] && STAMP[s] !== stamp) { STAMP[s] = stamp; cand.push(s); }
    const nFour = cand.length;
    if (td > 0) {
      const w2 = hot[me][2];
      for (let i = 0; i < w2.length; i++) for (const s of WIN_CELLS[w2[i]]) if (!board[s] && STAMP[s] !== stamp) { STAMP[s] = stamp; cand.push(s); }
    }
    for (let ci = 0; ci < cand.length; ci++) {
      const s = cand[ci];
      if (me === BLACK && forbidden(s)) continue;
      vctBudget--;
      make(s);
      let ok = false;
      if (ci < nFour || fivePoints(me, []).length) ok = defend(vd - 1, td, p + 1);
      else if (shape(s).threes > 0) ok = defend(vd - 1, td - 1, p + 1);
      unmake();
      if (ok) { if (p === 0) vctMove = s; return true; }
      if (vctBudget <= 0) return false;
    }
    return false;
  }
  function defend(vd, td, p) {
    const d = stm, a = 3 - d;
    if (fivePoints(d, []).length) return false;
    const mine = fivePoints(a, FP[p % FP.length]);
    if (mine.length >= 2) return true;
    const reps = [];
    if (mine.length === 1) reps.push(mine[0]);
    else {
      const stamp = ++stampN;
      const wa = hot[a][3];
      for (let i = 0; i < wa.length; i++) for (const s of WIN_CELLS[wa[i]]) if (!board[s] && STAMP[s] !== stamp) { STAMP[s] = stamp; reps.push(s); }
      if (!reps.length) return false; // no real threat to answer
      const wd = hot[d][3];
      for (let i = 0; i < wd.length; i++) for (const s of WIN_CELLS[wd[i]]) if (!board[s] && STAMP[s] !== stamp) { STAMP[s] = stamp; reps.push(s); }
    }
    for (let i = 0; i < reps.length; i++) {
      const r = reps[i];
      if (d === BLACK && forbidden(r)) continue;
      make(r);
      const ok = attack(vd, td, p + 1);
      unmake();
      if (!ok) return false;
    }
    return true;
  }
  function vct(vd, td, p, budget) { vctBudget = budget; return attack(vd, td, p); }
  const makesFiveAfter = (s, color) => { // the stone just placed on s made a five?
    for (const [dr, dc] of DIRS) { const n = run(s, color, dr, dc); if (exactFive(color) ? n === 5 : n >= 5) return true; }
    return false;
  };

  // ---------- search ----------
  const TT_BITS = opts.ttBits || 18, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
  const tKey = new Int32Array(TT_SIZE), tScore = new Int32Array(TT_SIZE), tMove = new Int16Array(TT_SIZE).fill(-1);
  const tDepth = new Int8Array(TT_SIZE), tFlag = new Int8Array(TT_SIZE);
  let nodes = 0, deadline = 0, stopped = false, maxNodes = 0, rootBest = -1;
  const BEAM = opts.beam || 10, VCFD = opts.vcf || 6, VCTD = opts.vct || 0, VCTB = opts.vctb || 400, RVCT = opts.rvct || 0, RVCTB = opts.rvctb || 3000, GUARD = opts.guard || 0, GUARDB = opts.guardb || 600, GUARD_VD = opts.guardvd || 8, LMR = opts.lmr === undefined ? 1 : opts.lmr, LMR_FROM = opts.lmrFrom || 5;
  function timeUp() {
    if ((nodes & 255) === 0 && ((deadline && Date.now() >= deadline) || (maxNodes && nodes >= maxNodes))) stopped = true;
    return stopped;
  }
  const legalFor = (s) => !board[s] && !(stm === BLACK && forbidden(s));
  function search(depth, alpha, beta, p, pv) {
    nodes++;
    if (timeUp()) return 0;
    if (count === NN) return 0;
    const me = stm, opp = 3 - me;
    if (fivePoints(me, FP[p % FP.length]).length) return WIN - p - 1;
    const theirs = fivePoints(opp, []);
    let moves;
    if (theirs.length >= 2) return -(WIN - p - 2);
    if (theirs.length === 1) {
      if (!legalFor(theirs[0])) return -(WIN - p - 2);
      moves = [theirs[0]];
    }
    if (depth <= 0 && !moves) {
      if (VCTD ? vct(VCFD, VCTD, p, VCTB) : vcf(VCFD, p)) return WIN - p - 20;
      return evaluate();
    }
    const idx = h1 & TT_MASK;
    let ttMove = -1;
    if (tFlag[idx] && tKey[idx] === h2) {
      ttMove = tMove[idx];
      if (!pv && tDepth[idx] >= depth) {
        const s = tScore[idx], fl = tFlag[idx];
        if (fl === 1 || (fl === 2 && s >= beta) || (fl === 3 && s <= alpha)) return s;
      }
    }
    if (!moves) {
      moves = candidates(BEAM);
      if (ttMove >= 0 && !board[ttMove]) { moves = moves.filter((m) => m !== ttMove); moves.unshift(ttMove); }
    }
    const a0 = alpha;
    let best = -INF, bestMove = -1, n = 0;
    for (const m of moves) {
      if (n >= BEAM && moves.length > 1) break;
      if (me === BLACK && forbidden(m)) continue;
      n++;
      make(m);
      let sc;
      const ext = moves.length === 1 ? 1 : 0; // a forced block costs no depth
      if (n === 1) sc = -search(depth - 1 + ext, -beta, -alpha, p + 1, pv);
      else {
        const red = LMR && n > LMR_FROM && depth >= 3 && !ext ? 1 : 0; // late moves get a shallower look first
        sc = -search(depth - 1 + ext - red, -alpha - 1, -alpha, p + 1, false);
        if (red && sc > alpha) sc = -search(depth - 1 + ext, -alpha - 1, -alpha, p + 1, false);
        if (sc > alpha && sc < beta) sc = -search(depth - 1 + ext, -beta, -alpha, p + 1, true);
      }
      unmake();
      if (stopped) return 0;
      if (sc > best) { best = sc; bestMove = m; if (p === 0) rootBest = m; }
      if (sc > alpha) alpha = sc;
      if (alpha >= beta) break;
    }
    if (bestMove < 0) return -(WIN - p - 2); // nothing legal near: treat as lost (only with forbidden moves everywhere)
    tKey[idx] = h2; tMove[idx] = bestMove; tDepth[idx] = depth; tScore[idx] = best;
    tFlag[idx] = best <= a0 ? 3 : best >= beta ? 2 : 1;
    return best;
  }
  // cfg: {time, depth, nodes}. Returns {move, score, depth, nodes, ms}; score from the side to move.
  function think(cfg) {
    cfg = cfg || {};
    const t0 = Date.now();
    deadline = cfg.time ? t0 + cfg.time : 0;
    maxNodes = cfg.nodes || 0;
    nodes = 0; stopped = false;
    const info = { move: -1, score: 0, depth: 0, nodes: 0, ms: 0 };
    if (!count) { info.move = 7 * N + 7; return info; }
    const legal = legalMoves();
    if (!legal.length) return info;
    // a five now; a block of their five; a forced win by fours
    const mine = fivePoints(stm, []);
    if (mine.length) { info.move = mine[0]; info.score = WIN - 1; info.ms = Date.now() - t0; return info; }
    let best = candidates(0).find((s) => legalFor(s)) ?? legal[0];
    // a forced win by fours and open threes from here (searched once, deeper than at the leaves)
    if (RVCT) {
      vctMove = -1;
      if (vct(12, RVCT, 0, RVCTB) && vctMove >= 0) { info.move = vctMove; info.score = WIN - 30; info.ms = Date.now() - t0; return info; }
    }
    const maxDepth = cfg.depth || 30;
    for (let d = 1; d <= maxDepth; d++) {
      rootBest = -1;
      const sc = search(d, -INF, INF, 0, true);
      if (stopped) { if (rootBest >= 0 && d > 1) best = rootBest; break; }
      if (rootBest >= 0) best = rootBest;
      info.depth = d; info.score = sc;
      if (Math.abs(sc) >= WIN_BOUND) break;
      if (cfg.time && Date.now() - t0 > cfg.time * 0.45) break;
      if (maxNodes && nodes > maxNodes * 0.5) break;
    }
    // does the opponent win by fours and threes after my move? then look for a move that stops that
    if (GUARD && Math.abs(info.score) < WIN_BOUND) best = guard(best, t0, cfg);
    info.move = best; info.nodes = nodes; info.ms = Date.now() - t0;
    return info;
  }
  function guard(best, t0, cfg) {
    const opp = 3 - stm, limit = cfg.time ? t0 + cfg.time * 1.3 : 0;
    const list = [best];
    for (const m of candidates(BEAM * 2)) if (m !== best && legalFor(m)) list.push(m);
    for (let i = 0; i < list.length && i < 24; i++) {
      if (i && limit && Date.now() > limit) break;
      make(list[i]);
      const lost = vct(GUARD_VD, GUARD, 0, GUARDB);
      unmake();
      if (!lost) return list[i];
    }
    return best;
  }

  // ---------- for the page ----------
  function legalMoves() { const out = []; for (let s = 0; s < NN; s++) if (legalFor(s)) out.push(s); return out; }
  function setStart() { history.length = 0; for (let q = 0; q < NN; q++) if (board[q]) lift(q); stm = BLACK; }
  // an arbitrary position (for tests): stones of each colour, and who moves
  function setPosition(blacks, whites, side) {
    setStart();
    for (const sq of blacks) place(sq, BLACK);
    for (const sq of whites) place(sq, WHITE);
    stm = side || BLACK;
  }
  // after the last move: 'win' (the side that just moved made five), 'draw' (full board), ''
  function status() {
    if (!history.length) return '';
    const s = history[history.length - 1], color = board[s];
    if (makesFiveAfter(s, color)) return 'win';
    if (count === NN) return 'draw';
    return '';
  }
  const sqName = (s) => 'ABCDEFGHJKLMNOP'[s % N] + (N - Math.floor(s / N));

  return {
    N, BLACK, WHITE, WIN, WIN_BOUND,
    setRule(r) { rule = r; }, get rule() { return rule; },
    setStart, setPosition, play: make, undo: unmake, legalMoves, hist: (c) => Array.from(H[c]), forbidden: (s) => stm === BLACK && forbidden(s), status, think, evaluate, sqName,
    fivePoints: (color) => fivePoints(color, []), vcf: (d) => vcf(d || 10, 0), shape, fiveLine,
    get stm() { return stm; }, get board() { return board; }, get count() { return count; }, get last() { return history[history.length - 1]; },
  };
}
if (typeof module !== 'undefined') module.exports = { GomokuEngine };
