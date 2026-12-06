// "Is it safe?": a move from one of your games is on the board. Safe, or does it leave a piece to be taken?
// Fast answers matter: this is the two-second check that belongs before every move in your games.
import { api } from '../api.js';
import { h, mount, moveNumber, colorName, headerBottom } from '../dom.js';
import { createBoard, arrow } from '../board.js';

const SLOW_MS = 8000; // past this, a right answer is still right, but too slow for a real game

/** Every visit is a new set of 20: open at the top. */
export const freshEachVisit = true;

export async function render(main) {
  const { items } = await api('/safe/set?n=20');
  if (items.length < 4) {
    mount(main, h('div.stack', h('h1', 'Is it safe?'), h('div.card.empty.stack',
      h('p', 'Not enough positions yet.'),
      h('p.muted', 'This drill uses moves from your own analysed games. Import and analyse a few more games in Setup.'),
      h('a.btn.primary', { href: '#/setup' }, 'Go to setup'))));
    return;
  }
  let i = 0;
  let right = 0;
  let fast = 0;
  let shownAt = 0;
  const times = [];
  const board = createBoard({});
  const panel = h('div.card.stack.safe-panel'); // no card frame on phones: the answers fit above the tab bar
  const counter = h('span.small.muted');
  const prompt = h('p.prompt', { style: 'margin:0' });
  // On a phone the move, the board and both answers fit on one screen (the clock starts at once); the
  // title and the instructions sit out of the way.
  mount(main, h('div.stack',
    h('h1.hide-sm', { style: 'margin:0' }, 'Is it safe?'),
    h('div.row', { style: 'justify-content:space-between;align-items:center;flex-wrap:nowrap' }, prompt, counter),
    h('div.board-layout', board.el, h('div.side', panel)),
    h('p.muted.small', { style: 'margin:0' }, 'Each arrow is a move from one of your games. Does it leave a knight, bishop, rook or queen where it can be taken? Answer as fast as you can: in a game this check should take two seconds.')));

  function show() {
    const it = items[i];
    counter.textContent = `${i + 1} of ${items.length}`;
    board.show(it.fen, { orientation: it.color, shapes: [arrow(it.uci, 'blue')] });
    prompt.textContent = `${colorName(it.color)} plays ${moveNumber(it.ply)} ${it.san}: safe?`;
    mount(panel,
      h('div.row',
        h('button.btn.primary.big', { type: 'button', onclick: () => answer(true) }, '✓ Safe'),
        h('button.btn.big', { type: 'button', onclick: () => answer(false) }, '✗ Loses a piece')));
    // scrolled down to read the last explanation? bring the move and the board back before the clock starts
    if (prompt.getBoundingClientRect().top < headerBottom()) scrollTo({ top: 0, behavior: 'instant' });
    shownAt = performance.now();
  }

  function answer(saidSafe) {
    const it = items[i];
    const ms = performance.now() - shownAt;
    const correct = saidSafe === it.safe;
    times.push(ms);
    if (correct) right++;
    if (correct && ms < SLOW_MS) fast++;
    api('/safe/answer', { correct, ms, ref: `${it.gameId}:${it.ply}` }).catch(() => {});
    const shapes = [arrow(it.uci, 'blue')];
    if (it.taker) shapes.push(arrow(it.taker.uci, 'red'));
    board.show(it.fen, { orientation: it.color, shapes });
    const secs = (ms / 1000).toFixed(1);
    mount(panel,
      // one line and then Next, where the answers were; the details below
      h(`p.prompt${correct ? '.ok' : '.cls.blunder'}`, { style: 'margin:0;white-space:normal' }, `${correct ? '✓ Right' : '✗ Not quite'} · ${secs}s${correct ? '' : it.safe ? ': it was safe' : `: it loses the ${it.taker?.piece ?? 'piece'}`}`),
      h('button.btn.primary', { type: 'button', onclick: next, id: 'next-btn', style: 'align-self:flex-start' }, i + 1 < items.length ? 'Next' : 'Finish'),
      correct && ms >= SLOW_MS ? h('p.small.cls.inaccuracy', { style: 'margin:0;white-space:normal' }, 'Too slow for a game: aim for under 8 seconds.') : null,
      it.safe
        ? h('p', { style: 'margin:0' }, `${it.san} was safe: nothing can be won after it.`)
        : h('p', { style: 'margin:0' }, `${it.san} leaves the ${it.taker?.piece ?? 'piece'} on ${it.taker?.square ?? '?'} to be taken: ${it.taker?.san ?? ''} (red arrow).`),
      h('p.small.muted', { style: 'margin:0' }, 'From one of your games. ', h('a', { href: `#/game/${encodeURIComponent(it.gameId)}?ply=${it.ply}` }, 'See it in the game')));
  }

  function next() {
    i++;
    if (i < items.length) return show();
    const avg = times.reduce((a, b) => a + b, 0) / times.length / 1000;
    board.show(items.at(-1).fen, { orientation: items.at(-1).color });
    prompt.textContent = 'Done';
    mount(panel,
      h('p.prompt.ok', { style: 'margin:0' }, `${right} of ${items.length} right`),
      h('p', { style: 'margin:0' }, `${fast} right in under 8 seconds · ${avg.toFixed(1)}s per answer on average.`),
      h('p.small', { style: 'margin:0' }, right === items.length && avg < 5
        ? 'Excellent. Now do the same check in every game: before you let go of a piece, look at what can take it.'
        : 'Each wrong answer is a piece you could lose in a game. Do another set tomorrow; the speed comes with repetition.'),
      h('div.row',
        h('button.btn.primary', { type: 'button', onclick: () => { scrollTo(0, 0); window.dispatchEvent(new HashChangeEvent('hashchange')); } }, 'Another 20'),
        h('a.btn', { href: '#/' }, 'Back to Today')));
  }
  show();
}
