// Play Stockfish at a chosen strength while a full-strength coach watches your moves (and your clock).
// With ?convert=1, play out positions from your own games where you were winning, until you win them.
import { api } from '../api.js';
import { h, mount, fmtDate, SYMBOL } from '../dom.js';
import { createBoard, arrow, Chess } from '../board.js';
import { winPercent, classify } from '../eval.js';
import { BrowserEngine } from '../engine.js';
import { describe, consequence } from '../explain.js';
import { hangs, aheadNote, PIECE } from '../why.js';
import { clockSummary, fmtClock } from '../clock.js';
import { pickHuman, pickBook } from '../human.js';

// The weakest levels mix random moves into Stockfish's weakest setting so beginners face an
// opponent that really does hang pieces. Below 1400 the ratings are rough guides; from 1400 up they
// use Stockfish's own calibrated UCI_Elo.
const LEVELS = [
  { elo: 200, label: '≈200 — hangs pieces a lot', skill: 0, random: 0.6 },
  { elo: 400, label: '≈400', skill: 0, random: 0.35 },
  { elo: 600, label: '≈600', skill: 0, random: 0.2 },
  { elo: 800, label: '≈800', skill: 0, random: 0.1 },
  { elo: 1000, label: '≈1000', skill: 0 },
  { elo: 1200, label: '≈1200', skill: 3 },
  ...[1400, 1600, 1800, 2000, 2200, 2400, 2600, 2800, 3000].map((elo) => ({ elo, label: String(elo), uciElo: elo })),
  { elo: 3500, label: 'Full strength', skill: 20 },
];
/** The opponent a little above your rating (unknown rating: ≈1000). */
const defaultLevel = (rating) => {
  const target = rating ? rating + 100 : 1000;
  return LEVELS.reduce((best, l, i) => (Math.abs(l.elo - target) < Math.abs(LEVELS[best].elo - target) ? i : best), 0);
};
const ERRORS = ['mistake', 'blunder'];
const COACH = [
  { label: 'Off', stop: [] },
  { label: 'Pieces left hanging', stop: [], hang: true },
  { label: 'Blunders only', stop: ['blunder'], hang: true },
  { label: 'Mistakes and blunders', stop: ERRORS, hang: true },
  { label: 'Every inaccuracy', stop: ['inaccuracy', ...ERRORS], hang: true },
];
const COACH_DEFAULT = 3;
const CLOCK_CHOICES = [
  { label: 'No clock', base: 0, inc: 0 },
  { label: '30 min', base: 1800, inc: 0 },
  { label: '15 min + 10 s', base: 900, inc: 10 },
  { label: '10 min', base: 600, inc: 0 },
  { label: '5 min', base: 300, inc: 0 },
  { label: '3 min + 2 s', base: 180, inc: 2 },
];
const clockLabel = ({ base, inc }) => `${base % 60 ? fmtClock(base) : `${base / 60} min`}${inc ? ` + ${inc} s` : ''}`;

function terminalCp(chess) {
  if (chess.isCheckmate()) return chess.turn() === 'w' ? -10000 : 10000;
  if (chess.isDraw() || chess.isStalemate()) return 0;
  return null;
}

/** Every visit starts a new game: open at the top. */
export const freshEachVisit = true;

