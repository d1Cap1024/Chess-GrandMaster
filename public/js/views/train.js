// Drill puzzles built from your own mistakes, on a spaced-repetition schedule.
import { api } from '../api.js';
import { h, mount, moveNumber, colorName, pct, SYMBOL, TAG_LABEL, CLOCK_LABEL } from '../dom.js';
import { createBoard, linePlayer, arrow, Chess } from '../board.js';
import { consequence, clue } from '../explain.js';

const PHASES = ['opening', 'middlegame', 'endgame'];
const session = { solved: 0, tried: 0 };

function when(ms) {
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'}`;
  const days = Math.round(ms / 86400000);
  if (days < 1) return `${Math.round(mins / 60)} hours`;
  return `${days} day${days === 1 ? '' : 's'}`;
}

function filterChips(params) {
  const link = (key, value, label) => {
    const p = new URLSearchParams(params);
    const on = p.get(key) === value;
    if (on) p.delete(key); else p.set(key, value);
    return h(`a.chip${on ? '.on' : ''}`, { href: `#/train${p.size ? '?' + p : ''}` }, label);
  };
  const chips = [
    ...PHASES.map((ph) => link('phase', ph, ph[0].toUpperCase() + ph.slice(1))),
    ...Object.entries(TAG_LABEL).map(([k, v]) => link('tag', k, v)),
  ];
  if (params.get('opening')) chips.unshift(link('opening', params.get('opening'), params.get('opening')));
  return h('div.chips.scroll', chips);
}

