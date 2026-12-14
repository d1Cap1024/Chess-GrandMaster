// Friends on this GM: puzzles they sent you, and puzzle races (the same ten Lichess puzzles for both of
// you, each in your own time; most solved wins, then the faster). #/friends, #/friends/race/<id>,
// #/friends/puzzle/<id>.
import { api, playerLabel } from '../api.js';
import { h, mount, colorName } from '../dom.js';
import { createBoard, Chess } from '../board.js';
import { cue } from '../feedback.js';
import { ago } from './coach.js';

export const freshEachVisit = (rest) => !!rest[0];

const secs = (ms) => (ms == null ? '—' : ms < 60_000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`);

/** SAN of the first move of `line` ({ uci, san }) from `fen`, for "the answer was …". */
const firstSan = (fen, line) => line?.san?.[0] ?? (() => {
  try { const u = line?.uci?.[0]; return new Chess(fen).move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san; } catch { return null; }
})();

/**
 * A board to find one move on. `answer(uci, ms)` sends it and resolves to { correct, best_line }; the
 * result shows under the board with `after` (buttons for what comes next).
 */
function solver(holder, p, { answer, after, prompt }) {
  const status = h('p.prompt', { role: 'status' }, prompt ?? `${colorName(p.color)} to move: find the best move`);
  const result = h('div.stack');
  let started = 0;
  const board = createBoard({ orientation: p.color, askPromotion: true, onMove: async (uci, san) => {
    const ms = Math.round(performance.now() - started);
    status.textContent = 'Checking…';
    let r;
    try { r = await answer(uci, ms); } catch (e) {
      status.textContent = `That didn't go through: ${e.message}`;
      board.show(p.fen, { movable: true, lastMove: p.last_move });
      return;
    }
    cue(r.correct ? 'right' : 'wrong');
    const best = firstSan(p.fen, r.best_line);
    status.textContent = r.already
      // the answer that counted was an earlier one (its reply was lost): say so, not "this move is right"
      ? `Your first answer counted: ${r.correct ? '✓ solved' : `✗ missed${best ? `. The move was ${best}` : ''}`}.`
      : r.correct ? `✓ ${san} is right!` : `✗ ${san} isn't it.${best ? ` The move was ${best}.` : ''}`;
    status.className = `prompt ${r.correct ? 'ok' : 'error'}`;
    if (!r.correct && r.best_line?.uci?.[0]) {
      const u = r.best_line.uci[0];
      board.show(p.fen, { lastMove: p.last_move, shapes: [{ orig: u.slice(0, 2), dest: u.slice(2, 4), brush: 'green' }] });
    }
    mount(result, after?.(r) ?? null);
  } });
  mount(holder, h('div.stack.friend-solver', status, board.el, result));
  board.show(p.fen, { movable: true, lastMove: p.last_move });
  started = performance.now();
  return board;
}

// ---- #/friends ----
async function home(main, state) {
  const [players, races, shares] = await Promise.all([api('/share/players'), api('/races'), api('/share')]);
  const publicInstalled = (state.publicPuzzles?.total ?? 0) >= 10;
  const msg = h('p.small', { role: 'status' });
  const who = h('select', { 'aria-label': 'Who to challenge' }, players.map((p) => h('option', { value: p.username }, playerLabel(p.username))));
  const challenge = h('button.btn.primary', { type: 'button', onclick: async () => {
    challenge.disabled = true;
    try {
      const race = await api('/races', { opponent: who.value });
      location.hash = `#/friends/race/${race.id}`;
    } catch (e) { msg.className = 'small error'; msg.textContent = e.message; challenge.disabled = false; }
  } }, 'Challenge');

  const raceRow = (r) => h('a.lesson', { href: `#/friends/race/${r.id}` },
    h('div',
      h('strong', `vs ${playerLabel(r.opponent)}`),
      h('div.small.muted', r.finished
        ? `${r.won === true ? 'You won' : r.won === false ? 'They won' : 'A tie'}: ${r.you.solved}–${r.them.solved} solved · ${ago(r.created_at)}`
        : r.you?.done ? `You're done (${r.you.solved}/${r.size}). Waiting for them · ${ago(r.created_at)}`
        : `${r.you?.answered ? `${r.you.answered} of ${r.size} done` : 'Not started'} · ${ago(r.created_at)}`)),
    h('span.badge', r.finished ? (r.won === true ? '🏆' : r.won === false ? 'lost' : 'tie') : r.you?.done ? 'waiting' : 'race'));

  const shareRow = (s, mine) => h('a.lesson', { href: `#/friends/puzzle/${s.id}` },
    h('div',
      h('strong', mine ? `To ${playerLabel(s.recipient)}` : `From ${playerLabel(s.sender)}`),
      h('div.small.muted', [s.note, s.about, ago(s.created_at)].filter(Boolean).join(' · '))),
    h('span.badge', s.answered ? (s.correct ? '✓ solved' : '✗ missed') : mine ? 'waiting' : 'solve'));

  mount(main, h('div.stack',
    h('h1', 'Friends'),
    h('div.card.stack',
      h('h2', 'Puzzle race'),
      h('p.small.muted', { style: 'margin:0' }, 'The same 10 puzzles for both of you, near your level. Each plays in their own time; one try per puzzle. Most solved wins, and a tie goes to the faster.'),
      !publicInstalled
        ? h('p.small', 'Races use the Lichess puzzle set, which isn\'t installed on this GM yet. Install it in ', h('a', { href: '#/setup' }, 'Setup'), ' (Lichess puzzles → Download); it takes a minute or two.')
        : players.length
          ? h('div.row', who, challenge)
          : h('p.small', 'Nobody to race yet. Other players appear here once they have a profile on this GM and share their numbers (Setup).'),
      msg),
    races.length ? h('div.card.stack', h('h2', 'Your races'), h('div.lesson-list', races.map(raceRow))) : null,
    shares.received.length ? h('div.card.stack', h('h2', 'Puzzles sent to you'), h('div.lesson-list', shares.received.map((s) => shareRow(s, false)))) : null,
    shares.sent.length ? h('div.card.stack', h('h2', 'Puzzles you sent'), h('div.lesson-list', shares.sent.map((s) => shareRow(s, true)))) : null,
    !shares.received.length && !shares.sent.length ? h('p.small.muted', 'To send someone a puzzle, use "Send to a friend" under a puzzle in Train or a move in a game.') : null));
}

