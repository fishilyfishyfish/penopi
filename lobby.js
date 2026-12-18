// The lobby: one card per game in games.js, each with my record against Penopi; Penopi hosts.
import { GAMES } from './games.js';
import { NAME, perchHtml, animate } from './shared/character.js';
import { COMMON, LOBBY } from './shared/lines.js';
import { createTalk } from './shared/talk.js';
import { loadRecord, visit, store, keepRecords } from './shared/record.js';
import { offline } from './shared/offline.js';
import { toggleMine } from './shared/font.js';
import { exportRecords, readRecords, writeRecords } from './shared/backup.js';

const shelf = document.getElementById('shelf');
shelf.insertAdjacentHTML('beforebegin', perchHtml(NAME));
const perch = document.querySelector('.perch');
const lines = { ...COMMON, ...LOBBY };
let pc = null;
const talk = createTalk(lines, perch.querySelector('.bubble'), () => pc && pc.place(pc.x, pc.walking()));
pc = animate(perch, (k, v) => talk.say(k, v));

let w = 0, l = 0, games = 0;
function count() {
  w = l = games = 0;
  for (const game of GAMES) { const { rec } = loadRecord(game.id); if (!game.practice) { w += rec.penopi; l += rec.human; games += rec.games; } }
}
// the games I opened most recently first (shared/shell.js keeps penopi.<id>.opened), the rest in games.js order
const opened = (g) => store.get(`penopi.${g.id}.opened`, 0) || 0;
const ORDER = GAMES.map((g, i) => [g, i]).sort((a, b) => (opened(b[0]) - opened(a[0])) || (a[1] - b[1])).map(([g]) => g);
count();

const FILTERS = [['all', '전부'], ['move', '말 옮기기'], ['line', '잇기'], ['take', '차지하기'], ['practice', '연습 중']];
const matches = (g, f) => f === 'all' || (f === 'practice' ? !!g.practice : g.kind === f);
let filter = store.get('penopi.lobby.filter', 'all');
if (!FILTERS.some(([k]) => k === filter)) filter = 'all';
const kinds = document.getElementById('kinds');
kinds.innerHTML = FILTERS.map(([k, name]) => `<button type="button" class="kind" data-f="${k}" aria-pressed="false">${name} <span class="n">${GAMES.filter((g) => matches(g, k)).length}</span></button>`).join('');
let shown = ORDER;

// pointing at a card: Penopi walks over and pitches it (once per card per visit)
const pitched = new Set();
function render() {
  kinds.querySelectorAll('.kind').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.f === filter)));
  shown = ORDER.filter((g) => matches(g, filter));
  shelf.innerHTML = shown.map((game) => {
    const { rec } = loadRecord(game.id);
    const r = game.practice ? `${NAME} 연습 중 · 전적 안 적음` : rec.games ? `${NAME} ${rec.penopi}승 · 너 ${rec.human}승` : '아직 안 둬 봤어';
    return `<a class="card" href="${game.id}/" data-id="${game.id}">
    <img src="${game.id}/thumb.svg" alt="" width="88" height="88">
    <h2>${game.name}</h2><p class="blurb">${game.blurb}</p><p class="rec">${r}</p></a>`;
  }).join('');
  shelf.querySelectorAll('.card').forEach((card, i) => {
    const point = () => {
      pc.walkTo(i % 2 ? 0.75 : 0.25, 1200); // two cards a row
      const game = shown[i];
      if (!pitched.has(game.id) && game.pitch) { pitched.add(game.id); perch.querySelector('.bubble').textContent = game.pitch; pc.place(pc.x, true); }
    };
    card.addEventListener('pointerenter', point);
    card.addEventListener('focus', point);
  });
}
kinds.addEventListener('click', (e) => {
  const c = e.target.closest('.kind');
  if (!c || c.dataset.f === filter) return;
  filter = c.dataset.f; store.set('penopi.lobby.filter', filter); render();
});
render();
const tally = document.getElementById('tally');
const showTally = () => { tally.textContent = games ? `지금까지 ${games}판: ${NAME} ${w}승 · 너 ${l}승` : ''; };
showTally();

// ---------- the records out of this browser and back (shared/backup.js) ----------
const recText = (r) => (r && r.games ? `${r.games}판 (${NAME} ${r.penopi}승 · 너 ${r.human}승)` : '기록 없음');
document.getElementById('btn-export').addEventListener('click', () => {
  const data = exportRecords(GAMES);
  if (!Object.keys(data.records).length) { talk.say('backupNothing'); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' }));
  a.download = `penopi-records-${data.saved.slice(0, 10)}.json`;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  talk.say('backupSaved');
});
const fileIn = document.getElementById('file-import'), sheet = document.getElementById('import');
let pending = null;
document.getElementById('btn-import').addEventListener('click', () => { fileIn.value = ''; fileIn.click(); });
fileIn.addEventListener('change', async () => {
  const f = fileIn.files[0];
  if (!f) return;
  const r = readRecords(f.size < 1e6 ? await f.text() : '', GAMES);
  if (r.error || !r.changes.length) { talk.say('backupBad'); return; }
  pending = r.changes;
  document.getElementById('import-list').innerHTML = r.changes.map(({ game, rec, now }) =>
    `<li><b>${game.name}</b> <span class="aside">지금 ${recText(now)} → ${recText(rec)}</span></li>`).join('');
  document.getElementById('import-note').textContent = `파일에 있는 게임 ${r.changes.length}개만 바뀌어. 나머지 게임은 그대로야.${r.skipped ? ` 알아볼 수 없는 항목 ${r.skipped}개는 건너뛰어.` : ''}`;
  sheet.showModal();
});
sheet.addEventListener('close', () => {
  if (sheet.returnValue === 'yes' && pending) {
    writeRecords(pending);
    keepRecords();
    count(); render(); showTally();
    talk.say('backupLoaded', { n: pending.length });
  }
  pending = null; sheet.returnValue = '';
});

// easter egg: tap the title 7 times in a row (each tap within 1.2 s of the last) to swap in the owner's own font
let taps = 0, lastTap = 0;
document.querySelector('.title').addEventListener('click', () => {
  const now = Date.now();
  taps = now - lastTap < 1200 ? taps + 1 : 1; lastTap = now;
  if (taps >= 7) { taps = 0; talk.say(toggleMine() ? 'fontOn' : 'fontOff'); }
});

const v = visit();
if (v.first) talk.say('lobbyFirst');
else if (v.days >= 1) talk.say('lobbyBack', { days: v.days });
else if (w + l > 0 && Math.random() < 0.5) talk.say(l > w ? 'lobbyRecordLosing' : 'lobbyRecord', { w, l });
else talk.say('lobbyHello');
offline();
