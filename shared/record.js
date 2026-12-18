// Win/loss records, kept in this browser (localStorage), one per game, plus when Penopi last saw me.
// streak: Penopi's wins in a row, hstreak: mine.

export const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};

const EMPTY = { games: 0, penopi: 0, human: 0, draws: 0, streak: 0, hstreak: 0 }; // plus last: time of the last save

// legacy: a record kept by an older page on this same site (LOA 튀르크's "turk-record"), taken over once.
export function loadRecord(gameId, legacy) {
  const key = `penopi.${gameId}.record`;
  let saved = store.get(key, null);
  if (!saved && legacy) {
    const old = store.get(legacy, null);
    if (old && old.games) saved = { ...old, penopi: old.turk || 0 };
  }
  const rec = Object.assign({}, EMPTY, saved || {});
  delete rec.turk;
  return {
    rec,
    save() { rec.last = Date.now(); store.set(key, rec); },
    reset() { Object.assign(rec, EMPTY); rec.last = Date.now(); store.set(key, rec); },
    // result: 'human' | 'penopi' | 'draw'. Returns my win streak that Penopi just broke (0 if none).
    add(result) {
      // start from what is stored now: another tab of the same game, or an imported record, may have changed it since
      // this page read it (a stored record only: the legacy one is taken over by this first save)
      const now = store.get(key, null);
      if (now) { for (const k of Object.keys(rec)) delete rec[k]; Object.assign(rec, EMPTY, now); }
      rec.games++;
      let broke = 0;
      if (result === 'human') { rec.human++; rec.hstreak++; rec.streak = 0; }
      else if (result === 'penopi') { broke = rec.hstreak; rec.penopi++; rec.streak++; rec.hstreak = 0; }
      else { rec.draws++; rec.streak = rec.hstreak = 0; }
      rec.last = Date.now();
      store.set(key, rec);
      return broke;
    },
  };
}

// Asks the browser to keep this site's storage (the records) when space runs low instead of clearing it with the cache:
// called when a game ends (shell.js) and after importing records (the lobby), at most once a week until the browser says
// yes. Chrome decides by itself (often yes for a site added to the home screen); Firefox asks the person, so it is asked
// only then, not on opening a page. Not on leaving a page: the answer would come after the page was put away in the
// back/forward cache and run script there, which drops the page from the cache.
export function keepRecords() {
  const s = typeof navigator !== 'undefined' && navigator.storage;
  if (!s || !s.persist || Date.now() - store.get('penopi.keepAsked', 0) < 7 * 86400000) return;
  store.set('penopi.keepAsked', Date.now());
  s.persisted().then((yes) => yes || s.persist()).catch(() => {});
}

// Days since the last visit to any page of the site (0 on the first visit), and mark this one.
export function visit() {
  const last = store.get('penopi.lastVisit', 0);
  store.set('penopi.lastVisit', Date.now());
  return { first: !last, days: last ? Math.floor((Date.now() - last) / 86400000) : 0 };
}