// ---- #/friends/puzzle/<id> ----
async function sharedPuzzle(main, id, me) {
  const s = await api(`/share/${id}`);
  const holder = h('div');
  const back = h('a.btn', { href: '#/friends' }, '◀ Friends');
  const mine = s.sender === me;
  mount(main, h('div.stack',
    h('div.row', back, h('h1', { style: 'margin:0' }, mine ? `Sent to ${playerLabel(s.recipient)}` : `From ${playerLabel(s.sender)}`)),
    s.note ? h('p', { style: 'margin:0' }, `“${s.note}”`) : null,
    h('p.small.muted', { style: 'margin:0' }, s.puzzle.about),
    holder));
  if (!mine && !s.answered) {
    solver(holder, s.puzzle, {
      answer: (uci, ms) => api(`/share/${id}/attempt`, { uci, ms }),
      after: () => h('div.row', h('a.btn.primary', { href: '#/' }, 'Back to Today'), h('a.btn', { href: '#/friends' }, 'Friends')),
    });
    return;
  }
  // answered, or your own: the position and the answer
  const board = createBoard({ orientation: s.puzzle.color });
  const best = s.puzzle.best_line?.uci?.[0];
  mount(holder, h('div.stack.friend-solver',
    h('p.prompt', s.answered ? `${mine ? playerLabel(s.recipient) : 'You'} ${s.correct ? 'solved it' : 'missed it'}${s.ms ? ` (${secs(s.ms)})` : ''}.` : `${playerLabel(s.recipient)} hasn't tried it yet.`),
    board.el,
    best ? h('p.small', `The move: ${firstSan(s.puzzle.fen, s.puzzle.best_line) ?? best}`) : null));
  board.show(s.puzzle.fen, { lastMove: s.puzzle.last_move, shapes: best ? [{ orig: best.slice(0, 2), dest: best.slice(2, 4), brush: 'green' }] : [] });
}

// ---- #/friends/race/<id> ----
function resultTable(r) {
  const rows = [{ name: 'You', ...r.you }, { name: playerLabel(r.opponent), ...r.them }];
  return h('div.table-scroll', h('table',
    h('thead', h('tr', h('th', ''), h('th', 'Solved'), h('th', 'Time'))),
    h('tbody', rows.map((x) => h(`tr${x.name === 'You' ? '.me' : ''}`,
      h('td', `${x.place === 1 && r.finished ? '🏆 ' : ''}${x.name}`),
      h('td', x.done ? `${x.solved}/${r.size}` : `${x.answered ?? 0} of ${r.size} done`),
      h('td', x.done ? secs(x.ms) : '—'))))));
}

