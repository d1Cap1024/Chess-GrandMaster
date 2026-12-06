// Play Stockfish at a chosen strength while a full-strength coach watches your moves (and your clock).
import { h, mount, pct, SYMBOL } from '../dom.js';
import { createBoard, arrow, Chess } from '../board.js';
import { winPercent, classify } from '../eval.js';
import { BrowserEngine } from '../engine.js';
import { describe, consequence } from '../explain.js';

// The weakest levels mix random moves into Stockfish's weakest setting so beginners face an
// opponent that really does hang pieces. Ratings are rough guides, not measurements.
const LEVELS = [
  { label: 'Starter (≈200) — hangs pieces a lot', skill: 0, random: 0.6 },
  { label: 'Rookie (≈400)', skill: 0, random: 0.35 },
  { label: 'Learner (≈600)', skill: 0, random: 0.2 },
  { label: 'Improver (≈800)', skill: 0, random: 0.1 },
  { label: 'Club (≈1000+)', skill: 0 },
  { label: 'Strong club', skill: 5 },
  { label: '1600', elo: 1600 }, { label: '2000', elo: 2000 }, { label: 'Full strength', skill: 20 },
];
const CLOCKS = [
  { label: 'No clock', base: 0, inc: 0 },
  { label: '15 min + 10 s', base: 900, inc: 10 },
  { label: '10 min', base: 600, inc: 0 },
  { label: '5 min', base: 300, inc: 0 },
];

function terminalCp(chess) {
  if (chess.isCheckmate()) return chess.turn() === 'w' ? -10000 : 10000;
  if (chess.isDraw() || chess.isStalemate()) return 0;
  return null;
}

const fmtClock = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;

