// Drill puzzles built from your own mistakes (and, when none are due, Lichess puzzles that train the
// same weaknesses) on a spaced-repetition schedule. Timed mode adds a per-puzzle clock; the time-trouble
// drill sets that clock from what you really had left in the game; themes practise one Lichess motif.
import { api } from '../api.js';
import { h, mount, moveNumber, colorName, pct, SYMBOL, TAG_LABEL, CLOCK_LABEL, headerBottom } from '../dom.js';
import { createBoard, linePlayer, arrow, Chess } from '../board.js';
import { consequence, clue } from '../explain.js';
import { threatQuestion, whyItWorks } from '../why.js';
import { askPanel } from '../ask.js';

const PHASES = ['opening', 'middlegame', 'endgame'];
const TIMES = [15, 30, 60];
// Lichess puzzle themes worth practising on their own
export const THEMES = {
  fork: 'Fork', pin: 'Pin', skewer: 'Skewer', discoveredAttack: 'Discovered attack', doubleCheck: 'Double check',
  hangingPiece: 'Hanging piece', trappedPiece: 'Trapped piece', capturingDefender: 'Remove the defender',
  deflection: 'Deflection', attraction: 'Attraction', intermezzo: 'In-between move', sacrifice: 'Sacrifice',
  quietMove: 'Quiet move', defensiveMove: 'Defence', mateIn1: 'Mate in 1', mateIn2: 'Mate in 2', mateIn3: 'Mate in 3',
  backRankMate: 'Back-rank mate', smotheredMate: 'Smothered mate', promotion: 'Promotion',
  rookEndgame: 'Rook endgame', pawnEndgame: 'Pawn endgame',
};
// Filters that can't be combined: Lichess themes have no phase, game or clock; the drill has its own clock.
const CLEARS = {
  theme: ['phase', 'tag', 'opening', 'game', 'drill'],
  phase: ['theme'], tag: ['theme'], opening: ['theme'], game: ['theme'],
  drill: ['theme', 'timed'], timed: ['drill'],
};
const MOVES_TO_GO = 20; // a rule of thumb for how many moves your remaining time must last
const fmtClock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const themeLabel = (t) => THEMES[t] ?? t.replace(/([A-Z])/g, ' $1').toLowerCase();

/** "Think first": ask what the opponent threatens before you move. On by default below 1800. */
function thinkFirst(rating) {
  try { const v = localStorage.getItem('gm.thinkFirst'); if (v != null) return v === '1'; } catch { /* storage blocked */ }
  return (rating ?? 0) < 1800;
}
function setThinkFirst(on) { try { localStorage.setItem('gm.thinkFirst', on ? '1' : '0'); } catch { /* storage blocked */ } }

/** SAN for a line of UCI moves from `fen`. */
function sanLine(fen, ucis) {
  const c = new Chess(fen);
  const out = [];
  for (const u of ucis) {
    try { out.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); } catch { break; }
  }
  return out;
}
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

function chip(params, key, value, label) {
  const p = new URLSearchParams(params);
  const on = p.get(key) === value;
  if (on) p.delete(key);
  else { p.set(key, value); for (const k of CLEARS[key] ?? []) p.delete(k); }
  return h(`a.chip${on ? '.on' : ''}`, { href: `#/train${p.size ? '?' + p : ''}` }, label);
}

/** A chosen filter stays in sight in its scrolling row (only the row scrolls, not the page). */
function showChosenChips(main) {
  for (const on of main.querySelectorAll('.chips.scroll .chip.on')) {
    const row = on.parentElement;
    row.scrollLeft += on.getBoundingClientRect().left - row.getBoundingClientRect().left - 16;
  }
}