export async function render(main, { state, params } = {}) {
  const convert = params?.get('convert') === '1';
  let won = null; // in convert mode: { position, total, won } from the server
  let opponent = null;
  let coach = null;
  let chess = new Chess();
  let startFen = undefined;
  let userColor = 'w';
  let evalBefore = null; // promise for the coach's view of the position the user is about to move in
  let gameId = 0;
  let finished = false;
  const record = []; // { san, color, cls, seconds, moveNo, hung }

  // Your usual time control is the default: practise the way you play.
  const CLOCKS = CLOCK_CHOICES.map((c) => ({ ...c }));
  const usual = state?.usualClock;
  let usualIndex = usual ? CLOCKS.findIndex((c) => c.base === usual.base && c.inc === usual.inc) : -1;
  if (usual && usualIndex < 0) usualIndex = CLOCKS.push({ label: clockLabel(usual), base: usual.base, inc: usual.inc }) - 1;
  if (usualIndex >= 0) CLOCKS[usualIndex].label = `${CLOCKS[usualIndex].label} (your usual)`;
  const clockDefault = convert ? 0 : usualIndex >= 0 ? usualIndex : 0;

  // when converting a won position, a sturdier defender than your usual opponent
  const startLevel = convert ? Math.max(defaultLevel(state?.rating), LEVELS.findIndex((l) => l.elo === 800)) : defaultLevel(state?.rating);
  let levelCfg = LEVELS[startLevel];

  // clock: only the player's time runs (the engine moves instantly); paused while the coach talks
  let clockCfg = CLOCKS[clockDefault];
  let remaining = 0;
  let turnStarted = null;
  let ticker = null;
  let flagged = false;
  let thinking = 0; // seconds spent on the move being made (across take-backs)

  const level = h('select', LEVELS.map((l, i) => h('option', { value: i, selected: i === startLevel }, l.label)));
  const clockSel = h('select', CLOCKS.map((c, i) => h('option', { value: i, selected: i === clockDefault }, c.label)));
  const colorSel = h('select', h('option', { value: 'w' }, 'White'), h('option', { value: 'b' }, 'Black'), h('option', { value: 'r' }, 'Random'));
  const styleSel = h('select',
    h('option', { value: 'human', selected: true }, 'Like a person at this level'),
    h('option', { value: 'engine' }, 'Stockfish, weakened'));
  let style = 'human';
  const coachSel = h('select', COACH.map((c, i) => h('option', { value: i, selected: i === (convert ? 1 : COACH_DEFAULT) }, c.label)));
  const status = h('div.card.stack', h('p.muted', convert
    ? 'Loading your won positions…'
    : 'Pick an opponent and start. The coach stops you before mistakes so you can find something better.'));
  const intro = h('div');
  const clockEl = h('div.clock', { hidden: true });
  const moveList = h('div.line');
  const evalBar = h('div', { style: 'width:50%' });
  const board = createBoard({ onMove: (uci, san) => userMoved(uci, san) });

  mount(main, h('div.stack',
    h('div.row', { style: 'justify-content:space-between;align-items:center' },
      h('h1', { style: 'margin:0' }, convert ? 'Win your won positions' : 'Play with a coach'),
      convert ? h('a.btn', { href: '#/play' }, 'Normal game') : h('a.btn', { href: '#/play?convert=1' }, 'Win your won positions')),
    intro,
    h('div.board-layout',
      h('div.stack', clockEl, board.el, h('div.bar-eval', { title: 'Coach evaluation (White share)' }, evalBar)),
      h('div.side',
        status,
        h('div.card.stack',
          h('div.row.form-row', h('label.field', 'Opponent', level), convert ? null : h('label.field', 'You play', colorSel), h('label.field', 'Your clock', clockSel)),
          h('div.row.form-row', h('label.field', 'Opponent plays', styleSel), h('label.field', 'Coach stops me before', coachSel)),
          h('p.small.muted', 'Like a person: in the opening it plays what your own opponents played against you (especially moves that caught you out) and what players at this level play; after that, human-sized mistakes instead of random ones.'),
          state?.rating && !convert ? h('p.small.muted', `Opponent preset to a little above your rating (${state.rating}).`) : null,
          convert ? null : h('p.small.muted', usualIndex >= 0
            ? 'Your clock is preset to the time control you play most. Aim to finish with time left; opening moves should take seconds, not minutes.'
            : 'Losing on time? Play with a clock here and aim to finish with time left. Your opening moves should take seconds, not minutes.'),
          h('div.row',
            h('button.btn.primary', { onclick: () => start() }, convert ? 'Restart this position' : 'New game'),
            h('button.btn', { onclick: hint }, 'Hint'),
            convert ? h('button.btn', { onclick: giveUp }, 'Give up') : null)),
        convert ? h('div.card.stack',
          h('h3', 'How to win when you\'re ahead'),
          h('ol.small', { style: 'margin:0;padding-left:20px' },
            h('li', 'Before every move, check what they can take. Ahead, the only way to lose is to give it back.'),
            h('li', 'Trade pieces (not pawns): fewer pieces, fewer tricks.'),
            h('li', 'Bring every piece into the game, then go after their king or push a pawn to queen.'),
            h('li', 'No hurry: a safe move is better than a brilliant-looking one.'))) : null,
        h('div.card.stack', h('h3', 'Moves'), moveList)))));
  board.show(chess.fen());

  function say(...children) { mount(status, children); }
  function setEval(cp) { evalBar.style.width = `${winPercent(cp)}%`; }
  const startPly = () => { const [, turn, , , , full] = (startFen ?? new Chess().fen()).split(' '); return (Number(full) - 1) * 2 + (turn === 'b' ? 1 : 0); };
  function renderMoves() {
    const first = startPly();
    mount(moveList, record.map((m, i) => {
      const ply = first + i;
      return [ply % 2 === 0 || i === 0 ? h('span.num', `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'}`) : null,
        h('span', { style: 'padding:3px 4px' }, m.san, m.cls && SYMBOL[m.cls] ? h(`span.sym.cls.${m.cls}`, SYMBOL[m.cls]) : null)];
    }));
  }

  // ---- clock ----
  const timeLeft = () => remaining - (turnStarted ? (performance.now() - turnStarted) / 1000 : 0);
  function drawClock() {
    if (!clockCfg.base) return;
    const t = timeLeft();
    clockEl.textContent = `⏱ ${fmtClock(t)}`;
    clockEl.classList.toggle('low', t < clockCfg.base * 0.1);
    if (t <= 0 && !flagged) {
      flagged = true;
      stopClock();
      gameOver('loss', 'Time\'s up: you lost on time.');
    }
  }
  function startClock() {
    if (!clockCfg.base || flagged) return;
    turnStarted = performance.now();
    clearInterval(ticker);
    ticker = setInterval(drawClock, 200);
  }
  /** Stop the clock; adds the time spent to the move being thought about. */
  function stopClock() {
    clearInterval(ticker);
    if (!turnStarted) return 0;
    const spent = (performance.now() - turnStarted) / 1000;
    remaining -= spent;
    thinking += spent;
    turnStarted = null;
    drawClock();
    return spent;
  }

  let left = false; // this page has been left
  async function start({ scroll = true } = {}) {
    if (convert && !won?.position) return;
    const id = ++gameId;
    finished = false;
    stopClock();
    opponent?.quit(); coach?.quit();
    levelCfg = LEVELS[Number(level.value)];
    clockCfg = CLOCKS[Number(clockSel.value)];
    remaining = clockCfg.base;
    thinking = 0;
    flagged = false;
    clockEl.hidden = !clockCfg.base;
    drawClock();
    say(h('p.muted', 'Loading engines…'));
    style = styleSel.value;
    // kept in opponent/coach before they're ready, so leaving the page (or New game again) stops them
    const opp = opponent = new BrowserEngine();
    const co = coach = new BrowserEngine();
    await Promise.all([
      opp.init(style === 'human' ? {} : levelCfg.uciElo
        ? { UCI_LimitStrength: 'true', UCI_Elo: levelCfg.uciElo }
        : { 'Skill Level': levelCfg.skill }),
      co.init({}),
    ]);
    if (id !== gameId || left) { opp.quit(); co.quit(); return; } // another New game, or the page was left
    startFen = convert ? won.position.fen : undefined;
    chess = new Chess(startFen);
    record.length = 0;
    renderMoves();
    userColor = convert ? won.position.color : colorSel.value === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : colorSel.value;
    board.show(chess.fen(), { orientation: userColor });
    // the controls sit below the board on phones: bring the board back into view
    if (scroll) (clockCfg.base ? clockEl : board.el).scrollIntoView({ behavior: 'smooth', block: 'start' });
    setEval(0);
    if (userColor === chess.turn()) userTurn(); else engineTurn();
  }

  function userTurn(note = null) {
    if (over()) return;
    evalBefore = coach.search(chess.fen(), 'depth 14');
    board.show(chess.fen(), { movable: true, lastMove: lastUci() });
    say(h('p', convert && !record.length ? 'You\'re winning here. Your move: keep it that way.' : 'Your move.'), note);
    startClock();
  }

  function lastUci() {
    const m = chess.history({ verbose: true }).at(-1);
    return m ? m.from + m.to : undefined;
  }

  async function hint() {
    if (!evalBefore || chess.turn() !== userColor || finished) return;
    const { bestmove } = await evalBefore;
    if (bestmove) board.cg.setAutoShapes([{ orig: bestmove.slice(0, 2), brush: 'yellow' }]);
  }

  async function userMoved(uci, san) {
    const id = gameId;
    stopClock();
    if (flagged) return;
    const before = await evalBefore;
    const mover = chess.turn();
    const fenBefore = chess.fen();
    const moveNo = Number(fenBefore.split(' ')[5]);
    chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    say(h('p.muted', 'Coach is checking your move…'));
    const term = terminalCp(chess);
    const after = term == null ? await coach.search(chess.fen(), 'depth 14') : { cp: term, bestmove: null };
    const afterCp = after.cp;
    if (id !== gameId) return;
    setEval(afterCp);
    const toMover = (cp) => (mover === 'w' ? winPercent(cp) : 100 - winPercent(cp));
    const wb = toMover(before.cp);
    const wa = uci === before.bestmove ? Math.max(toMover(afterCp), wb) : toMover(afterCp);
    const cls = classify(Math.max(0, wb - wa));
    const hung = ERRORS.includes(cls) ? hangs(fenBefore, uci) : null; // a piece left to be taken, and it costs you
    const bestSan = before.bestmove ? new Chess(fenBefore).move({
      from: before.bestmove.slice(0, 2), to: before.bestmove.slice(2, 4), promotion: before.bestmove[4] }).san : null;
    const slowOpening = clockCfg.base && moveNo <= 10 && thinking > Math.max(15, clockCfg.base * 0.04)
      ? h('p.small', `⏱ You spent ${Math.round(thinking)}s on move ${moveNo}. Opening moves should be quick: follow the principles (centre, develop, castle) and save your time for later.`)
      : null;

    const mode = COACH[Number(coachSel.value)];
    if (mode.stop.includes(cls) || (mode.hang && hung)) {
      board.show(chess.fen(), { lastMove: uci });
      // the choice first, right under the board, then why
      const choice = h('div.row.feedback-slot',
          h('button.btn.primary', { onclick: () => { chess.undo(); setEval(before.cp); userTurn(); } }, 'Take it back'),
          h('button.btn', { onclick: () => { board.cg.setAutoShapes([arrow(before.bestmove, 'green')]); } }, 'Show best move'),
          h('button.btn', { onclick: () => commit() }, 'Play it anyway'));
      say(
        h(`div.prompt.cls.${cls}`, { style: 'white-space:normal' }, hung ? `✗ ${san} leaves your ${PIECE[hung.type]} on ${hung.square} to be taken` : `${SYMBOL[cls]} ${san} is ${cls === 'inaccuracy' ? 'an' : 'a'} ${cls}`),
        choice,
        h('p', consequence({ ...describe(fenBefore, uci), reply: describe(chess.fen(), after.bestmove), winAfter: wa }, wb)),
        h('p.small', hung ? 'Before every move: what can they take after it?' : 'Look again: what does your opponent threaten, and what can you take or check?'),
        clockCfg.base ? h('p.small.muted', 'Your clock is paused while you think about it.') : null);
      // the game can't go on until you choose: make sure the choice isn't under the tab bar
      choice.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    commit();

    function commit() {
      remaining += clockCfg.inc;
      drawClock();
      record.push({ san, color: mover, cls, seconds: thinking, moveNo, hung: !!hung });
      thinking = 0;
      renderMoves();
      const ahead = convert ? aheadNote(fenBefore, uci) : null;
      say(cls !== 'good' ? h('p', h(`span.cls.${cls}`, `${SYMBOL[cls]} ${cls}. `), bestSan ? `${bestSan} was better.` : '') : null,
        ahead ? h('p.small.ok', ahead) : null, slowOpening);
      engineTurn();
    }
  }

  async function engineTurn() {
    if (over()) return;
    const id = gameId;
    board.show(chess.fen(), { lastMove: lastUci() });
    let uci;
    let note = null;
    if (style === 'human') {
      const fen = chess.fen();
      const book = await api(`/sparring/book?fen=${encodeURIComponent(fen)}&elo=${levelCfg.elo}`).catch(() => null);
      const pick = pickBook(book);
      if (pick) {
        try {
          const m = new Chess(fen).move(pick.san);
          uci = m.from + m.to + (m.promotion ?? '');
          if (pick.source === 'own' && pick.entry.traps) {
            const l = pick.entry.last;
            note = h('p.small.cls.mistake', `⚠ ${l?.opponent ?? 'An opponent'} played ${m.san} against you${l ? ` on ${fmtDate(l.end_time)}` : ''}, and your answer was a mistake. Take a moment.`);
          } else if (pick.source === 'own') {
            note = h('p.small.muted', `📖 ${m.san}: an opponent played this against you before.`);
          }
        } catch { uci = null; }
        await new Promise((r) => setTimeout(r, 350));
      }
      if (!uci) uci = pickHuman(await opponent.searchMulti(fen, 'depth 9', 6), levelCfg.elo)?.uci;
    } else if (levelCfg.random && Math.random() < levelCfg.random) {
      const moves = chess.moves({ verbose: true });
      const m = moves[Math.floor(Math.random() * moves.length)];
      await new Promise((r) => setTimeout(r, 400)); // don't reply instantly
      uci = m.from + m.to + (m.promotion ?? '');
    } else {
      uci = (await opponent.search(chess.fen(), levelCfg.random != null ? 'depth 3' : 'movetime 700')).bestmove;
    }
    if (id !== gameId || !uci || finished) return;
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    record.push({ san: m.san, color: m.color, cls: null });
    renderMoves();
    userTurn(note);
  }

  function over() {
    if (!chess.isGameOver()) return false;
    const result = chess.isCheckmate() ? (chess.turn() === userColor ? 'loss' : 'win') : 'draw';
    gameOver(result, result === 'loss' ? 'Checkmate. You lost this one.' : result === 'win' ? 'Checkmate. You won!' : 'Draw.');
    return true;
  }

  function giveUp() {
    if (finished || !record.length) return;
    gameOver('loss', 'You gave up on this one.');
  }

  /** The end of a game: result, mistakes, where the clock went, and (converting) the next position. */
  async function gameOver(result, text) {
    if (finished) return;
    finished = true;
    gameId++;
    stopClock();
    board.show(chess.fen(), { lastMove: lastUci() });
    const mine = record.filter((r) => r.color === userColor);
    const errs = mine.filter((r) => ERRORS.includes(r.cls)).length;
    const hungCount = mine.filter((r) => r.hung).length;
    const clock = clockCfg.base && mine.length ? clockSummary(mine, { base: clockCfg.base, inc: clockCfg.inc, flagged }) : null;
    let next = null;
    if (convert) next = await api(`/convert/${won.position.id}`, { result }).catch(() => null);
    else api('/activity', { kind: 'play' }).catch(() => {}); // counts toward the streak (needs a player)
    say(
      h(`div.prompt${result === 'win' ? '.ok' : result === 'loss' ? '.cls.blunder' : ''}`, convert && result === 'win' ? '✓ Won it. That\'s the skill: when ahead, protect, trade, then finish.' : text),
      convert && result !== 'win' ? h('p', 'It slipped away again. Try it once more: protect everything first, then trade pieces.') : null,
      h('p.muted', `${errs} mistake(s) or blunder(s) played through · ${hungCount} piece${hungCount === 1 ? '' : 's'} left hanging.`),
      clock ? clockCard(clock) : null,
      h('div.row',
        convert
          ? [h('button.btn.primary', { onclick: () => start() }, result === 'win' ? 'Play it again' : 'Try again'),
            next?.position ? h('button.btn', { onclick: () => loadWon(won.position.id) }, 'Next won position') : null]
          : h('button.btn.primary', { onclick: () => start() }, 'Play again')),
      convert && next ? h('p.small.muted', `${next.won} of ${next.total} won positions converted.`) : null);
  }

  function clockCard(c) {
    return h('div.stack', { style: 'gap:6px' },
      h('p', { style: 'margin:0' }, h('strong', 'Your clock: '),
        `you used ${fmtClock(clockCfg.base + clockCfg.inc * c.moves - Math.max(0, remaining))}${flagged ? '' : ` and finished with ${fmtClock(Math.max(0, remaining))}`}, about ${Math.round(c.perMove)}s a move (a good average for this clock is about ${Math.round(c.target)}s).`),
      h('div.small', c.groups.map((g) => h('div', `${g.label}: ${Math.round(g.avg)}s a move (${g.moves})`))),
      c.longest.length ? h('div.small.muted', `Longest thinks: ${c.longest.map((m) => `${m.moveNo}. ${m.san} (${Math.round(m.seconds)}s)`).join(', ')}`) : null,
      c.advice.map((a) => h('p.small', { style: 'margin:0' }, a)));
  }

  // ---- won positions ----
  async function loadWon(skip = null) {
    won = await api(`/convert/next${skip ? `?skip=${skip}` : ''}`);
    if (!won.position) {
      mount(intro);
      say(h('p', 'No won positions yet.'), h('p.small.muted', 'They come from your analysed games: moments where you were clearly winning and it slipped away. Import and analyse more games in Setup.'));
      return;
    }
    const p = won.position;
    const opp = p.color === 'w' ? p.black : p.white;
    mount(intro, h('div.card.stack',
      h('p', { style: 'margin:0' }, `From your ${p.time_class} game against ${opp} (${fmtDate(p.end_time)}), move ${Math.floor(p.ply / 2) + 1}. ${p.win_before >= 97 ? 'You had a completely winning position' : `You had ${Math.round(p.win_before)}% winning chances`} here, and it slipped away. Play it out against Stockfish and win it this time.`),
      h('p.small.muted', { style: 'margin:0' }, `${won.won} of ${won.total} won positions converted${p.tries ? ` · this one: ${p.wins} win${p.wins === 1 ? '' : 's'} in ${p.tries} tr${p.tries === 1 ? 'y' : 'ies'}` : ''}.`)));
    start({ scroll: skip != null }); // first visit: read where the position comes from before the board
  }
  if (convert) loadWon();

  return () => { left = true; gameId++; finished = true; clearInterval(ticker); opponent?.quit(); coach?.quit(); };
}
