// "Is it safe?": a move from one of your games is on the board. Safe, or does it leave a piece to be taken?
// Fast answers matter: this is the two-second check that belongs before every move in your games.
import { api } from '../api.js';
import { h, mount, moveNumber, colorName, headerBottom } from '../dom.js';
import { createBoard, arrow } from '../board.js';
import { cue } from '../feedback.js';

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
  const actions = h('div.action-bar.train-actions'); // Next, within thumb reach above the tab bar
  // On a phone the move, the board and both answers fit on one screen (the clock starts at once); the
  // title and the instructions sit out of the way, under the board.
  mount(main, h('div.stack.train',
    h('h1.hide-sm', { style: 'margin:0' }, 'Is it safe?'),
    h('div.row', { style: 'justify-content:space-between;align-items:center;flex-wrap:nowrap' }, prompt, counter),
    h('div.board-layout', board.el, h('div.side', panel,
      h('details.train-context',
        h('summary', h('span', 'Safe = no knight, bishop, rook or queen can be won after the move.'), h('span.more', 'how')),
        h('p.small.muted', { style: 'margin:6px 0 0' }, 'Each arrow is a move from one of your games. After it, can a knight, bishop, rook or queen be won? Check every piece of that colour, not just the one that moved. A piece is lost when nothing defends it, or when something cheaper can take it (a pawn takes a defended knight: knight for pawn). Answer fast: in a game this check should take two seconds.')),
      actions))));

  function show() {
    const it = items[i];
    counter.textContent = `${i + 1} of ${items.length}`;
    board.show(it.fen, { orientation: it.side ?? it.color, shapes: [arrow(it.uci, 'blue')] });
    prompt.textContent = `${colorName(it.color)} plays ${moveNumber(it.ply)} ${it.san}: safe?`;
    mount(panel,
      h('div.row',
        h('button.btn.primary.big', { type: 'button', onclick: () => answer(true) }, '✓ Safe'),
        h('button.btn.big', { type: 'button', onclick: () => answer(false) }, '✗ Loses a piece')));
    mount(actions);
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
    cue(correct ? 'right' : 'wrong');
    api('/safe/answer', { correct, ms, ref: `${it.gameId}:${it.ply}` }).catch(() => {});
    const shapes = [arrow(it.uci, 'blue')];
    if (it.taker) shapes.push(arrow(it.taker.uci, 'red'));
    board.show(it.fen, { orientation: it.side ?? it.color, shapes });
    const secs = (ms / 1000).toFixed(1);
    mount(panel,
      // one line and then Next, where the answers were; the details below
      h(`p.prompt${correct ? '.ok' : '.cls.blunder'}`, { style: 'margin:0;white-space:normal' }, `${correct ? '✓ Right' : '✗ Not quite'} · ${secs}s${correct ? '' : it.safe ? ': it was safe' : `: it loses the ${it.taker?.piece ?? 'piece'}`}`),
      correct && ms >= SLOW_MS ? h('p.small.cls.inaccuracy', { style: 'margin:0;white-space:normal' }, 'Too slow for a game: aim for under 8 seconds.') : null,
      explain(it).filter(Boolean).map((t) => h('p', { style: 'margin:0' }, t)),
      h('p.small.muted', { style: 'margin:0' }, 'From one of your games. ', h('a', { href: `#/game/${encodeURIComponent(it.gameId)}?ply=${it.ply}` }, 'See it in the game')));
    mount(actions, h('button.btn.primary', { type: 'button', onclick: next, id: 'next-btn' }, i + 1 < items.length ? 'Next →' : 'Finish'));
    document.getElementById('next-btn')?.focus({ preventScroll: true });
  }

  // why: which piece, and what makes it lost (the usual surprises: it isn't the piece that moved, or it's defended)
  function explain(it) {
    const t = it.taker;
    if (it.safe || !t) {
      return [`${it.san} was safe: no piece (knight or bigger) can be won after it.`,
        !it.risky ? null
          : it.risky.took ? `The ${it.risky.piece} can be taken back, but it just took a ${it.risky.took}: nothing is lost.`
          : `The ${it.risky.piece} can be taken, but it's defended and nothing cheaper can take it: they'd only trade, or lose more.`];
    }
    return [`${it.san} leaves the ${t.piece} on ${t.square} to be won: ${t.san} (red arrow).`,
      !t.defended ? 'Nothing defends it.'
        : t.cheaper ? `It's defended, but a ${t.by} takes it: a ${t.piece} for a ${t.by}.`
        : 'It looks defended, but the defence doesn\'t hold: more attackers than defenders, or the defender can\'t take back.',
      t.moved ? null : `It isn't the piece that moved: after every move, check all of them.`];
  }

  function next() {
    i++;
    if (i < items.length) return show();
    const avg = times.reduce((a, b) => a + b, 0) / times.length / 1000;
    board.show(items.at(-1).fen, { orientation: items.at(-1).side ?? items.at(-1).color });
    prompt.textContent = 'Done';
    cue('end');
    mount(panel,
      h('p.prompt.ok', { style: 'margin:0' }, `${right} of ${items.length} right`),
      h('p', { style: 'margin:0' }, `${fast} right in under 8 seconds · ${avg.toFixed(1)}s per answer on average.`),
      h('p.small', { style: 'margin:0' }, right < items.length
        ? 'Each wrong answer is a piece you could lose in a game. Do another set tomorrow; the speed comes with repetition.'
        : avg < 5
        ? 'Excellent. Now do the same check in every game: before you let go of a piece, look at what can take it.'
        : `All ${items.length} right: you can see it. Now get faster: in a game this check has to take two seconds, not ${avg.toFixed(1)} seconds.`));
    mount(actions,
      h('button.btn.primary', { type: 'button', onclick: () => { scrollTo(0, 0); window.dispatchEvent(new HashChangeEvent('hashchange')); } }, 'Another 20'),
      h('a.btn', { href: '#/' }, 'Back to Today'));
  }
  show();
}
