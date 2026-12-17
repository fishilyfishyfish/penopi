// Engine workers. Every game runs its engine in a Web Worker so the page never freezes.
// Protocol (each game's worker.js speaks it): the page posts {id, ...request};
// the worker answers {id, result} or {id, error}, and may post {id, progress} on the way.
//
// call(request, {timeout}) returns a promise. When a call runs past its timeout the worker is killed
// (a WASM call can't be interrupted any other way), the promise rejects with a TimeoutError,
// and the next call starts a fresh worker. restart() does the same on purpose (new game mid-think).

export class TimeoutError extends Error {}

export function workerClient(url, { type = 'module', onProgress = () => {}, onFresh = () => {} } = {}) {
  let worker = null, nextId = 1;
  const pending = new Map();
  function spawn() {
    worker = new Worker(url, { type });
    worker.onmessage = (e) => {
      const { id, progress, error } = e.data;
      const p = pending.get(id);
      if (!p) return;
      if (progress !== undefined) { onProgress(progress); return; }
      pending.delete(id);
      clearTimeout(p.timer);
      if (error) p.reject(new Error(error));
      else p.resolve(e.data.result);
    };
    worker.onerror = (e) => {
      e.preventDefault();
      kill(new Error(e.message || '엔진을 불러오지 못했어'));
    };
    onFresh(); // a fresh worker has a fresh engine: whoever keeps state there must send it again
  }
  function kill(err) {
    if (worker) worker.terminate();
    worker = null;
    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(err); }
    pending.clear();
  }
  function call(req, { timeout = 0, transfer = [] } = {}) {
    if (!worker) spawn();
    const id = nextId++;
    return new Promise((resolve, reject) => {
      const p = { resolve, reject, timer: 0 };
      if (timeout) p.timer = setTimeout(() => kill(new TimeoutError('시간 초과')), timeout);
      pending.set(id, p);
      worker.postMessage({ id, ...req }, transfer);
    });
  }
  return { call, restart: () => kill(new Error('다시 시작')), get alive() { return !!worker; } };
}

// How many helper workers a parallel search may use: spare cores, but few on a phone.
export function spareCores(max) {
  const n = (navigator.hardwareConcurrency || 2) - 1;
  return Math.max(1, Math.min(max, n));
}

// Root parallel search (go, 육각잇기): the same position searched in several workers, each its own tree.
// workerPool(url, opts) makes worker i on first use (client(i)); restart() restarts them all. The game picks how many
// to use: spareCores(3), or one on an easy game (봐주기 wants Penopi weaker). sumRoots adds up [move, visits, wins] lists.
export function workerPool(url, opts) {
  const clients = [];
  return {
    client: (i = 0) => clients[i] || (clients[i] = workerClient(url, opts)),
    restart: () => { for (const c of clients) if (c) c.restart(); },
  };
}
// One parallel search: the workers search in rounds (one round under a second), each round seeing the others' latest
// root counts (share), so they all spend their time on the moves that look best over all of them. A helper that fails
// drops out; if the first one fails, this throws. Returns each worker's {root, playouts, ok}, the first one's first.
export async function parallelSearch(pool, k, req, time, timeout) {
  const rounds = time >= 1000 ? 5 : 1;
  const parts = Array.from({ length: k }, () => ({ root: [], playouts: 0, ok: true }));
  for (let r = 0; r < rounds; r++) {
    const live = [];
    for (let i = 0; i < k; i++) if (parts[i].ok) live.push(i);
    const res = await Promise.allSettled(live.map((i) => {
      const share = sumRoots(parts.filter((p, j) => j !== i && p.ok).map((p) => p.root));
      return pool.client(i).call({ ...req, time: time / rounds, share }, { timeout });
    }));
    res.forEach((x, n) => {
      const p = parts[live[n]];
      if (x.status === 'fulfilled') { p.root = x.value.root; p.playouts += x.value.playouts; }
      else if (live[n] === 0) throw x.reason;
      else p.ok = false;
    });
  }
  return parts;
}
export function sumRoots(lists) {
  const by = new Map();
  for (const list of lists) for (const [m, v, w] of list) {
    const e = by.get(m);
    if (e) { e[1] += v; e[2] += w; } else by.set(m, [m, v, w]);
  }
  return [...by.values()];
}
