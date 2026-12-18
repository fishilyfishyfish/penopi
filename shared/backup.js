// Records out of this browser and back in (the lobby's 전적 내보내기 / 전적 가져오기): one file with every game's record.
// Bringing a file back overwrites, game by game, only the games that are in it (practice games keep no record, so
// none are in it); a game's live and left marks and this browser's options stay as they are. A game page open in
// another tab doesn't write its old numbers over an imported record: record.add reads what is stored first.
import { store } from './record.js';

const FORMAT = 'penopi-records';
const COUNTS = ['games', 'penopi', 'human', 'draws', 'streak', 'hstreak'];
const key = (id) => `penopi.${id}.record`;

export function exportRecords(games) {
  const records = {};
  for (const g of games) {
    if (g.practice) continue;
    const r = store.get(key(g.id), null);
    if (r) records[g.id] = r;
  }
  return { format: FORMAT, version: 1, saved: new Date().toISOString(), records };
}

// text: a file's content. Returns {error} or {changes: [{game, rec, now}], skipped}: rec what the file has for the
// game, now what this browser has (null if none); skipped counts games in the file that aren't a game here or whose
// numbers make no sense.
export function readRecords(text, games) {
  let data = null;
  try { data = JSON.parse(text); } catch { /* not JSON */ }
  if (!data || data.format !== FORMAT || !data.records || typeof data.records !== 'object') return { error: 'notRecords' };
  const byId = new Map(games.filter((g) => !g.practice).map((g) => [g.id, g]));
  const changes = [];
  let skipped = 0;
  for (const [id, r] of Object.entries(data.records)) {
    const game = byId.get(id);
    const ok = game && r && typeof r === 'object' && COUNTS.every((k) => r[k] === undefined || (Number.isInteger(r[k]) && r[k] >= 0))
      && Number.isInteger(r.games);
    if (!ok) { skipped++; continue; }
    const rec = {};
    for (const k of COUNTS) rec[k] = r[k] || 0;
    if (Number.isFinite(r.last)) rec.last = r.last;
    changes.push({ game, rec, now: store.get(key(id), null) });
  }
  return { changes, skipped };
}

export function writeRecords(changes) {
  for (const { game, rec } of changes) store.set(key(game.id), rec);
}
