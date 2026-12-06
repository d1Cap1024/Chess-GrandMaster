// Drill puzzles built from your own mistakes (and, when none are due, Lichess puzzles that train the
// same weaknesses) on a spaced-repetition schedule. Timed mode adds a per-puzzle clock.
import { api } from '../api.js';
import { h, mount, moveNumber, colorName, pct, SYMBOL, TAG_LABEL, CLOCK_LABEL } from '../dom.js';
import { createBoard, linePlayer, arrow, Chess } from '../board.js';
import { consequence, clue } from '../explain.js';

const PHASES = ['opening', 'middlegame', 'endgame'];
const TIMES = [15, 30, 60];
const session = { solved: 0, tried: 0 };

function when(ms) {
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'}`;
  const days = Math.round(ms / 86400000);
  if (days < 1) return `${Math.round(mins / 60)} hours`;
  return `${days} day${days === 1 ? '' : 's'}`;
}

/** Ply number of the side to move in `fen` (for numbering moves in line players). */
function plyOf(fen) {
  const [, turn, , , , full] = fen.split(' ');
  return (Number(full) - 1) * 2 + (turn === 'b' ? 1 : 0);
}

function filterChips(params) {
  const link = (key, value, label) => {
    const p = new URLSearchParams(params);
    const on = p.get(key) === value;
    if (on) p.delete(key); else p.set(key, value);
    return h(`a.chip${on ? '.on' : ''}`, { href: `#/train${p.size ? '?' + p : ''}` }, label);
  };
  const chips = [
    ...TIMES.map((t) => link('timed', String(t), `⏱ ${t}s`)),
    ...PHASES.map((ph) => link('phase', ph, ph[0].toUpperCase() + ph.slice(1))),
    ...Object.entries(TAG_LABEL).map(([k, v]) => link('tag', k, v)),
  ];
  if (params.get('opening')) chips.unshift(link('opening', params.get('opening'), params.get('opening')));
  return h('div.chips.scroll', chips);
}