async function race(main, id) {
  const route = location.hash; // this race's page: a reply that arrives after you've left does nothing
  const r = await api(`/races/${id}`);
  if (location.hash !== route) return;
  const head = h('div.row', h('a.btn', { href: '#/friends' }, '◀ Friends'), h('h1', { style: 'margin:0' }, `Race vs ${playerLabel(r.opponent)}`));
  if (r.done) {
    mount(main, h('div.stack', head,
      h('div.card.stack',
        h('h2', r.finished ? (r.won === true ? 'You won! 🏆' : r.won === false ? `${playerLabel(r.opponent)} won` : 'A tie') : `Waiting for ${playerLabel(r.opponent)}`),
        r.finished ? null : h('p.small.muted', { style: 'margin:0' }, `Your score is in. You'll see theirs when they finish${r.them?.answered ? ` (they've done ${r.them.answered} of ${r.size})` : ''}.`),
        resultTable(r),
        h('div.race-ticks', r.puzzles.map((p, i) => h(`span.race-tick${p.correct ? '.ok' : '.miss'}`,
          { title: `Puzzle ${i + 1}: ${p.skipped ? 'skipped (no longer installed on this GM)' : `${p.correct ? 'solved' : 'missed'} in ${secs(p.ms)}`}` }, p.skipped ? '–' : p.correct ? '✓' : '✗')))),
      h('a.btn.primary', { href: '#/friends', style: 'align-self:flex-start' }, 'Race again')));
    return;
  }
  const i = r.answers.length;
  const holder = h('div');
  // only while this race is still the page: a late reply mustn't reload a page you moved on to
  const redraw = () => { if (location.hash === route) window.dispatchEvent(new HashChangeEvent('hashchange')); };
  /**
   * Send the answer. If the reply is lost (or refused), the server may still have recorded it: look, and if
   * it did, show that result (and Next) rather than restore a puzzle the server won't take again.
   */
  const answer = async (uci) => {
    try { return await api(`/races/${id}/answer`, { index: i, uci }); } catch (e) {
      let now;
      try { now = await api(`/races/${id}`); } catch { throw e; }
      const rec = now.answers[i];
      if (!rec) { if (now.done || now.current !== i) { redraw(); return new Promise(() => {}); } throw e; }
      return { correct: !!rec.correct, ms: rec.ms, best_line: now.puzzles[i]?.best_line, finished: now.done, already: true };
    }
  };
  const progress = h('div.race-ticks', r.puzzles.map((p, k) => h(`span.race-tick${k < i ? (r.answers[k].correct ? '.ok' : '.miss') : k === i ? '.now' : ''}`,
    k < i ? (r.answers[k].skipped ? '–' : r.answers[k].correct ? '✓' : '✗') : String(k + 1))));
  // the server starts this puzzle's clock (a reload doesn't restart it) and times the answer itself
  let playing = false;
  const play = async (btn) => {
    if (playing) return; // a double tap: one /start, one board
    playing = true;
    if (btn) btn.disabled = true;
    if (location.hash !== route) return;
    let s;
    try { s = await api(`/races/${id}/start`, {}); } catch (e) {
      if (location.hash !== route) return;
      playing = false;
      if (btn) { btn.disabled = false; mount(btn.parentNode.querySelector('.race-start-msg'), e.message); }
      else mount(holder, h('div.card.stack', h('p.error', { style: 'margin:0' }, e.message), h('button.btn', { type: 'button', style: 'align-self:flex-start', onclick: () => play() }, 'Try again')));
      return;
    }
    if (location.hash !== route) return;
    // moved on elsewhere (another tab, a lost reply): draw what the server says, not the puzzle we loaded with
    if (s.done || s.current !== i) { redraw(); return; }
    const p = s.puzzles[i];
    solver(holder, p, {
      prompt: `Puzzle ${i + 1} of ${r.size} · ${colorName(p.color)} to move`,
      answer,
      after: (res) => h('div.action-bar', res.ms != null ? h('span.small.muted', secs(res.ms)) : null, h('button.btn.primary', { type: 'button', onclick: () => {
        scrollTo(0, 0);
        redraw();
      } }, res.finished ? 'See the result' : 'Next puzzle →')),
    });
  };
  mount(main, h('div.stack', head, progress, holder));
  if (i === 0 && !r.started) {
    mount(holder, h('div.card.stack',
      h('h2', `${r.size} puzzles, one try each`),
      h('p', { style: 'margin:0' }, `Find the best move in each. Your time counts from when a puzzle appears until you move, so take a breath first. Most solved wins; a tie goes to the faster.`),
      r.them?.done ? h('p.small.muted', { style: 'margin:0' }, `${playerLabel(r.opponent)} has already played. You'll see their score at the end.`) : null,
      h('button.btn.primary', { type: 'button', style: 'align-self:flex-start', onclick: (ev) => play(ev.currentTarget) }, 'Start'),
      h('p.small.error.race-start-msg', { role: 'status' })));
  } else play();
}

export async function render(main, { rest, state }) {
  if (rest[0] === 'race' && rest[1]) return race(main, Number(rest[1]));
  if (rest[0] === 'puzzle' && rest[1]) return sharedPuzzle(main, Number(rest[1]), state.username);
  return home(main, state);
}