function filterChips(params, think) {
  const toggle = think == null ? null : h(`button.chip${think ? '.on' : ''}`, {
    type: 'button', title: 'Before each puzzle, say what your opponent is threatening',
    onclick: () => { setThinkFirst(!think); window.dispatchEvent(new HashChangeEvent('hashchange')); },
  }, '🧠 Think first');
  const chips = [
    toggle,
    ...TIMES.map((t) => chip(params, 'timed', String(t), `⏱ ${t}s`)),
    chip(params, 'drill', 'clock', '⏰ Time-trouble drill'),
    ...PHASES.map((ph) => chip(params, 'phase', ph, ph[0].toUpperCase() + ph.slice(1))),
    ...Object.entries(TAG_LABEL).map(([k, v]) => chip(params, 'tag', k, v)),
  ];
  if (params.get('opening')) chips.unshift(chip(params, 'opening', params.get('opening'), params.get('opening')));
  if (params.get('game')) chips.unshift(chip(params, 'game', params.get('game'), 'From your last game'));
  return h('div.chips.scroll', chips);
}

/** Practise one Lichess theme (needs the puzzle set from Setup). */
function themeChips(params, installed) {
  if (!installed) return null;
  return h('div.chips.scroll', h('span.chips-label', 'Lichess themes:'),
    Object.entries(THEMES).map(([k, v]) => chip(params, 'theme', k, v)));
}

/** Every visit loads a new puzzle: open at the top, not where an earlier visit was scrolled. */
export const freshEachVisit = true;

