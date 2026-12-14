// Your opening prep: down the moves you usually play, what players at your level really answer, what to do
// against each reply, and the traps most players at your level fall into.
import { api } from '../api.js';
import { h, mount, pct, headerBottom } from '../dom.js';
import { createBoard, arrow, Chess } from '../board.js';

const lineText = (sans) => sans.map((s, i) => (i % 2 === 0 ? `${i / 2 + 1}.${s}` : s)).join(' ');
const uciOf = (fen, san) => { try { const m = new Chess(fen).move(san); return m.from + m.to; } catch { return null; } };

export async function render(main, ctx) {
  const color = ctx.params.get('color') === 'b' ? 'b' : 'w';
  const board = createBoard({ orientation: color });
  const list = h('div.stack');
  const info = h('div.card.stack', h('p.muted', 'Preparing: checking the common replies with Stockfish (a few seconds the first time)…'));
  mount(main, h('div.stack',
    h('div.row', h('a.btn', { href: '#/learn?tab=principles' }, '◀ Learn'), h('h1', { style: 'margin:0' }, 'Your opening prep')),
    h('div.chips',
      h(`a.chip${color === 'w' ? '.on' : ''}`, { href: '#/learn/prep?color=w' }, 'As White'),
      h(`a.chip${color === 'b' ? '.on' : ''}`, { href: '#/learn/prep?color=b' }, 'As Black')),
    h('div.board-layout', board.el, h('div.side', info, list))));
  board.show(new Chess().fen(), { orientation: color });

  // The first visit runs Stockfish on each reply; on a slow computer that can take a minute. Say so, and
  // give up with a way to try again rather than leaving "a few seconds" up forever.
  const slow = setTimeout(() => mount(info, h('p.muted', 'Still checking the replies with Stockfish. This computer is taking a while; it\'s much quicker next time.')), 15_000);
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 120_000); });
  let r;
  try {
    r = await Promise.race([api(`/prep?color=${color}`), timeout]);
  } catch (e) {
    mount(info,
      h('p.error', e.message === 'timeout' ? 'This is taking too long: Stockfish may be busy analysing your games. Try again in a minute.' : e.message),
      h('button.btn', { type: 'button', style: 'align-self:flex-start', onclick: () => window.dispatchEvent(new HashChangeEvent('hashchange')) }, 'Try again'));
    return;
  } finally { clearTimeout(slow); clearTimeout(timer); }
  if (!main.isConnected) return; // you moved on meanwhile
  api('/activity', { kind: 'prep' }).catch(() => {}); // studying your prep counts as training
  if (!r.hasData) {
    mount(info, h('p', 'The opening statistics by rating aren\'t installed yet.'), h('p.small.muted', 'They are built by npm run baselines (from the Lichess open database).'));
    return;
  }
  mount(info,
    h('p', { style: 'margin:0' }, `Following the moves you usually play as ${color === 'w' ? 'White' : 'Black'}. At each step: what Lichess players rated ${r.bands[r.band]} (your habits' level) answer, and what to do about it.`),
    h('p.small.muted', { style: 'margin:0' }, 'Tap a reply to see it on the board: green is the best answer, red is the trap.'),
    h('a.btn', { href: '#/play', style: 'align-self:flex-start' }, 'Practise against these in Play'));
  if (!r.nodes.length) { mount(list, h('p.muted', 'Not enough data for this colour yet.')); return; }

  const show = (fen, shapes = [], btn = null) => {
    board.show(fen, { orientation: color, shapes });
    for (const b of list.querySelectorAll('button.lesson.current')) b.classList.remove('current');
    btn?.classList.add('current');
    // on a phone the replies are below the board: bring it back so the tap visibly does something
    if (btn && board.el.getBoundingClientRect().top < headerBottom()) board.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  mount(list, r.nodes.map((node) => h('div.card.stack',
    h('h3', { style: 'margin:0' }, node.line.length ? `After ${lineText(node.line)}` : 'The first move'),
    h('div.lesson-list', node.replies.map((rep) => {
      const shapes = [rep.best && arrow(uciOf(rep.fen, rep.best) ?? '', 'green'), rep.trap && arrow(uciOf(rep.fen, rep.trap.san) ?? '', 'red')].filter((s) => s && s.orig);
      const yoursOk = rep.yourAnswer && rep.yourAnswer === rep.best;
      return h('button.lesson', { type: 'button', style: 'text-align:left;width:100%', onclick: (e) => show(rep.fen, shapes, e.currentTarget) },
        h('div', { style: 'flex:1' },
          h('div', h('strong', rep.san), rep.share != null ? h('span.small.muted', ` · ${pct(rep.share * 100)} of players at your level`) : h('span.small.muted', ' · played against you'),
            rep.punish ? h('span.badge', { style: 'margin-left:6px' }, 'their mistake') : null),
          h('div.small', rep.best ? `Best answer: ${rep.best}` : '',
            rep.yourAnswer ? h('span', { class: yoursOk ? 'ok' : 'muted' }, ` · you usually play ${rep.yourAnswer}${yoursOk ? ' ✓' : ''}`) : null),
          rep.punish && rep.best ? h('div.small.ok', `Punish it: ${rep.best} leaves you clearly better (${rep.win}% for you).`) : null,
          rep.trap ? h('div.small.cls.blunder', `Trap: ${pct(rep.trap.share * 100)} of players at your level answer ${rep.trap.san} here, which loses ${rep.trap.drop} points of winning chances${rep.trap.refute ? ` to ${rep.trap.refute}` : ''}.`) : null,
          rep.faced ? h('div.small.muted', `You've faced it ${rep.faced}× and scored ${pct(rep.yourScore * 100)}.`) : null));
    })))));
}