export async function render(main, { params }) {
  const query = params.toString();
  const { puzzle: p, counts } = await api(`/puzzles/next${query ? '?' + query : ''}`);

  const header = h('div.row', { style: 'justify-content:space-between' },
    h('h1', { style: 'margin:0' }, 'Train'),
    h('div.row.small.muted',
      h('span', `${counts?.due ?? 0} due`), '·', h('span', `${counts?.fresh ?? 0} new`), '·',
      h('span', `${counts?.mastered ?? 0} mastered`), '·', h('span', `${counts?.total ?? 0} total`),
      session.tried ? h('span', ` · this session ${session.solved}/${session.tried}`) : null));

  if (!p) {
    const none = !counts?.total;
    mount(main, h('div.stack', header, filterChips(params), h('div.card.empty.stack',
      h('h2', none ? 'No puzzles yet' : 'All caught up'),
      h('p.muted', none
        ? 'Import and analyse your games; every mistake you made becomes a puzzle here.'
        : query ? 'Nothing due with this filter. Clear it or come back later.' : 'Nothing is due right now. Play some games, import and analyse them, then come back. Reviews reappear on schedule.'),
      h('a.btn.primary', { href: none ? '#/setup' : '#/play' }, none ? 'Set up' : 'Play a training game'))));
    return;
  }

  const started = performance.now();
  let answered = false;
  const feedback = h('div');
  const lines = h('div.stack');
  const board = createBoard({ orientation: p.color, onMove: (uci, san) => answer(uci, san) });
  const opponent = p.color === 'w' ? p.black : p.white;
  const next = () => window.dispatchEvent(new HashChangeEvent('hashchange'));

  mount(main, h('div.stack', header, filterChips(params),
    h('div.prompt.only-sm', `${colorName(p.color)} to move`),
    h('div.board-layout', board.el, h('div.side',
      h('div.card.stack',
        h('div.prompt', `${colorName(p.color)} to move. Find the best move.`),
        h('p.muted.small', `You went wrong here in your ${p.time_class} game against ${opponent} (${p.opening}), at move ${moveNumber(p.ply)}`),
        h('div.chips', h('span.badge', p.phase), p.reps ? h('span.badge', `review #${p.reps + 1}`) : h('span.badge', 'new')),
        h('div.row',
          h('button.btn', { onclick: hint }, 'Hint'),
          h('button.btn', { onclick: () => answer(null) }, 'Show answer'))),
      feedback, lines))));
  board.show(p.fen, { orientation: p.color, movable: true });

  function hint() {
    const sq = p.solutions[0].slice(0, 2);
    board.cg.setAutoShapes([{ orig: sq, brush: 'yellow' }]);
  }

  let tries = 0;
  let busy = false;
  let first = null; // the recorded first attempt; it decides when the puzzle comes back

  async function answer(uci, san) {
    if (answered || busy) return;
    busy = true;
    try {
      const ms = Math.round(performance.now() - started);
      if (!uci) { // Show answer
        answered = true;
        if (!first) {
          first = await api(`/puzzles/${p.id}/attempt`, { uci: p.played_uci, ms });
          session.tried++;
        }
        return showResult({ correct: false, gaveUp: true, schedule: first.schedule });
      }
      board.show(board.chess.fen(), { lastMove: uci });
      mount(feedback, h('p.muted', `Checking ${san}…`));
      const result = await api(`/puzzles/${p.id}/attempt`, { uci, ms, retry: !!first });
      tries++;
      if (!first) {
        first = result;
        session.tried++;
        if (result.correct) session.solved++;
      }
      if (result.correct) {
        answered = true;
        return showResult({ ...result, schedule: first.schedule }, san);
      }
      showWrong(uci, san, result);
    } finally { busy = false; }
  }

  // After seeing the answer, play the position again yourself (not recorded).
  function retryPuzzle() {
    answered = false;
    mount(feedback); mount(lines);
    board.show(p.fen, { movable: true });
    board.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function showWrong(uci, san, r) {
    const c = clue(p.fen, p.solutions[0], p.tags ?? [], tries);
    mount(feedback, h('div.feedback.wrong.stack',
      h('div.prompt.cls.blunder', `✗ ${san} isn't it${tries > 1 ? ` (try ${tries})` : ''}`),
      h('p', r.how === 'repeated-game-move' ? `That's the move you played in the game. ${consequence(r, p.win_after_best)}` : consequence(r, p.win_after_best)),
      h('p', h('strong', 'Clue: '), c.text),
      h('div.row',
        h('button.btn.primary', { onclick: () => { reset(); board.el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }, '↺ Try again'),
        h('button.btn', { onclick: () => answer(null) }, 'Show answer')),
      h('p.small.muted', 'The board resets by itself, so you can also just play another move. Only your first try counts for the schedule.')));
    feedback.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    // let the wrong move register on the board, then put the position back with the clue on it
    const shapes = [arrow(uci, 'red'), ...(c.square ? [{ orig: c.square, brush: 'yellow' }] : [])];
    const reset = () => { if (!answered) board.show(p.fen, { movable: true, shapes }); };
    setTimeout(reset, 900);
  }

  function showResult(r, san) {
    const best = p.best_line;
    const loss = `${pct(p.win_before)} → ${pct(p.win_after_played)} winning chances`;
    const verdict = r.correct
      ? h('div.feedback.right.stack',
          h('div.prompt.ok', tries > 1 ? `✓ ${san} — found it on try ${tries}` : `✓ ${san} — correct!`),
          r.how === 'engine' ? h('p.small.muted', `The engine's top choice was ${best.san[0]}, but ${san} is just as good.`) : null)
      : h('div.feedback.wrong.stack',
          h('div.prompt.cls.blunder', `The answer was ${best.san[0]}`));
    const played = new Chess(p.fen);
    played.move({ from: p.played_uci.slice(0, 2), to: p.played_uci.slice(2, 4), promotion: p.played_uci[4] });

    mount(feedback, h('div.stack', verdict,
      h('div.card.stack',
        h('p', 'In the game you played ', h('strong', p.played_san), ' ',
          h(`span.cls.${p.classification}`, `${SYMBOL[p.classification]} ${p.classification}`), ` (${loss}).`,
          ` ${best.san[0]} kept ${pct(p.win_after_best)}.`),
        p.tags?.length || p.clock_bucket ? h('div.chips',
          (p.tags ?? []).map((t) => h('span.badge', TAG_LABEL[t] ?? t)),
          p.clock_bucket ? h('span.badge', CLOCK_LABEL[p.clock_bucket]) : null) : null,
        h('p.small.muted', `Next review in ${when(r.schedule.dueAt - Date.now())}.`),
        h('div.row',
          !r.correct ? h('button.btn', { onclick: retryPuzzle }, '↺ Play it yourself') : null,
          h('button.btn.primary', { onclick: next, id: 'next-btn' }, 'Next puzzle →'),
          h('a.btn', { href: `#/game/${encodeURIComponent(p.game_id)}?ply=${p.ply}` }, 'Open game'),
          p.game_url ? h('a.btn', { href: p.game_url, target: '_blank', rel: 'noopener' }, 'Chess.com ↗') : null))));

    const bestPlayer = linePlayer(board, p.fen, best.uci, { startPly: p.ply, label: 'Best line' });
    const refPlayer = linePlayer(board, played.fen(), p.refutation.uci, { startPly: p.ply + 1, label: `What happens after ${p.played_san}` });
    mount(lines, h('div.card.stack', bestPlayer.el), h('div.card.stack', refPlayer.el));
    board.show(p.fen, { shapes: [arrow(best.uci[0], 'green'), arrow(p.played_uci, 'red')] });
    document.getElementById('next-btn')?.focus({ preventScroll: true });
    feedback.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  const onKey = (e) => {
    if (e.key === 'n' && answered) next();
  };
  window.addEventListener('keydown', onKey);
  return () => window.removeEventListener('keydown', onKey);
}