export async function render(main) {
  let opponent = null;
  let coach = null;
  let chess = new Chess();
  let userColor = 'w';
  let evalBefore = null; // promise for the coach's view of the position the user is about to move in
  let gameId = 0;
  let levelCfg = LEVELS[0];
  const record = []; // { san, color, cls }

  // clock: only the player's time runs (the engine moves instantly); paused while the coach talks
  let clockCfg = CLOCKS[0];
  let remaining = 0;
  let turnStarted = null;
  let ticker = null;
  let flagged = false;

  const level = h('select', LEVELS.map((l, i) => h('option', { value: i, selected: i === 0 }, l.label)));
  const clockSel = h('select', CLOCKS.map((c, i) => h('option', { value: i, selected: i === 0 }, c.label)));
  const colorSel = h('select', h('option', { value: 'w' }, 'White'), h('option', { value: 'b' }, 'Black'), h('option', { value: 'r' }, 'Random'));
  const coachBox = h('input', { type: 'checkbox', checked: true });
  const status = h('div.card.stack', h('p.muted', 'Pick an opponent and start. The coach stops you before mistakes so you can find something better.'));
  const clockEl = h('div.clock', { hidden: true });
  const moveList = h('div.line');
  const evalBar = h('div', { style: 'width:50%' });
  const board = createBoard({ onMove: (uci, san) => userMoved(uci, san) });

  mount(main, h('div.stack',
    h('h1', 'Play with a coach'),
    h('div.board-layout',
      h('div.stack', clockEl, board.el, h('div.bar-eval', { title: 'Coach evaluation (White share)' }, evalBar)),
      h('div.side',
        status,
        h('div.card.stack',
          h('div.row.form-row', h('label.field', 'Opponent', level), h('label.field', 'You play', colorSel), h('label.field', 'Your clock', clockSel)),
          h('label.row', { style: 'gap:6px' }, coachBox, 'Stop me before mistakes and blunders'),
          h('p.small.muted', 'Losing on time? Play with a clock here and aim to finish with time left. Your opening moves should take seconds, not minutes.'),
          h('div.row', h('button.btn.primary', { onclick: start }, 'New game'), h('button.btn', { onclick: hint }, 'Hint'))),
        h('div.card.stack', h('h3', 'Moves'), moveList)))));
  board.show(chess.fen());

  function say(...children) { mount(status, children); }
  function setEval(cp) { evalBar.style.width = `${winPercent(cp)}%`; }
  function renderMoves() {
    mount(moveList, record.map((m, i) => [i % 2 === 0 ? h('span.num', `${i / 2 + 1}.`) : null,
      h('span', { style: 'padding:3px 4px' }, m.san, m.cls && SYMBOL[m.cls] ? h(`span.sym.cls.${m.cls}`, SYMBOL[m.cls]) : null)]));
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
      gameId++;
      board.show(chess.fen(), { lastMove: lastUci() });
      say(h('div.prompt.cls.blunder', 'Time\'s up — you lost on time.'),
        h('p', 'This is how most of your games end. Next time: play your opening moves fast, take a real think only when something changed (a capture, a check, a threat), and when ahead, trade pieces and simplify.'),
        h('button.btn.primary', { onclick: start }, 'Play again'));
    }
  }
  function startClock() {
    if (!clockCfg.base || flagged) return;
    turnStarted = performance.now();
    clearInterval(ticker);
    ticker = setInterval(drawClock, 200);
  }
  /** Stop the clock; returns seconds spent since it started. */
  function stopClock() {
    clearInterval(ticker);
    if (!turnStarted) return 0;
    const spent = (performance.now() - turnStarted) / 1000;
    remaining -= spent;
    turnStarted = null;
    drawClock();
    return spent;
  }

  async function start() {
    gameId++;
    stopClock();
    opponent?.quit(); coach?.quit();
    levelCfg = LEVELS[Number(level.value)];
    clockCfg = CLOCKS[Number(clockSel.value)];
    remaining = clockCfg.base;
    flagged = false;
    clockEl.hidden = !clockCfg.base;
    drawClock();
    say(h('p.muted', 'Loading engines…'));
    opponent = await new BrowserEngine().init(levelCfg.elo
      ? { UCI_LimitStrength: 'true', UCI_Elo: levelCfg.elo }
      : { 'Skill Level': levelCfg.skill });
    coach = await new BrowserEngine().init({});
    chess = new Chess();
    record.length = 0;
    renderMoves();
    userColor = colorSel.value === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : colorSel.value;
    board.show(chess.fen(), { orientation: userColor });
    // the controls sit below the board on phones: bring the board back into view
    (clockCfg.base ? clockEl : board.el).scrollIntoView({ behavior: 'smooth', block: 'start' });
    setEval(0);
    if (userColor === chess.turn()) userTurn(); else engineTurn();
  }

  function userTurn() {
    if (over()) return;
    evalBefore = coach.search(chess.fen(), 'depth 14');
    board.show(chess.fen(), { movable: true, lastMove: lastUci() });
    say(h('p', 'Your move.'));
    startClock();
  }

  function lastUci() {
    const m = chess.history({ verbose: true }).at(-1);
    return m ? m.from + m.to : undefined;
  }

  async function hint() {
    if (!evalBefore || chess.turn() !== userColor) return;
    const { bestmove } = await evalBefore;
    if (bestmove) board.cg.setAutoShapes([{ orig: bestmove.slice(0, 2), brush: 'yellow' }]);
  }

  async function userMoved(uci, san) {
    const id = gameId;
    const spent = stopClock();
    if (flagged) return;
    const before = await evalBefore;
    const mover = chess.turn();
    const moveNo = Math.floor(chess.history().length / 2) + 1;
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
    const bestSan = before.bestmove ? new Chess(chess.history({ verbose: true }).at(-1).before).move({
      from: before.bestmove.slice(0, 2), to: before.bestmove.slice(2, 4), promotion: before.bestmove[4] }).san : null;
    const slowOpening = clockCfg.base && moveNo <= 10 && spent > Math.max(15, clockCfg.base * 0.04)
      ? h('p.small', `⏱ You spent ${Math.round(spent)}s on move ${moveNo}. Opening moves should be quick — follow the principles (centre, develop, castle) and save your time for later.`)
      : null;

    if (coachBox.checked && (cls === 'mistake' || cls === 'blunder')) {
      board.show(chess.fen(), { lastMove: uci });
      say(
        h(`div.prompt.cls.${cls}`, `${SYMBOL[cls]} ${san} is a ${cls}`),
        h('p', consequence({ ...describe(chess.history({ verbose: true }).at(-1).before, uci), reply: describe(chess.fen(), after.bestmove), winAfter: wa }, wb)),
        h('p.small', 'Look again: what does your opponent threaten, and what can you take or check?'),
        h('p.small.muted', 'Your clock is paused while you think about it.'),
        h('div.row',
          h('button.btn.primary', { onclick: () => { chess.undo(); setEval(before.cp); userTurn(); } }, 'Take it back'),
          h('button.btn', { onclick: () => { board.cg.setAutoShapes([arrow(before.bestmove, 'green')]); } }, 'Show best move'),
          h('button.btn', { onclick: () => commit() }, 'Play it anyway')));
      return;
    }
    commit();

    function commit() {
      remaining += clockCfg.inc;
      drawClock();
      record.push({ san, color: mover, cls });
      renderMoves();
      say(cls !== 'good' ? h('p', h(`span.cls.${cls}`, `${SYMBOL[cls]} ${cls}. `), bestSan ? `${bestSan} was better.` : '') : null, slowOpening);
      engineTurn();
    }
  }

  async function engineTurn() {
    if (over()) return;
    const id = gameId;
    board.show(chess.fen(), { lastMove: lastUci() });
    let uci;
    if (levelCfg.random && Math.random() < levelCfg.random) {
      const moves = chess.moves({ verbose: true });
      const m = moves[Math.floor(Math.random() * moves.length)];
      await new Promise((r) => setTimeout(r, 400)); // don't reply instantly
      uci = m.from + m.to + (m.promotion ?? '');
    } else {
      uci = (await opponent.search(chess.fen(), levelCfg.random != null ? 'depth 3' : 'movetime 700')).bestmove;
    }
    if (id !== gameId || !uci) return;
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    record.push({ san: m.san, color: m.color, cls: null });
    renderMoves();
    userTurn();
  }

  function over() {
    if (!chess.isGameOver()) return false;
    stopClock();
    board.show(chess.fen(), { lastMove: lastUci() });
    const text = chess.isCheckmate()
      ? (chess.turn() === userColor ? 'Checkmate. You lost this one.' : 'Checkmate. You won!')
      : 'Draw.';
    const errs = record.filter((r) => r.color === userColor && (r.cls === 'mistake' || r.cls === 'blunder')).length;
    say(h('div.prompt', text),
      h('p.muted', `${errs} mistake(s) or blunder(s) played through.${clockCfg.base ? ` Time left: ${fmtClock(remaining)}.` : ''}`),
      h('button.btn.primary', { onclick: start }, 'Play again'));
    return true;
  }

  return () => { gameId++; clearInterval(ticker); opponent?.quit(); coach?.quit(); };
}