export async function render(main, { params }) {
  const filters = new URLSearchParams(params);
  filters.delete('timed');
  const query = filters.toString();
  const limit = TIMES.includes(Number(params.get('timed'))) ? Number(params.get('timed')) : 0;
  const { puzzle: p, counts, publicInstalled } = await api(`/puzzles/next${query ? '?' + query : ''}`);
  const isPublic = p?.kind === 'public';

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
        : query ? 'Nothing due with this filter. Clear it or come back later.' : 'Nothing is due right now. Play some games and come back: new games are analysed automatically, and reviews reappear on schedule.'),
      !publicInstalled && !query ? h('p.muted', 'Want more? Install the Lichess puzzle set in Setup and you\'ll get puzzles matched to your weak spots whenever your own run out.') : null,
      h('div.row',
        h('a.btn.primary', { href: none ? '#/setup' : '#/play' }, none ? 'Set up' : 'Play a training game'),
        !publicInstalled && !query ? h('a.btn', { href: '#/setup' }, 'Get Lichess puzzles') : null))));
    return;
  }

  const started = performance.now();
  let answered = false;
  const feedback = h('div');
  const lines = h('div.stack');
  const board = createBoard({ orientation: p.color, onMove: (uci, san) => answer(uci, san) });
  const next = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
  const attemptUrl = isPublic ? `/public/${p.id}/attempt` : `/puzzles/${p.id}/attempt`;

  // ---- timed mode ----
  const timerBar = h('div', { style: 'width:100%' });
  const timerText = h('span.small.muted');
  let timer = null;
  if (limit) {
    timer = setInterval(() => {
      const left = limit - (performance.now() - started) / 1000;
      timerBar.style.width = `${Math.max(0, (100 * left) / limit)}%`;
      timerBar.style.background = left < limit / 4 ? 'var(--bad, #dc2626)' : 'var(--accent)';
      timerText.textContent = `${Math.max(0, Math.ceil(left))}s`;
      if (left <= 0) { clearInterval(timer); if (!answered) answer(null, null, true); }
    }, 100);
  }
  const stopTimer = () => clearInterval(timer);

  const context = isPublic
    ? h('p.muted.small', `Lichess puzzle · rating ${p.rating}. Picked because it trains what your own games need. Lichess puzzles accept only their move (or any mate in one).`)
    : h('p.muted.small', `You went wrong here in your ${p.time_class} game against ${p.color === 'w' ? p.black : p.white} (${p.opening}), at move ${moveNumber(p.ply)}`);

  mount(main, h('div.stack', header, filterChips(params),
    h('div.prompt.only-sm', `${colorName(p.color)} to move`),
    limit ? h('div.row', { style: 'gap:10px' }, h('div.bar-eval', { style: 'flex:1' }, timerBar), timerText) : null,
    h('div.board-layout', board.el, h('div.side',
      h('div.card.stack',
        h('div.prompt', `${colorName(p.color)} to move. Find the best move.`),
        context,
        h('div.chips',
          isPublic ? (p.themes ?? []).slice(0, 4).map((t) => h('span.badge', t.replace(/([A-Z])/g, ' $1').toLowerCase())) : h('span.badge', p.phase),
          p.reps ? h('span.badge', `review #${p.reps + 1}`) : h('span.badge', 'new'),
          limit ? h('span.badge', `⏱ ${limit}s`) : null),
        h('div.row',
          limit ? null : h('button.btn', { onclick: hint }, 'Hint'),
          h('button.btn', { onclick: () => answer(null) }, 'Show answer'))),
      feedback, lines))));
  board.show(p.fen, { orientation: p.color, movable: true, lastMove: p.last_move });

  function hint() {
    board.cg.setAutoShapes([{ orig: p.solutions[0].slice(0, 2), brush: 'yellow' }]);
  }

  let tries = 0;
  let busy = false;
  let first = null; // the recorded first attempt; it decides when the puzzle comes back

  async function answer(uci, san, timedOut = false) {
    if (answered || (busy && !timedOut)) return;
    busy = true;
    try {
      const ms = Math.round(performance.now() - started);
      if (!uci) { // Show answer, or the clock ran out
        answered = true;
        stopTimer();
        if (!first) {
          first = await api(attemptUrl, isPublic ? { giveUp: true, ms } : { uci: p.played_uci, ms });
          session.tried++;
        }
        return showResult({ correct: false, gaveUp: true, timedOut, schedule: first.schedule });
      }
      board.show(board.chess.fen(), { lastMove: uci });
      mount(feedback, h('p.muted', `Checking ${san}…`));
      const result = await api(attemptUrl, { uci, ms, retry: !!first });
      if (answered) return; // the clock ran out while we were checking
      tries++;
      if (!first) {
        first = result;
        session.tried++;
        if (result.correct) session.solved++;
      }
      if (result.correct) {
        answered = true;
        stopTimer();
        return showResult({ ...result, schedule: first.schedule, seconds: ms / 1000 }, san);
      }
      showWrong(uci, san, result);
    } finally { busy = false; }
  }

  // After seeing the answer, play the position again yourself (not recorded, no clock).
  function retryPuzzle() {
    answered = false;
    mount(feedback); mount(lines);
    board.show(p.fen, { movable: true, lastMove: p.last_move });
    board.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function showWrong(uci, san, r) {
    const c = clue(p.fen, p.solutions[0], p.tags ?? [], tries);
    mount(feedback, h('div.feedback.wrong.stack',
      h('div.prompt.cls.blunder', `✗ ${san} isn't it${tries > 1 ? ` (try ${tries})` : ''}`),
      h('p', r.how === 'repeated-game-move' ? `That's the move you played in the game. ${consequence(r, p.win_after_best)}` : consequence(r, p.win_after_best)),
      limit ? null : h('p', h('strong', 'Clue: '), c.text),
      h('div.row',
        h('button.btn.primary', { onclick: () => { reset(); board.el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }, '↺ Try again'),
        h('button.btn', { onclick: () => answer(null) }, 'Show answer')),
      h('p.small.muted', 'The board resets by itself, so you can also just play another move. Only your first try counts for the schedule.')));
    feedback.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    // let the wrong move register on the board, then put the position back with the clue on it
    const shapes = [arrow(uci, 'red'), ...(c.square && !limit ? [{ orig: c.square, brush: 'yellow' }] : [])];
    const reset = () => { if (!answered) board.show(p.fen, { movable: true, shapes, lastMove: p.last_move }); };
    setTimeout(reset, 900);
  }

  function showResult(r, san) {
    const best = p.best_line;
    const fast = r.correct && r.seconds != null ? ` in ${r.seconds.toFixed(1)}s` : '';
    const verdict = r.correct
      ? h('div.feedback.right.stack',
          h('div.prompt.ok', tries > 1 ? `✓ ${san} — found it on try ${tries}${fast}` : `✓ ${san} — correct${fast}!`),
          r.how === 'engine' ? h('p.small.muted', `The engine's top choice was ${best.san[0]}, but ${san} is just as good.`) : null)
      : h('div.feedback.wrong.stack',
          h('div.prompt.cls.blunder', r.timedOut ? `⏱ Time's up. The answer was ${best.san[0]}` : `The answer was ${best.san[0]}`),
          r.timedOut ? h('p.small', 'In a real game, a decent move in time beats a perfect move too late. Look at checks, captures and threats first; they are usually where the answer is.') : null);

    const buttons = h('div.row',
      !r.correct ? h('button.btn', { onclick: retryPuzzle }, '↺ Play it yourself') : null,
      h('button.btn.primary', { onclick: next, id: 'next-btn' }, 'Next puzzle →'),
      isPublic ? null : h('a.btn', { href: `#/game/${encodeURIComponent(p.game_id)}?ply=${p.ply}` }, 'Open game'),
      p.game_url ? h('a.btn', { href: p.game_url, target: '_blank', rel: 'noopener' }, isPublic ? 'Lichess ↗' : p.game_url.includes('lichess') ? 'Lichess ↗' : 'Chess.com ↗') : null);
    const review = h('p.small.muted', `Next review in ${when(r.schedule.dueAt - Date.now())}.`);

    if (isPublic) {
      mount(feedback, h('div.stack', verdict, h('div.card.stack', review, buttons)));
      mount(lines, h('div.card.stack', linePlayer(board, p.fen, best.uci, { startPly: plyOf(p.fen), label: 'Solution' }).el));
      board.show(p.fen, { lastMove: p.last_move, shapes: [arrow(best.uci[0], 'green')] });
    } else {
      const played = new Chess(p.fen);
      played.move({ from: p.played_uci.slice(0, 2), to: p.played_uci.slice(2, 4), promotion: p.played_uci[4] });
      mount(feedback, h('div.stack', verdict,
        h('div.card.stack',
          h('p', 'In the game you played ', h('strong', p.played_san), ' ',
            h(`span.cls.${p.classification}`, `${SYMBOL[p.classification]} ${p.classification}`),
            ` (${pct(p.win_before)} → ${pct(p.win_after_played)} winning chances).`,
            ` ${best.san[0]} kept ${pct(p.win_after_best)}.`),
          p.tags?.length || p.clock_bucket ? h('div.chips',
            (p.tags ?? []).map((t) => h('span.badge', TAG_LABEL[t] ?? t)),
            p.clock_bucket ? h('span.badge', CLOCK_LABEL[p.clock_bucket]) : null) : null,
          review, buttons)));
      const bestPlayer = linePlayer(board, p.fen, best.uci, { startPly: p.ply, label: 'Best line' });
      const refPlayer = linePlayer(board, played.fen(), p.refutation.uci, { startPly: p.ply + 1, label: `What happens after ${p.played_san}` });
      mount(lines, h('div.card.stack', bestPlayer.el), h('div.card.stack', refPlayer.el));
      board.show(p.fen, { shapes: [arrow(best.uci[0], 'green'), arrow(p.played_uci, 'red')] });
    }
    document.getElementById('next-btn')?.focus({ preventScroll: true });
    feedback.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  const onKey = (e) => {
    if (e.key === 'n' && answered) next();
  };
  window.addEventListener('keydown', onKey);
  return () => { stopTimer(); window.removeEventListener('keydown', onKey); };
}
