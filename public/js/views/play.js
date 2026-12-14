// Play Stockfish at a chosen strength while a full-strength coach watches your moves (and your clock).
// With ?convert=1, play out positions from your own games where you were winning, until you win them.
import { api } from '../api.js';
import * as dom from '../dom.js';
import { h, mount, fmtDate, SYMBOL } from '../dom.js';
import { createBoard, arrow, Chess } from '../board.js';
import { winPercent, classify } from '../eval.js';
import { BrowserEngine } from '../engine.js';
import { describe, consequence } from '../explain.js';
import { losesPiece, aheadNote, material, whyItWorks, PIECE } from '../why.js';
import { clockSummary, fmtClock } from '../clock.js';
import { humanMove, pickBook } from '../human.js';
import { getPref, setPref } from '../prefs.js';
import { cue } from '../feedback.js';
import { MISTAKES as ERRORS, positionKey, knownIndex, takebackPlies, restoreSettings, reviewTargets, scoreGuesses, moveLabel } from '../playlog.js';

// The weakest levels slip this often (`random`): "like a person" plays a natural-looking beginner move
// (a capture, a check, moving an attacked piece) that often hangs something; "Stockfish, weakened" plays
// a random move. Either way beginners face an opponent that really does hang pieces. Below 1400 the ratings are rough guides; from 1400 up they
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
const COACH = [
  { label: 'Off', short: 'No coach', stop: [] },
  { label: 'Pieces left hanging', short: 'Coach on hanging pieces', stop: [], hang: true },
  { label: 'Blunders only', short: 'Coach on blunders', stop: ['blunder'], hang: true },
  { label: 'Mistakes and blunders', short: 'Coach on mistakes', stop: ERRORS, hang: true },
  { label: 'Every inaccuracy', short: 'Coach on every slip', stop: ['inaccuracy', ...ERRORS], hang: true },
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
const COLOR_LABEL = { w: 'White', b: 'Black', r: 'Random colour' };
const STYLE_LABEL = { human: 'Like a person', engine: 'Stockfish' };

function terminalCp(chess) {
  if (chess.isCheckmate()) return chess.turn() === 'w' ? -10000 : 10000;
  if (chess.isDraw() || chess.isStalemate()) return 0;
  return null;
}

/** Why a finished game is drawn, in words; `me` is the user's colour. */
function drawText(chess, me) {
  const lead = material(chess, me) - material(chess, me === 'w' ? 'b' : 'w');
  if (chess.isStalemate()) {
    return chess.turn() !== me && lead >= 2
      ? 'Stalemate! You were ahead, but their king has no legal move and isn\'t in check, so it\'s a draw. Always leave the king a square until you can mate.'
      : 'Draw by stalemate: the king has no legal move but isn\'t in check, so it\'s a draw.';
  }
  if (chess.isInsufficientMaterial()) return 'Draw: neither side has enough pieces left to checkmate.';
  if (chess.isThreefoldRepetition()) {
    return `Draw by threefold repetition: the same position came up three times.${lead >= 2 ? ' When you\'re ahead, play a different move instead of repeating.' : ''}`;
  }
  if (chess.isDrawByFiftyMoves()) return 'Draw by the 50-move rule: 50 moves each without a capture or a pawn move.';
  return 'Draw.';
}

const toUci = (m) => m.from + m.to + (m.promotion ?? '');
const play = (chess, uci) => chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });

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
  let endedBy = null; // 'board' (mate or draw), 'time', 'resign'
  let phase = 'idle'; // idle | loading | playing | over | review
  let checking = false; // the coach is looking at the move just played
  let pendingTakeBack = null; // the coach stopped a move: taking it back
  let practice = false; // a move was taken back with the clock on
  let known = new Map(); // positionKey -> { played_san, puzzle_id }: where you blundered before
  let lastFeedback = null; // what the coach said about your last move: stays up until your next one
  let stops = 0; // times the coach stopped a move this game
  let lastResult = null; // 'win' | 'loss' | 'draw'
  let next = null; // converting: the server's answer to a result ({ position, won, total })
  let rv = null; // the review: { fens, targets, flags, sel, stage: 'guess' | 'show', score, k }
  let resignArmed = null; // a first tap on Resign: a second one within 3 s resigns
  let left = false; // this page has been left
  // { san, color, cls, seconds, moveNo, hung, and for your moves: fenBefore, uci, best, bestSan, wb, wa, reply }
  const record = [];

  // Your usual time control is the default: practise the way you play.
  const CLOCKS = CLOCK_CHOICES.map((c) => ({ ...c }));
  const usual = state?.usualClock;
  let usualIndex = usual ? CLOCKS.findIndex((c) => c.base === usual.base && c.inc === usual.inc) : -1;
  if (usual && usualIndex < 0) usualIndex = CLOCKS.push({ label: clockLabel(usual), base: usual.base, inc: usual.inc }) - 1;
  const shortClock = (c) => c.label;
  if (usualIndex >= 0) CLOCKS[usualIndex].usual = true;

  // last time's settings (normal games only; converting has its own sturdier defaults)
  const saved = convert ? restoreSettings(null, {}) : restoreSettings(getPref('play'), { levels: LEVELS, clocks: CLOCKS, coachCount: COACH.length });
  // when converting a won position, a sturdier defender than your usual opponent
  const startLevel = convert ? Math.max(defaultLevel(state?.rating), LEVELS.findIndex((l) => l.elo === 800))
    : saved.level ?? defaultLevel(state?.rating);
  // a link that asks for your usual clock ("A game with your clock") wins over last time's choice
  const askUsual = params?.get('clock') === 'usual' && usualIndex >= 0;
  const clockDefault = convert ? 0 : askUsual ? usualIndex : saved.clock ?? (usualIndex >= 0 ? usualIndex : 0);
  let levelCfg = LEVELS[startLevel];

  // clock: only the player's time runs (the engine moves instantly); paused while the coach talks
  let clockCfg = CLOCKS[clockDefault];
  let remaining = 0;
  let turnStarted = null;
  let ticker = null;
  let flagged = false;
  let thinking = 0; // seconds spent on the move being made (across take-backs)

  const level = h('select', LEVELS.map((l, i) => h('option', { value: i, selected: i === startLevel }, l.label)));
  const clockSel = h('select', CLOCKS.map((c, i) => h('option', { value: i, selected: i === clockDefault }, `${c.label}${c.usual ? ' (your usual)' : ''}`)));
  const colorSel = h('select', ['w', 'b', 'r'].map((c) => h('option', { value: c, selected: c === (saved.color ?? 'w') }, c === 'r' ? 'Random' : COLOR_LABEL[c])));
  const styleSel = h('select',
    h('option', { value: 'human', selected: (saved.style ?? 'human') === 'human' }, 'Like a person at this level'),
    h('option', { value: 'engine', selected: saved.style === 'engine' }, 'Stockfish, weakened'));
  let style = 'human';
  const coachDefault = convert ? 1 : saved.coach ?? COACH_DEFAULT;
  const coachSel = h('select', COACH.map((c, i) => h('option', { value: i, selected: i === coachDefault }, c.label)));

  const status = h('div.card.stack.play-coach', { hidden: true });
  const intro = h('div');
  const clockEl = h('div.clock', { hidden: true });
  const moveList = h('div.line');
  const movesCard = h('div.card.play-moves', { hidden: true }, moveList);
  const reviewCard = h('div.card.stack.play-review', { hidden: true });
  const actions = h('div.action-bar.play-actions', { hidden: true });
  const evalBar = h('div', { style: 'width:50%' });
  const board = createBoard({ onMove: (uci, san) => userMoved(uci, san), askPromotion: true });

  // ---- the start card: one line of settings, a big Start, the rest folded away ----
  const summary = h('p.play-summary');
  const goBtn = h('button.btn.primary.play-go', { type: 'button', onclick: () => start() }, convert ? 'Restart this position' : 'Start');
  const startCard = h('div.card.stack.play-start',
    summary,
    goBtn,
    h('details.play-change',
      h('summary', 'Change'),
      h('div.stack', { style: 'gap:10px;margin-top:10px' },
        h('label.field', 'Opponent', level),
        convert ? null : h('label.field', 'You play', colorSel),
        convert ? null : h('label.field', 'Your clock', clockSel),
        h('label.field', 'Opponent plays', styleSel),
        h('label.field', 'Coach stops me before', coachSel))),
    h('details.play-explain',
      h('summary', 'What do these mean?'),
      h('div.stack', { style: 'gap:6px;margin-top:8px' },
        h('p.small', 'The coach stops you before mistakes so you can find something better. Pick how picky it is: only pieces left hanging, only blunders, or every slip.'),
        h('p.small', 'Like a person: in the opening it plays what your own opponents played against you (especially moves that caught you out) and what players at this level play; after that, human-sized mistakes instead of random ones.'),
        state?.rating && !convert && saved.level == null ? h('p.small.muted', `Opponent preset to a little above your rating (${state.rating}).`) : null,
        convert ? null : h('p.small.muted', usualIndex >= 0
          ? 'Your clock is preset to the time control you play most. Aim to finish with time left; opening moves should take seconds, not minutes.'
          : 'Losing on time? Play with a clock here and aim to finish with time left. Your opening moves should take seconds, not minutes.'),
        convert ? null : h('p.small.muted', 'Undo takes back your last move. With a clock on, the game then counts as practice.'))));

  function settingsSummary() {
    const l = LEVELS[Number(level.value)];
    const opp = l.label.split(' — ')[0];
    const coachShort = COACH[Number(coachSel.value)].short;
    return convert ? [opp, coachShort].join(' · ')
      : [opp, COLOR_LABEL[colorSel.value], shortClock(CLOCKS[Number(clockSel.value)]), STYLE_LABEL[styleSel.value], coachShort].join(' · ');
  }
  function settingsChanged() {
    summary.textContent = settingsSummary();
    if (convert) return;
    setPref('play', {
      level: LEVELS[Number(level.value)].elo, color: colorSel.value,
      clock: { base: CLOCKS[Number(clockSel.value)].base, inc: CLOCKS[Number(clockSel.value)].inc },
      style: styleSel.value, coach: Number(coachSel.value),
    });
  }
  for (const sel of [level, clockSel, colorSel, styleSel, coachSel]) sel.addEventListener('change', settingsChanged);
  summary.textContent = settingsSummary();

  const root = h('div.stack.play-view',
    h('div.row.play-head', { style: 'justify-content:space-between;align-items:center' },
      h('h1', { style: 'margin:0' }, convert ? 'Win your won positions' : 'Play with a coach'),
      convert ? h('a.btn', { href: '#/play' }, 'Normal game') : h('a.btn', { href: '#/play?convert=1' }, 'Win your won positions')),
    intro,
    h('div.board-layout',
      h('div.stack', clockEl, board.el, h('div.bar-eval', { title: 'Coach evaluation (White share)' }, evalBar)),
      h('div.side',
        status,
        startCard,
        reviewCard,
        movesCard,
        convert ? h('div.card.stack',
          h('h3', 'How to win when you\'re ahead'),
          h('ol.small', { style: 'margin:0;padding-left:20px' },
            h('li', 'Before every move, check what they can take. Ahead, the only way to lose is to give it back.'),
            h('li', 'Trade pieces (not pawns): fewer pieces, fewer tricks.'),
            h('li', 'Bring every piece into the game, then go after their king or push a pawn to queen.'),
            h('li', 'No hurry: a safe move is better than a brilliant-looking one.'))) : null)),
    actions);
  mount(main, root);
  board.show(chess.fen());
  setPhase(convert ? 'loading' : 'idle');
  if (convert) say(h('p.muted', 'Loading your won positions…'));

  function say(...children) { mount(status, children); }
  function setEval(cp) { evalBar.style.width = `${winPercent(cp)}%`; }
  const startPly = () => { const [, turn, , , , full] = (startFen ?? new Chess().fen()).split(' '); return (Number(full) - 1) * 2 + (turn === 'b' ? 1 : 0); };
  function renderMoves() {
    const first = startPly();
    mount(moveList, record.map((m, i) => [
      (first + i) % 2 === 0 || i === 0 ? h('span.num', moveLabel(i, first)) : null,
      h('span', { style: 'padding:3px 4px' }, m.san, m.cls && SYMBOL[m.cls] ? h(`span.sym.cls.${m.cls}`, SYMBOL[m.cls]) : null)]));
    movesCard.hidden = !record.length || phase === 'review' || phase === 'idle';
    moveList.scrollTop = moveList.scrollHeight; // the newest move in view
  }

  /** Which parts show: the start card before and after a game, only the game while it's on. */
  function setPhase(p) {
    phase = p;
    root.dataset.phase = p;
    startCard.hidden = !['idle', 'over'].includes(p);
    goBtn.hidden = p === 'over'; // after a game, New game sits in the bar
    status.hidden = p === 'idle' || p === 'review';
    reviewCard.hidden = p !== 'review';
    movesCard.hidden = !record.length || p === 'review' || p === 'idle';
    renderActions();
  }

  // ---- the game buttons, in a bar at the bottom ----
  function canUndo() {
    if (convert || checking || flagged) return false;
    if (pendingTakeBack) return true;
    if (phase !== 'playing' && !(phase === 'over' && endedBy === 'board' && lastResult !== 'win')) return false;
    return takebackPlies(chess.history({ verbose: true }).map((m) => m.color), userColor) > 0;
  }
  function renderActions() {
    const btn = (label, onclick, { primary = false, disabled = false, title = null } = {}) =>
      h(`button.btn${primary ? '.primary' : ''}`, { type: 'button', onclick, disabled, title }, label);
    let buttons = [];
    if (phase === 'playing') {
      buttons = [
        btn('Hint', hint, { title: 'Hint (h)', disabled: finished }),
        convert ? null : btn('Undo', undo, { title: 'Take back your last move (u)', disabled: !canUndo() }),
        btn(resignArmed ? 'Sure? Tap again' : convert ? 'Give up' : 'Resign', resign, { disabled: !record.length }),
      ];
    } else if (phase === 'over') {
      const mine = record.some((r) => r.color === userColor);
      buttons = [
        mine ? btn('Review this game', openReview, { primary: true }) : null,
        canUndo() ? btn('Undo', undo, { title: 'Take back your last move (u)' }) : null,
        convert
          ? [btn('Try again', () => start(), { title: 'n' }), next?.position ? btn('Next won position', () => loadWon(won.position.id)) : null]
          : btn('New game', () => start(), { primary: !mine, title: 'New game (n)' }),
      ];
    } else if (phase === 'review' && rv?.stage === 'show' && rv.targets.length) {
      buttons = [
        btn('◀ Back', () => showTarget(rv.k - 1), { disabled: rv.k === 0 }),
        btn('Next ▶', () => showTarget(rv.k + 1), { disabled: rv.k >= rv.targets.length - 1, primary: true }),
        btn('Done', closeReview),
      ];
    } else if (phase === 'review') {
      buttons = [btn('Done', closeReview)];
    }
    buttons = buttons.flat().filter(Boolean);
    mount(actions, buttons);
    actions.hidden = !buttons.length;
  }

  // ---- clock ----
  const timeLeft = () => remaining - (turnStarted ? (performance.now() - turnStarted) / 1000 : 0);
  function drawClock() {
    if (!clockCfg.base) return;
    const t = timeLeft();
    clockEl.textContent = `⏱ ${fmtClock(t)}${practice ? ' · practice' : ''}`;
    clockEl.classList.toggle('low', t < clockCfg.base * 0.1);
    if (t <= 0 && !flagged) {
      flagged = true;
      stopClock();
      gameOver('loss', 'Time\'s up: you lost on time.', 'time');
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

  async function start({ scroll = true } = {}) {
    if (convert && !won?.position) return;
    const id = ++gameId;
    finished = false;
    endedBy = null;
    practice = false;
    stops = 0;
    pendingTakeBack = null;
    checking = false;
    lastFeedback = null;
    rv = null;
    stopClock();
    opponent?.quit(); coach?.quit();
    levelCfg = LEVELS[Number(level.value)];
    clockCfg = CLOCKS[Number(clockSel.value)];
    remaining = clockCfg.base;
    thinking = 0;
    flagged = false;
    clockEl.hidden = !clockCfg.base;
    drawClock();
    record.length = 0;
    renderMoves();
    setPhase('loading');
    say(h('p.muted', 'Loading engines…'));
    style = styleSel.value;
    // kept in opponent/coach before they're ready, so leaving the page (or New game again) stops them
    const opp = opponent = new BrowserEngine();
    const co = coach = new BrowserEngine();
    const [, , knownRows] = await Promise.all([
      opp.init(style === 'human' ? {} : levelCfg.uciElo
        ? { UCI_LimitStrength: 'true', UCI_Elo: levelCfg.uciElo }
        : { 'Skill Level': levelCfg.skill }),
      co.init({}),
      api('/play/known-positions').catch(() => []), // positions you blundered in before
    ]);
    if (id !== gameId || left) { opp.quit(); co.quit(); return; } // another New game, or the page was left
    known = knownIndex(knownRows);
    startFen = convert ? won.position.fen : undefined;
    chess = new Chess(startFen);
    userColor = convert ? won.position.color : colorSel.value === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : colorSel.value;
    board.show(chess.fen(), { orientation: userColor });
    setPhase('playing');
    // the controls sit below the board on phones: bring the board back into view
    if (scroll) (clockCfg.base ? clockEl : board.el).scrollIntoView({ behavior: 'smooth', block: 'start' });
    setEval(0);
    if (userColor === chess.turn()) userTurn(); else engineTurn();
  }

  /** Have you blundered in this exact position before? */
  const seenBefore = () => known.get(positionKey(chess.fen())) ?? null;

  function userTurn(note = null) {
    if (over()) return;
    pendingTakeBack = null;
    checking = false;
    evalBefore = coach.search(chess.fen(), 'depth 14');
    board.show(chess.fen(), { movable: true, lastMove: lastUci() });
    const seen = seenBefore();
    say(h('p', convert && !record.length ? 'You\'re winning here. Your move: keep it that way.' : 'Your move.'),
      seen ? h('p.prompt.cls.mistake.play-known', { style: 'white-space:normal' }, `You've been here before — last time you played ${seen.played_san}. Think twice.`) : null,
      lastFeedback, note);
    renderActions();
    startClock();
  }

  function lastUci() {
    const m = chess.history({ verbose: true }).at(-1);
    return m ? m.from + m.to : undefined;
  }

  async function hint() {
    if (!evalBefore || chess.turn() !== userColor || finished || phase !== 'playing') return;
    const { bestmove } = await evalBefore;
    if (bestmove) board.cg.setAutoShapes([{ orig: bestmove.slice(0, 2), brush: 'yellow' }]);
  }

  /** Take back your last move (and the reply to it), in a casual game. */
  function undo() {
    if (!canUndo()) return;
    if (pendingTakeBack) { pendingTakeBack(); return; }
    const n = takebackPlies(chess.history({ verbose: true }).map((m) => m.color), userColor);
    if (!n) return;
    stopClock();
    thinking = 0;
    if (clockCfg.base) practice = true;
    gameId++; // the opponent may be thinking: drop its reply
    finished = false;
    endedBy = null;
    for (let i = 0; i < n; i++) { chess.undo(); record.pop(); }
    lastFeedback = null; // it was about the move that's gone
    board.cg?.setAutoShapes([]);
    renderMoves();
    setPhase('playing');
    drawClock();
    userTurn(h('p.small.muted', practice
      ? 'Took it back. With the clock on, this game now counts as practice.'
      : 'Took it back. Try another move.'));
    const id = gameId;
    evalBefore.then((r) => { if (id === gameId) setEval(r.cp); });
  }

  async function userMoved(uci, san) {
    const id = gameId;
    stopClock();
    if (flagged) return;
    checking = true;
    lastFeedback = null;
    renderActions();
    say(h('p.muted', 'Coach is checking your move…')); // at once: on a slow phone the analysis takes a while
    const before = await evalBefore;
    if (id !== gameId) return;
    const mover = chess.turn();
    const fenBefore = chess.fen();
    const moveNo = Number(fenBefore.split(' ')[5]);
    const seen = seenBefore();
    play(chess, uci);
    const term = terminalCp(chess);
    const after = term == null ? await coach.search(chess.fen(), 'depth 14') : { cp: term, bestmove: null };
    const afterCp = after.cp;
    if (id !== gameId) return;
    setEval(afterCp);
    const toMover = (cp) => (mover === 'w' ? winPercent(cp) : 100 - winPercent(cp));
    const wb = toMover(before.cp);
    const wa = uci === before.bestmove ? Math.max(toMover(afterCp), wb) : toMover(afterCp);
    const cls = classify(Math.max(0, wb - wa));
    const hung = ERRORS.includes(cls) ? losesPiece(fenBefore, uci) : null; // a piece left to be taken, and it costs you
    const bestSan = before.bestmove ? describe(fenBefore, before.bestmove)?.san ?? null : null;
    const again = seen && seen.played_san === san && cls !== 'good'
      ? h('p.small.cls.mistake', `That's the same move you played last time (${san}).`) : null;
    const slowOpening = clockCfg.base && moveNo <= 10 && thinking > Math.max(15, clockCfg.base * 0.04)
      ? h('p.small', `⏱ You spent ${Math.round(thinking)}s on move ${moveNo}. Opening moves should be quick: follow the principles (centre, develop, castle) and save your time for later.`)
      : null;

    const mode = COACH[Number(coachSel.value)];
    if (mode.stop.includes(cls) || (mode.hang && hung)) {
      stops++;
      checking = false;
      cue('wrong');
      board.show(chess.fen(), { lastMove: uci });
      pendingTakeBack = () => { pendingTakeBack = null; chess.undo(); setEval(before.cp); userTurn(); };
      // the choice first, right under the board, then why
      const choice = h('div.row.feedback-slot',
          h('button.btn.primary', { onclick: () => pendingTakeBack?.() }, 'Take it back'),
          h('button.btn', { onclick: () => { board.cg.setAutoShapes([arrow(before.bestmove, 'green')]); } }, 'Show best move'),
          h('button.btn', { onclick: () => commit() }, 'Play it anyway'));
      say(
        h(`div.prompt.cls.${cls}`, { style: 'white-space:normal' }, hung ? `✗ ${san} leaves your ${PIECE[hung.type]} on ${hung.square} to be taken` : `${SYMBOL[cls]} ${san} is ${cls === 'inaccuracy' ? 'an' : 'a'} ${cls}`),
        choice,
        again,
        h('p', consequence({ ...describe(fenBefore, uci), reply: describe(chess.fen(), after.bestmove), winAfter: wa }, wb)),
        h('p.small', hung ? 'Before every move: what can they take after it?' : 'Look again: what does your opponent threaten, and what can you take or check?'),
        clockCfg.base ? h('p.small.muted', 'Your clock is paused while you think about it.') : null);
      renderActions();
      // the game can't go on until you choose: make sure the choice isn't under the tab bar
      choice.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    commit();

    function commit() {
      pendingTakeBack = null;
      checking = false;
      remaining += clockCfg.inc;
      drawClock();
      record.push({ san, color: mover, cls, seconds: thinking, moveNo, hung: !!hung,
        fenBefore, uci, best: before.bestmove, bestSan, wb, wa, reply: after.bestmove });
      thinking = 0;
      renderMoves();
      const ahead = convert ? aheadNote(fenBefore, uci) : null;
      const said = [cls !== 'good' ? h('p.small', h(`span.cls.${cls}`, `${SYMBOL[cls]} ${san}: ${cls}. `), bestSan ? `${bestSan} was better.` : '') : null,
        again, ahead ? h('p.small.ok', ahead) : null, slowOpening].filter(Boolean);
      lastFeedback = said.length ? h('div.stack', { style: 'gap:4px' }, said) : null;
      say(h('p.muted', 'Opponent is thinking…'), lastFeedback);
      engineTurn();
    }
  }

  async function engineTurn() {
    if (over()) return;
    const id = gameId;
    board.show(chess.fen(), { lastMove: lastUci() });
    renderActions();
    let uci;
    let note = null;
    if (style === 'human') {
      const fen = chess.fen();
      const book = await api(`/sparring/book?fen=${encodeURIComponent(fen)}&elo=${levelCfg.elo}`).catch(() => null);
      const pick = pickBook(book);
      if (pick) {
        try {
          const m = new Chess(fen).move(pick.san);
          uci = toUci(m);
          if (pick.source === 'own' && pick.entry.traps) {
            const l = pick.entry.last;
            note = h('p.small.cls.mistake', `⚠ ${l?.opponent ?? 'An opponent'} played ${m.san} against you${l ? ` on ${fmtDate(l.end_time)}` : ''}, and your answer was a mistake. Take a moment.`);
          } else if (pick.source === 'own') {
            note = h('p.small.muted', `📖 ${m.san}: an opponent played this against you before.`);
          }
        } catch { uci = null; }
        await new Promise((r) => setTimeout(r, 350));
      }
      if (!uci && id === gameId) uci = humanMove(fen, await opponent.searchMulti(fen, 'depth 9', 6), levelCfg)?.uci;
    } else if (levelCfg.random && Math.random() < levelCfg.random) {
      const moves = chess.moves({ verbose: true });
      const m = moves[Math.floor(Math.random() * moves.length)];
      await new Promise((r) => setTimeout(r, 400)); // don't reply instantly
      uci = toUci(m);
    } else {
      uci = (await opponent.search(chess.fen(), levelCfg.random != null ? 'depth 3' : 'movetime 700')).bestmove;
    }
    if (id !== gameId || !uci || finished) return;
    const m = play(chess, uci);
    record.push({ san: m.san, color: m.color, cls: null, uci });
    renderMoves();
    userTurn(note);
  }

  function over() {
    if (!chess.isGameOver()) return false;
    const result = chess.isCheckmate() ? (chess.turn() === userColor ? 'loss' : 'win') : 'draw';
    gameOver(result, result === 'loss' ? 'Checkmate. You lost this one.' : result === 'win' ? 'Checkmate. You won!' : drawText(chess, userColor), 'board');
    return true;
  }

  function resign() {
    if (finished || !record.length) return;
    if (!resignArmed) { // two taps, so a slip of the thumb doesn't end the game
      resignArmed = setTimeout(() => { resignArmed = null; renderActions(); }, 3000);
      renderActions();
      return;
    }
    clearTimeout(resignArmed);
    resignArmed = null;
    gameOver('loss', convert ? 'You gave up on this one.' : 'You resigned.', 'resign');
  }

  /** The end of a game: result, mistakes, where the clock went, and (converting) the next position. */
  async function gameOver(result, text, how) {
    if (finished) return;
    finished = true;
    endedBy = how;
    lastResult = result;
    checking = false;
    pendingTakeBack = null;
    gameId++;
    stopClock();
    cue('end');
    board.show(chess.fen(), { lastMove: lastUci() });
    const mine = record.filter((r) => r.color === userColor);
    const errs = mine.filter((r) => ERRORS.includes(r.cls)).length;
    const hungCount = mine.filter((r) => r.hung).length;
    const clock = clockCfg.base && mine.length ? clockSummary(mine, { base: clockCfg.base, inc: clockCfg.inc, flagged }) : null;
    next = null;
    setPhase('over');
    if (convert) {
      // a converting result counts once: a take-back can't reopen it (Undo is off here)
      const over = gameId; // Try again starts a new game: this reply mustn't write over it
      next = await api(`/convert/${won.position.id}`, { result }).catch(() => null);
      if (left || over !== gameId) return;
      renderActions();
    } else api('/activity', { kind: 'play' }).catch(() => {}); // counts toward the streak (needs a player)
    say(
      h(`div.prompt${result === 'win' ? '.ok' : result === 'loss' ? '.cls.blunder' : ''}`, { style: 'white-space:normal' }, convert && result === 'win' ? '✓ Won it. That\'s the skill: when ahead, protect, trade, then finish.' : text),
      convert && result !== 'win' ? h('p', 'It slipped away again. Try it once more: protect everything first, then trade pieces.') : null,
      h('p.muted', `${errs} mistake(s) or blunder(s) played through · ${hungCount} piece${hungCount === 1 ? '' : 's'} left hanging${stops ? ` · the coach stopped you ${stops} time${stops === 1 ? '' : 's'}` : ''}.`),
      mine.length ? h('p.small', 'Tap ', h('strong', 'Review this game'), ' to find your mistakes yourself first, then see what was better.') : null,
      practice && clockCfg.base ? h('p.small.muted', 'Practice game: you took a move back, so the clock doesn\'t tell the whole story.') : null,
      clock ? clockCard(clock) : null,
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

  // ---- review this game: find your mistakes first, then see what was better ----
  function openReview() {
    const fens = [startFen ?? new Chess().fen()];
    const c = new Chess(fens[0]);
    for (const r of record) { play(c, r.uci); fens.push(c.fen()); }
    rv = { fens, targets: reviewTargets(record, userColor), flags: new Set(), sel: null, stage: 'guess', score: null, k: 0 };
    setPhase('review');
    board.show(fens.at(-1), { lastMove: lastUci() });
    renderReview();
    reviewCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
  function closeReview() {
    rv = null;
    board.cg?.setAutoShapes([]);
    board.show(chess.fen(), { lastMove: lastUci() });
    setPhase('over');
  }
  function showPosition(i) { // the position after move i
    rv.sel = i;
    board.show(rv.fens[i + 1], { lastMove: record[i].uci.slice(0, 4) });
  }
  function reviewMoves(onPick) {
    const first = startPly();
    return h('div.line.play-review-moves', record.map((r, i) => {
      const mine = r.color === userColor;
      const flag = rv.flags.has(i);
      return [(first + i) % 2 === 0 || i === 0 ? h('span.num', moveLabel(i, first)) : null,
        h(`button${mine ? '.mine' : ''}${rv.sel === i ? '.current' : ''}${flag ? '.flagged' : ''}`, { type: 'button', onclick: () => onPick(i) },
          r.san, flag ? ' 🚩' : '')];
    }));
  }
  function renderReview() {
    if (rv.stage === 'guess') {
      const flags = [...rv.flags].sort((a, b) => a - b);
      mount(reviewCard,
        h('p', { style: 'margin:0' }, h('strong', 'Find your mistakes first. '),
          'Tap your own moves where you think you went wrong (tap again to unflag). The coach\'s verdict stays hidden until you check.'),
        reviewMoves((i) => {
          showPosition(i);
          if (record[i].color === userColor) { if (rv.flags.has(i)) rv.flags.delete(i); else rv.flags.add(i); }
          renderReview();
        }),
        h('p.small.muted', { style: 'margin:0' }, flags.length ? `Your flags: ${flags.map((i) => `${moveLabel(i, startPly())} ${record[i].san}`).join(', ')}` : 'No flags yet.'),
        h('div.row',
          h('button.btn.primary', { type: 'button', onclick: checkGuesses }, flags.length ? 'Check my answers' : 'I found no mistakes: check'),
          h('button.btn', { type: 'button', onclick: () => { rv.flags.clear(); checkGuesses(); } }, 'Just show me')));
      renderActions();
      return;
    }
    showTarget(rv.k);
  }
  function checkGuesses() {
    rv.score = scoreGuesses(rv.flags, record, userColor);
    rv.stage = 'show';
    rv.k = 0;
    renderReview();
  }
  const label = (i) => `${moveLabel(i, startPly())} ${record[i].san}`;
  function scoreLine() {
    const { found, missed, near, extra } = rv.score;
    const total = rv.targets.length;
    if (!total) return h('p', { style: 'margin:0' }, h('strong', 'No mistakes or blunders this game. '), extra.length || near.length ? 'The moves you flagged were fine.' : 'Clean game!');
    const guessed = rv.flags.size > 0;
    return h('div.stack', { style: 'gap:4px' },
      guessed ? h('p', { style: 'margin:0' }, h('strong', `You found ${found.length} of ${total}.`), missed.length ? ` Missed: ${missed.map(label).join(', ')}.` : ' All of them!')
        : h('p', { style: 'margin:0' }, h('strong', `${total} move${total === 1 ? '' : 's'} to look at.`)),
      near.length ? h('p.small.muted', { style: 'margin:0' }, `Close: ${near.map(label).join(', ')} (only an inaccuracy).`) : null,
      extra.length ? h('p.small.muted', { style: 'margin:0' }, `Fine after all: ${extra.map(label).join(', ')}.`) : null);
  }
  function showTarget(k) {
    if (!rv) return;
    const total = rv.targets.length;
    if (!total) {
      mount(reviewCard, scoreLine(), h('button.btn', { type: 'button', style: 'align-self:flex-start', onclick: () => { rv.stage = 'guess'; renderReview(); } }, 'Back to the moves'));
      renderActions();
      return;
    }
    rv.k = Math.max(0, Math.min(total - 1, k));
    const i = rv.targets[rv.k];
    const r = record[i];
    rv.sel = i;
    const found = rv.score.found.includes(i);
    const shapes = [arrow(r.uci, 'red'), r.best && r.best !== r.uci ? arrow(r.best, 'green') : null].filter(Boolean);
    board.show(r.fenBefore, { shapes });
    const why = h('div.stack.small', { style: 'gap:4px' }, r.best ? h('p.muted', { style: 'margin:0' }, 'Working out why…') : null);
    mount(reviewCard,
      scoreLine(),
      h('div.row', { style: 'align-items:baseline' },
        h('strong', `${rv.k + 1} of ${total} · ${label(i)}`),
        h(`span.cls.${r.cls}`, `${SYMBOL[r.cls] ?? ''} ${r.cls}`),
        rv.flags.size ? h(`span.badge${found ? '.ok' : ''}`, found ? 'you found it' : 'you missed it') : null),
      r.hung ? h('p', `${r.san} left a piece to be taken.`) : null,
      r.bestSan ? h('p', 'Better was ', h('strong', r.bestSan), ' (green arrow). Red: what you played.') : null,
      h('p', consequence({ ...describe(r.fenBefore, r.uci), reply: r.reply ? describe(rv.fens[i + 1], r.reply) : null, winAfter: r.wa }, r.wb)),
      why);
    renderActions();
    if (r.best) explainBest(r, why);
  }
  /** Why the better move works, from a short line the coach plays out (worked out once, when first shown). */
  async function explainBest(r, el) {
    const showing = () => !left && rv && record[rv.targets[rv.k]] === r;
    // one search per mistake, however often you step back to it; it stops when you move on, so the
    // engine isn't left working through searches nobody will read
    if (!r.line && !r.lineRun) {
      r.lineRun = (async () => {
        const line = [r.best];
        let done = true;
        try {
          const c = new Chess(r.fenBefore);
          play(c, r.best);
          for (let n = 0; n < 5 && !c.isGameOver() && coach; n++) {
            if (!showing()) { done = false; break; }
            const { bestmove } = await coach.search(c.fen(), 'depth 10');
            if (!bestmove) break;
            line.push(bestmove);
            play(c, bestmove);
          }
        } catch { /* the coach is gone (a new game): explain from the first move alone */ }
        if (done) r.line = line;
        r.lineRun = null;
        return line;
      })();
    }
    const line = r.line ?? await r.lineRun;
    if (!showing()) return; // moved on meanwhile
    if (!r.line) r.line = line;
    const reasons = whyItWorks(r.fenBefore, r.line, { maxPlies: 6 });
    mount(el, reasons.length ? reasons.map((t) => h('p', { style: 'margin:0' }, t))
      : h('p.muted', { style: 'margin:0' }, `Compare the arrows: what does ${r.bestSan ?? 'the green move'} stop or allow that ${r.san} doesn't? Check their checks and captures after each.`));
  }

  // ---- keys on a desktop: h hint, u undo, n new game ----
  dom.registerShortcuts?.('play', [
    { key: 'h', label: 'Hint' },
    ...(convert ? [] : [{ key: 'u', label: 'Undo: take back your last move' }]),
    { key: 'n', label: convert ? 'Restart this position' : 'New game' },
    { key: '← →', label: 'Step through the review' },
  ]);
  const onKey = (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input,select,textarea')) return;
    const k = e.key.toLowerCase();
    if (k === 'h') hint();
    else if (k === 'u') undo();
    else if (k === 'n') {
      if (phase === 'loading' || phase === 'review') return;
      if (phase === 'playing' && record.length && !confirm('Start a new game? This one ends.')) return;
      start();
    } else if (phase === 'review' && rv?.stage === 'show' && e.key === 'ArrowLeft') showTarget(rv.k - 1);
    else if (phase === 'review' && rv?.stage === 'show' && e.key === 'ArrowRight') showTarget(rv.k + 1);
    else return;
    e.preventDefault();
  };
  window.addEventListener('keydown', onKey);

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

  return () => {
    left = true; gameId++; finished = true; clearInterval(ticker); clearTimeout(resignArmed);
    window.removeEventListener('keydown', onKey);
    opponent?.quit(); coach?.quit();
  };
}
