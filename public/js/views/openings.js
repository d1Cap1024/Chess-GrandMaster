// Your opening tree: what you play, how it scores, and where you go wrong.
import { api } from '../api.js';
import { h, mount, pct, plural } from '../dom.js';
import { createBoard, arrow, Chess } from '../board.js';

export async function render(main, { params }) {
  const color = params.get('color') === 'b' ? 'b' : 'w';
  const line = (params.get('line') ?? '').split(' ').filter(Boolean);
  const node = await api(`/openings?color=${color}&line=${encodeURIComponent(line.join(' '))}`);

  const chess = new Chess();
  const ucis = [];
  for (const san of line) { const m = chess.move(san); ucis.push(m.from + m.to); }
  const fen = chess.fen();
  const href = (l, c = color) => `#/openings?color=${c}${l.length ? `&line=${encodeURIComponent(l.join(' '))}` : ''}`;

  const board = createBoard({
    orientation: color,
    onMove: (_uci, san) => { location.hash = href([...line, san]); },
  });

  const shapes = node.children.slice(0, 4).map((c) => {
    const m = new Chess(fen).move(c.san);
    return arrow(m.from + m.to, c.worstClassification === 'blunder' || c.worstClassification === 'mistake' ? 'red' : 'green');
  });

  const crumbs = h('div.line',
    h('a.chip', { href: href([]) }, 'Start'),
    line.map((san, i) => [i % 2 === 0 ? h('span.num', `${i / 2 + 1}.`) : null, h('a.chip', { href: href(line.slice(0, i + 1)) }, san)]));

  const table = node.children.length ? h('div.table-scroll', h('table',
    h('thead', h('tr', h('th', 'Move'), h('th', 'Games'), h('th.hide-sm', 'W-D-L'), h('th', 'Score'), node.userToMove ? h('th', 'Your errors here') : null)),
    h('tbody', node.children.map((c) => h('tr.link', { onclick: () => { location.hash = href([...line, c.san]); } },
      h('td', h('strong', c.san)),
      h('td', c.games),
      h('td.hide-sm', `${c.wins}-${c.draws}-${c.losses}`),
      h('td', pct(c.score * 100)),
      node.userToMove ? h('td', c.errors
        ? [c.blunders ? h('span.cls.blunder', plural(c.blunders, 'blunder')) : null,
           c.blunders && c.mistakes ? ', ' : null,
           c.mistakes ? h('span.cls.mistake', plural(c.mistakes, 'mistake')) : null,
           c.betterMoves.length ? h('span.small.muted', ` — engine prefers ${c.betterMoves.join(', ')}`) : null]
        : h('span.muted', '—')) : null))))) : h('p.muted', line.length ? 'Your games leave this line here (or you have none in it yet).' : 'No games as this colour yet.');

  mount(main, h('div.stack',
    h('div.row', { style: 'justify-content:space-between' },
      h('h1', { style: 'margin:0' }, 'Openings'),
      h('div.chips',
        h(`a.chip${color === 'w' ? '.on' : ''}`, { href: href([], 'w') }, 'As White'),
        h(`a.chip${color === 'b' ? '.on' : ''}`, { href: href([], 'b') }, 'As Black'))),
    crumbs,
    h('div.board-layout', board.el, h('div.side',
      h('div.card.stack',
        h('p', `${node.reached} of your games reached this position. `,
          h('span.muted', node.userToMove ? 'You are to move.' : 'Your opponent is to move.')),
        table,
        h('p.small.muted', 'Arrows: your most common moves here (red where you went wrong). Move a piece to explore.')),
      line.length ? h('a.btn', { href: href(line.slice(0, -1)) }, '◀ Back') : null))));
  board.show(fen, { lastMove: ucis.at(-1), movable: true, shapes, orientation: color });
}