export async function render(main, { params, state }) {
  const filters = new URLSearchParams(params);
  filters.delete('timed');
  const query = filters.toString();
  const { puzzle: p, counts, publicInstalled } = await api(`/puzzles/next${query ? '?' + query : ''}`);
  const isPublic = p?.kind === 'public';
  const theme = params.get('theme');
  // the drill: as long as you could afford for one move at the clock you had in the game
  const drill = params.get('drill') === 'clock' && p && !isPublic && p.clock_before != null;
  const limit = drill
    ? Math.round(Math.min(30, Math.max(5, p.clock_before / MOVES_TO_GO + (p.increment ?? 0))))
    : TIMES.includes(Number(params.get('timed'))) ? Number(params.get('timed')) : 0;
  const mode = drill ? 'clock' : limit ? 'timed' : undefined;
  const think = thinkFirst(state?.rating);
  const asking = think && !limit && !!p; // no questions against the clock

  const header = h('div.row', { style: 'justify-content:space-between' },
    h('h1', { style: 'margin:0' }, 'Train'),
    h('div.row.small.muted',
      h('span', `${counts?.due ?? 0} due`), '·', h('span', `${counts?.fresh ?? 0} new`), '·',
      h('span', `${counts?.mastered ?? 0} mastered`), '·', h('span', `${counts?.total ?? 0} total`),
      session.tried ? h('span', ` · this session ${session.solved}/${session.tried}`) : null));

  if (!p) {
    const none = !counts?.total && !theme;
    const why = theme
      ? (publicInstalled ? `You've done every ${themeLabel(theme).toLowerCase()} puzzle that's due. Pick another theme or come back later.` : 'Theme practice uses the Lichess puzzle set. Download it in Setup first.')
      : params.get('drill') ? 'No positions from your games with clock data are due. Games with a clock are analysed automatically; come back after you play more.'
      : params.get('game') ? 'You\'ve practised every position from this game that\'s due. Missed ones come back in 10 minutes.'
      : query ? 'Nothing due with this filter. Clear it or come back later.' : 'Nothing is due right now. Play some games and come back: new games are analysed automatically, and reviews reappear on schedule.';
    mount(main, h('div.stack', header, filterChips(params, think), themeChips(params, publicInstalled), h('div.card.empty.stack',
      h('h2', none ? 'No puzzles yet' : 'All caught up'),
      h('p.muted', none ? 'Import and analyse your games; every mistake you made becomes a puzzle here.' : why),
      !publicInstalled && !query ? h('p.muted', 'Want more? Install the Lichess puzzle set in Setup and you\'ll get puzzles matched to your weak spots whenever your own run out.') : null,
      h('div.row',
        h('a.btn.primary', { href: none ? '#/setup' : '#/play' }, none ? 'Set up' : 'Play a training game'),
        !publicInstalled && !query ? h('a.btn', { href: '#/setup' }, 'Get Lichess puzzles') : null))));
    showChosenChips(main); // so the filter can be cleared
    return;
  }

  const started = performance.now();
  let answered = false;
  const feedback = h('div.feedback-slot'); // scrolled to after an answer, clear of the tab bar (style.css)
  const lines = h('div.stack');
  const board = createBoard({ orientation: p.color, onMove: (uci, san) => answer(uci, san) });
  const next = () => { scrollTo(0, 0); window.dispatchEvent(new HashChangeEvent('hashchange')); }; // a new puzzle starts at the top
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

  const context = p.transfer
    ? h('p.muted.small', `A new position with the same idea as a puzzle you missed from your game against ${p.transfer.opponent}. Spotting the idea somewhere new is how it sticks; that puzzle comes next. (Lichess puzzle · rating ${p.rating})`)
    : isPublic
    ? h('p.muted.small', `Lichess puzzle · rating ${p.rating}. ${theme ? `Practising: ${themeLabel(theme).toLowerCase()}.` : 'Picked because it trains what your own games need.'} Lichess puzzles accept only their move (or any mate in one).`)
    : h('p.muted.small', `You went wrong here in your ${p.time_class} game against ${p.color === 'w' ? p.black : p.white} (${p.opening}), at move ${moveNumber(p.ply)}.`,
        drill ? ` You had ${fmtClock(p.clock_before)} left${p.increment ? ` (+${p.increment}s a move)` : ''}; to last about ${MOVES_TO_GO} more moves, that's ${limit}s for this one.` : '');

  const threatBox = h('div', { style: 'display:contents' }); // no gap in the side column when empty
  // on phones the line above the board also says how a try went, so a wrong move never scrolls the board away
  const toMove = () => [`${colorName(p.color)} to move`, drill ? h('span.small.muted', ` · you had ${fmtClock(p.clock_before)} left: ${limit}s`) : null];
  const smPrompt = h('div.prompt.only-sm', toMove());
  mount(main, h('div.stack', header, filterChips(params, think), themeChips(params, publicInstalled),
    smPrompt,
    limit ? h('div.row', { style: 'gap:10px' }, h('div.bar-eval', { style: 'flex:1' }, timerBar), timerText) : null,
    h('div.board-layout', board.el, h('div.side',
      threatBox, // beside the board on wide screens, right under it on phones: you need the position to answer
      h('div.card.stack',
        h('div.prompt', `${colorName(p.color)} to move. Find the best move.`),
        context,
        h('div.chips',
          isPublic ? (p.themes ?? []).slice(0, 4).map((t) => h('span.badge', themeLabel(t).toLowerCase())) : h('span.badge', p.phase),
          p.reps ? h('span.badge', `review #${p.reps + 1}`) : h('span.badge', 'new'),
          limit ? h('span.badge', `${drill ? '⏰' : '⏱'} ${limit}s`) : null),
        h('div.row',
          limit ? null : h('button.btn', { onclick: hint }, 'Hint'),
          h('button.btn', { onclick: () => answer(null) }, 'Show answer'))),
      feedback, lines))));
  board.show(p.fen, { orientation: p.color, movable: !asking, lastMove: p.last_move });
  showChosenChips(main);

  // ---- think first: what are they threatening? ----
  let threat = null; // the engine's answer, used again to explain the solution
  if (asking) askThreat();
  async function askThreat() {
    mount(threatBox, h('div.card.stack', h('p.muted', { style: 'margin:0' }, 'Before you move: what is your opponent threatening? Looking…')));
    let q = null;
    let inCheck = false;
    try {
      const r = await api('/threat', { fen: p.fen });
      if (answered) return; // they showed the answer while the engine looked
      threat = r.threat;
      inCheck = r.inCheck;
      q = inCheck ? null : threatQuestion(p.fen, threat?.uci ?? null, { line: threat?.line });
    } catch { /* engine busy or offline: just let them play */ }
    if (answered) return;
    const go = () => { if (!answered) board.show(p.fen, { movable: true, lastMove: p.last_move }); };
    if (!q) {
      mount(threatBox, inCheck ? h('div.card', h('p', { style: 'margin:0' }, 'You\'re in check: deal with that first.')) : null);
      go();
      return;
    }
    const pick = (choice) => {
      const right = choice === q.answer;
      const line = threat ? sanLine(fenAfterPass(p.fen), threat.line) : [];
      mount(threatBox, h(`div.card.stack.feedback.${right ? 'right' : 'wrong'}`,
        h('p', { style: 'margin:0' }, h('strong', right ? '✓ Right. ' : choice ? '✗ Not quite. ' : ''),
          threat ? `They threaten: ${q.answer}.` : 'Nothing serious is threatened, so look for your own best move.'),
        threat && line.length > 1 ? h('p.small.muted', { style: 'margin:0' }, `If you ignored it: ${line.join(' ')}`) : null,
        h('p.small', { style: 'margin:0' }, threat ? 'Keep that in mind: your move has to deal with it, or do something even stronger.' : 'Now: checks, captures and threats for you.')));
      if (threat && !answered) board.show(p.fen, { movable: true, lastMove: p.last_move, shapes: [arrow(threat.uci, 'red')] });
      else go();
      // the question sits under the board on a phone: bring the board (and the line above it) back for the move
      // (the line above the board is hidden on wider screens that still stack the question under the board)
      const anchor = smPrompt.offsetParent ? smPrompt : board.el;
      if (anchor.getBoundingClientRect().top < headerBottom()) anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    mount(threatBox, h('div.card.stack',
      h('p', { style: 'margin:0' }, h('strong', 'Before you move: '), 'what is your opponent threatening?'),
      h('div.stack', { style: 'gap:6px' }, q.options.map((o) => h('button.btn.choice', { type: 'button', onclick: () => pick(o) }, o))),
      h('button.btn', { type: 'button', style: 'align-self:flex-start', onclick: () => pick(null) }, 'Not sure: show me')));
  }
  const fenAfterPass = (fen) => { const parts = fen.split(' '); parts[1] = parts[1] === 'w' ? 'b' : 'w'; parts[3] = '-'; return parts.join(' '); };

  function hint() {
    board.cg.setAutoShapes([{ orig: p.solutions[0].slice(0, 2), brush: 'yellow' }]);
  }

  let tries = 0;
  let busy = false;
  let first = null; // the recorded first attempt; it decides when the puzzle comes back

  let giveUpWaiting = false; // Show answer tapped while a move was being checked
  async function answer(uci, san, timedOut = false) {
    if (answered) return;
    if (busy && !timedOut) { if (!uci) giveUpWaiting = true; return; }
    busy = true;
    try {
      const ms = Math.round(performance.now() - started);
      if (!uci) { // Show answer, or the clock ran out
        answered = true;
        stopTimer();
        if (!first) {
          first = await api(attemptUrl, isPublic ? { giveUp: true, ms, mode, forPuzzle: p.transfer?.for } : { uci: p.played_uci, ms, mode });
          session.tried++;
        }
        return showResult({ correct: false, gaveUp: true, timedOut, schedule: first.schedule });
      }
      board.show(board.chess.fen(), { lastMove: uci });
      mount(feedback, h('p.muted', `Checking ${san}…`));
      mount(smPrompt, h('span.muted', `Checking ${san}…`));
      const result = await api(attemptUrl, { uci, ms, retry: !!first, mode, forPuzzle: p.transfer?.for });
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
    } finally {
      busy = false;
      if (giveUpWaiting && !answered) { giveUpWaiting = false; answer(null); } // the tap wasn't lost
    }
  }

  // After seeing the answer, play the position again yourself (not recorded, no clock).
  function retryPuzzle() {
    clearTimeout(resetTimer);
    answered = false;
    mount(smPrompt, toMove());
    mount(feedback); mount(lines);
    board.show(p.fen, { movable: true, lastMove: p.last_move });
    board.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  let resetTimer = null;
  function showWrong(uci, san, r) {
    clearTimeout(resetTimer);
    const c = clue(p.fen, p.solutions[0], p.tags ?? [], tries);
    // one line, so the board under it doesn't jump on every try
    mount(smPrompt, h('span.cls.blunder', `✗ ${san} isn't it`), h('span.small', limit ? ' · try again' : ' · clue below'));
    mount(feedback, h('div.feedback.wrong.stack',
      h('div.prompt.cls.blunder', `✗ ${san} isn't it${tries > 1 ? ` (try ${tries})` : ''}`),
      h('p', r.how === 'repeated-game-move' ? `That's the move you played in the game. ${consequence(r, p.win_after_best)}` : consequence(r, p.win_after_best)),
      limit ? null : h('p', h('strong', 'Clue: '), c.text),
      h('div.row',
        h('button.btn.primary', { onclick: () => { clearTimeout(resetTimer); reset(); board.el.scrollIntoView({ behavior: 'smooth', block: 'center' }); } }, '↺ Try again'),
        h('button.btn', { onclick: () => answer(null) }, 'Show answer')),
      h('p.small.muted', 'The board resets by itself, so you can also just play another move. Only your first try counts for the schedule.')));
    // let the wrong move register on the board, then put the position back with the clue on it
    const shapes = [arrow(uci, 'red'), ...(c.square && !limit ? [{ orig: c.square, brush: 'yellow' }] : [])];
    const reset = () => { if (!answered) board.show(p.fen, { movable: true, shapes, lastMove: p.last_move }); };
    resetTimer = setTimeout(reset, 900);
  }

  function showResult(r, san) {
    clearTimeout(resetTimer); // a wrong try's reset mustn't redraw its arrow later
    const best = p.best_line;
    mount(threatBox);
    mount(smPrompt, r.correct ? h('span.ok', `✓ ${san}: correct`) : h('span', `The answer: ${best.san[0]}`));
    // why the answer works, in words (the engine's line alone doesn't say)
    const reasons = whyItWorks(p.fen, best.uci, { maxPlies: isPublic ? 20 : 6, threatUci: threat?.uci });
    const why = reasons.length
      ? h('div.stack', { style: 'gap:4px' }, h('strong', `Why ${best.san[0]} works`), reasons.map((t) => h('p', { style: 'margin:0' }, t)))
      : !isPublic ? h('p', { style: 'margin:0' }, `${best.san[0]} keeps your winning chances at ${pct(p.win_after_best)}. Step through the best line below to see how.`) : null;
    const fast = r.correct && r.seconds != null ? ` in ${r.seconds.toFixed(1)}s` : '';
    const verdict = r.correct
      ? h('div.feedback.right.stack',
          h('div.prompt.ok', tries > 1 ? `✓ ${san} — found it on try ${tries}${fast}` : `✓ ${san} — correct${fast}!`),
          r.how === 'engine' ? h('p.small.muted', `The engine's top choice was ${best.san[0]}, but ${san} is just as good.`) : null,
          why)
      : h('div.feedback.wrong.stack',
          h('div.prompt.cls.blunder', r.timedOut ? `⏱ Time's up. The answer was ${best.san[0]}` : `The answer was ${best.san[0]}`),
          r.timedOut ? h('p.small', drill
            ? 'In the game you\'d have had to move by now. When you\'re short of time, play the first safe move that doesn\'t hang anything: checks, captures and threats first.'
            : 'In a real game, a decent move in time beats a perfect move too late. Look at checks, captures and threats first; they are usually where the answer is.') : null,
          why);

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
    const playedHere = isPublic ? null : p.played_uci;
    lines.append(askPanel(() => ({
      fen: p.fen, played: playedHere,
      suggestions: [`Why is ${best.san[0]} best?`, ...(isPublic ? [] : [`Why is ${p.played_san} bad?`]), ...(san && san !== best.san[0] ? [`Why not ${san}?`] : [])],
    })));
    document.getElementById('next-btn')?.focus({ preventScroll: true });
    feedback.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  const onKey = (e) => {
    if (e.target.closest?.('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey) return; // typing in Ask GM
    if (e.key === 'n' && answered) next();
  };
  window.addEventListener('keydown', onKey);
  return () => { stopTimer(); clearTimeout(resetTimer); window.removeEventListener('keydown', onKey); };
}
