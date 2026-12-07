// The little diagrams in the oware rules sheet (oware/game.js): sowing and capturing. The bottom row is mine (sowing runs right),
// the top row is Penopi's (it runs left); the numbers are the seeds in each pit.
import { diagram, figs } from '../shared/diagram.js';

const pits = (top, bottom) => [
  ...top.map((n, c) => ({ t: 'text', r: 0, c, s: n, size: 58 })),
  ...bottom.map((n, c) => ({ t: 'text', r: 1, c, s: n, size: 58 })),
];
const fig = (items, caption) => diagram({ rows: 2, cols: 6, wide: true, max: 230, items, caption, label: caption });
const arrow = (from, to) => ({ t: 'arrow', from, to, trim: 30 });

export const SOW_FIG = figs(fig(
  [...pits([4, 4, 4, 4, 4, 4], [4, 4, 4, 4, 4, 4]), { t: 'ring', r: 1, c: 1 }, arrow([1, 1], [1, 5])],
  '내 칸(아래 줄) 하나를 집으면 다음 칸부터 하나씩, 오른쪽으로 뿌려',
));
export const CAPTURE_FIG = figs(fig(
  [...pits([4, 4, 4, 4, 1, 1], [4, 4, 4, 4, 3, 4]), { t: 'ring', r: 1, c: 4 }, arrow([1, 4], [1, 5]), arrow([1, 5], [0, 5]), arrow([0, 5], [0, 4]), { t: 'cap', r: 0, c: 5 }, { t: 'cap', r: 0, c: 4 }],
  '마지막 씨앗이 상대 칸에서 2~3개가 되면 가져가고, 바로 앞 칸도 줄줄이 가져가',
));

// exception rules: taking everything is allowed but captures nothing; feeding is compulsory; 12+ seeds skip the starting pit
export const NOALL_FIG = figs(fig(
  [...pits([0, 0, 0, 0, 1, 2], [4, 4, 4, 4, 3, 4]), { t: 'ring', r: 1, c: 4 }, arrow([1, 4], [1, 5]), arrow([1, 5], [0, 5]), arrow([0, 5], [0, 4]), { t: 'x', r: 0, c: 5 }, { t: 'x', r: 0, c: 4 }],
  '상대 씨앗을 몽땅 가져가게 되는 수는 둬도 되는데, 하나도 못 가져가(×)',
));
export const FEED_FIG = figs(fig(
  [...pits([0, 0, 0, 0, 0, 0], [3, 0, 1, 0, 0, 5]), { t: 'ring', r: 1, c: 5 }, arrow([1, 5], [0, 5]), arrow([0, 5], [0, 1]), { t: 'dot', r: 0, c: 5 }],
  '상대 칸이 다 비었으면 씨앗이 상대 칸까지 닿는 수만 둘 수 있어',
));
export const LAP_FIG = figs(fig(
  [...pits([2, 2, 2, 2, 2, 2], [0, 2, 2, 2, 2, 2]), { t: 'x', r: 1, c: 0 }],
  '12개를 집으면 한 바퀴 돌아. 집은 칸(×)은 건너뛰고 나머지 열한 칸에 하나씩',
));
