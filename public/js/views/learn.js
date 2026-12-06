// Learn: opening lines drilled from memory (spaced repetition) and key positions played out vs the engine.
import { api } from '../api.js';
import { h, mount, headerBottom } from '../dom.js';
import { createBoard, arrow, Chess } from '../board.js';
import { BrowserEngine } from '../engine.js';
import { PRINCIPLES, OPENINGS, POSITIONS, LEVELS, levelFor } from '../curriculum.js';
import { openingFeedback, openingSummary } from '../principles.js';

/** A line drill, key position or principles game starts over on every visit: open those at the top. */
export const freshEachVisit = ([kind]) => ['line', 'pos', 'principles'].includes(kind);

export async function render(main, ctx) {
  const [kind, id] = ctx.rest;
  if (kind === 'line') return drillLine(main, OPENINGS.find((o) => o.id === id));
  if (kind === 'pos') return practisePosition(main, POSITIONS.find((p) => p.id === id));
  if (kind === 'principles') return principlesGame(main, ctx);
  if (kind === 'prep') return (await import('./prep.js')).render(main, ctx);
  return index(main, ctx);
}

const due = (p, now = Date.now()) => p && p.last_result && p.due_at <= now;

function lineStatus(p) {
  if (!p?.last_result) return h('span.badge', 'new');
  if (due(p)) return h('span.badge', { style: 'color:var(--accent)' }, 'review due');
  if (p.interval_days >= 21) return h('span.badge.win', '★ learned');
  const days = Math.max(0, Math.round((p.due_at - Date.now()) / 86400000));
  return h('span.badge.win', days ? `✓ next in ${days}d` : '✓ later today');
}

const START_HERE = {
  beginner: 'The fastest way to win more: follow the opening principles (centre, develop, castle), never leave a piece where it can be taken, and take what they leave you. Practise that in the opening game below; learn a line when you want one ready.',
  club: 'Know your repertoire 10+ moves deep so you reach the middlegame with time on the clock, and master the endgames that decide club games: Lucena, Philidor and the minor-piece mates.',
  advanced: 'Main-line theory where one tempo matters, and technical endgames you must be able to play perfectly in time trouble. Drill the lines until they\'re automatic.',
};

/** Pick the level: ?level= in the URL, then the last one chosen, then your rating. */
function chooseLevel(ctx) {
  const ids = LEVELS.map((l) => l.id);
  const fromUrl = ctx.params.get('level');
  let saved = null;
  try { saved = localStorage.getItem('gm.level'); } catch { /* storage blocked */ }
  const level = ids.includes(fromUrl) ? fromUrl : ids.includes(saved) ? saved : levelFor(ctx.state?.rating);
  if (fromUrl) try { localStorage.setItem('gm.level', level); } catch { /* storage blocked */ }
  return level;
}

function goalLabel(p) {
  if (p.goal === 'mate') return `Goal: checkmate · par ${p.par} moves`;
  if (p.goal === 'hold') return `Goal: hold the draw for ${p.par} moves`;
  return `Goal: make a queen · par ${p.par} moves`;
}

const moveLabel = (ply) => `${Math.floor(ply / 2) + 1}${ply % 2 ? '...' : '.'}`;

/** Where your real games leave the lines you've learned. */
function repertoireCard(report) {
  const slips = report.filter((l) => l.learned && l.top).sort((a, b) => b.top.count - a.top.count);
  const learned = report.filter((l) => l.learned && l.reached);
  if (!slips.length && !learned.length) return null;
  return h('div.card.stack',
    h('h2', 'Your games vs your lines'),
    slips.length
      ? h('div.lesson-list', slips.slice(0, 4).map((l) => h('a.lesson', { href: `#/learn/line/${l.id}` },
          h('div', h('strong', l.title), h('div.small.muted',
            `In ${l.top.count} game${l.top.count > 1 ? 's' : ''} you played ${moveLabel(l.top.ply)} ${l.top.played}; your line has ${moveLabel(l.top.ply)} ${l.top.expected}.`)),
          h('span.badge', { style: 'color:var(--accent)' }, 'drill again'))))
      : h('p.muted', 'In your games you stick to the lines you\'ve learned. Nice.'),
    learned.length ? h('p.small.muted', learned.map((l) => `${l.title}: reached in ${l.reached} game${l.reached > 1 ? 's' : ''}, followed to the end in ${l.completed}`).join(' · ')) : null);
}

async function index(main, ctx) {
  const [progress, report] = await Promise.all([api('/lessons'), api('/repertoire').catch(() => [])]);
  const seen = Object.fromEntries(report.map((r) => [r.id, r]));
  const level = chooseLevel(ctx);
  const lines = OPENINGS.filter((o) => o.level === level);
  const positions = POSITIONS.filter((p) => p.level === level);
  const groups = [...new Set(lines.map((o) => o.group))];
  const dueLines = OPENINGS.filter((o) => due(progress[o.id])); // reviews from every level
  const nextNew = lines.find((o) => !progress[o.id]?.last_result);
  const rating = ctx.state?.rating;

  mount(main, h('div.stack',
    h('h1', 'Learn'),
    h('div.chips', LEVELS.map((l) => h(`a.chip${l.id === level ? '.on' : ''}`, { href: `#/learn?level=${l.id}` }, `${l.label} · ${l.range}`))),
    rating ? h('p.small.muted', { style: 'margin:0' }, `Your rating is ${rating}, so ${LEVELS.find((l) => l.id === levelFor(rating)).label} is the suggested level. Pick any level you like.`) : null,
    h('div.card.stack',
      h('h2', 'Start here'),
      h('p', START_HERE[level]),
      h('div.row',
        level === 'beginner' ? h('a.btn.primary', { href: '#/learn/principles' }, 'Play the opening principles game') : null,
        dueLines.length ? h(`a.btn${level === 'beginner' ? '' : '.primary'}`, { href: `#/learn/line/${dueLines[0].id}` }, `Review due line (${dueLines.length})`) : null,
        nextNew ? h(`a.btn${dueLines.length || level === 'beginner' ? '' : '.primary'}`, { href: `#/learn/line/${nextNew.id}` }, `Learn next: ${nextNew.title}`) : null)),

    repertoireCard(report),

    h('div.card.stack',
      h('h2', 'Opening principles'),
      h('p.small.muted', 'Play the first ten moves of a game against Stockfish. After each move GM tells you which principle it follows or breaks, and catches pieces left hanging. No moves to memorise.'),
      level === 'beginner' ? h('div.stack', PRINCIPLES.map(([t, d]) => h('div', h('strong', t), h('p.small.muted', { style: 'margin:0' }, d)))) : null,
      h('div.row', h('a.btn', { href: '#/learn/principles' }, 'Play as White'), h('a.btn', { href: '#/learn/principles?side=b' }, 'Play as Black'))),

    h('div.card.stack',
      h('h2', 'Your opening prep'),
      h('p.small.muted', 'What players at your level really answer to the moves you play (from thousands of rated Lichess games at your level), the best reply to each, and the traps most of them fall into.'),
      h('div.row', h('a.btn', { href: '#/learn/prep?color=w' }, 'As White'), h('a.btn', { href: '#/learn/prep?color=b' }, 'As Black'))),

    groups.map((g) => h('div.card.stack',
      h('h2', g === 'White' ? 'Your openings as White' : `As Black — ${g.replace('Black vs ', 'against ')}`),
      h('div.lesson-list', lines.filter((o) => o.group === g).map((o) => h('a.lesson', { href: `#/learn/line/${o.id}` },
        h('div', h('div', h('strong', o.title)), h('div.small.muted', o.intro),
          seen[o.id]?.reached ? h('div.small', { style: 'color:var(--accent)' }, `In ${seen[o.id].reached} of your games`) : null),
        lineStatus(progress[o.id])))))),

    h('div.card.stack',
      h('h2', 'Key positions'),
      h('p.small.muted', 'Play these out against full-strength Stockfish until they\'re automatic.'),
      h('div.lesson-list', positions.map((p) => {
        const pr = progress[p.id];
        return h('a.lesson', { href: `#/learn/pos/${p.id}` },
          h('div', h('strong', p.title), h('div.small.muted', goalLabel(p))),
          pr?.completed_at ? h('span.badge.win', p.goal === 'hold' ? '✓ held' : `✓ best ${pr.best} moves`) : h('span.badge', 'not done'));
      }))),

    h('div.card.row', { style: 'justify-content:space-between' },
      h('div', h('strong', 'Your own openings'), h('div.small.muted', 'See what you actually play and where it goes wrong.')),
      h('a.btn', { href: '#/openings' }, 'Open tree')),
  ));
}

/** Walk through a line (arrows + notes), or recall it from memory once seen. */
async function drillLine(main, line) {
  if (!line) { location.hash = '#/learn'; return; }
  const progress = (await api('/lessons'))[line.id];
  const learning = !progress?.last_result; // first time: show every move
  let ply = 0;
  let mistakes = 0;
  let finished = false;
  const positions = [new Chess()];
  for (const san of line.moves) { const c = new Chess(positions.at(-1).fen()); c.move(san); positions.push(c); }
  const uciOf = (i) => { const m = new Chess(positions[i].fen()).move(line.moves[i]); return m.from + m.to + (m.promotion ?? ''); };

  const note = h('div.card.stack');
  const sideName = line.side === 'w' ? 'White' : 'Black';
  const mine = (i) => (i % 2 === 0) === (line.side === 'w');
  // From memory, a few of your moves also ask why: the idea is what you need when the opponent leaves the line.
  const whyAt = learning ? new Set() : new Set(shuffle([...line.moves.keys()].filter((i) => mine(i) && line.notes[i])).slice(0, 3));
  let whyMisses = 0;
  let whyAsked = 0;
  const board = createBoard({ orientation: line.side, onMove: (uci) => attempt(uci) });

  mount(main, h('div.stack',
    h('div.row', h('a.btn', { href: '#/learn' }, '◀ Learn'), h('h1', { style: 'margin:0' }, line.title)),
    h('div.board-layout', board.el, h('div.side',
      note,
      h('div.card.stack',
        h('p', line.intro),
        h('p.small.muted', learning
          ? `First time: play the move shown by the arrow. You are ${sideName}.`
          : `From memory: play ${sideName}'s moves, and say why for a few of them. Slips send the line back for review sooner.${line.level === 'beginner' ? ' A different good move counts too; GM shows you the line\'s move after.' : ''}`))))));

  function step() {
    // auto-play the opponent's moves
    while (ply < line.moves.length && (ply % 2 === 0) !== (line.side === 'w')) {
      ply++;
    }
    const fen = positions[ply].fen();
    const last = ply ? uciOf(ply - 1) : undefined;
    if (ply >= line.moves.length) return finish();
    const shapes = learning ? [arrow(uciOf(ply), 'green')] : [];
    board.show(fen, { lastMove: last, movable: true, shapes });
    // after a "why" question further down, bring the board back for your move
    if (board.el.getBoundingClientRect().top < headerBottom()) board.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    const theirNote = ply > 0 && line.notes[ply - 1] && (ply - 1) % 2 !== (line.side === 'w' ? 0 : 1) ? line.notes[ply - 1] : null;
    mount(note,
      ply > 0 ? h('p.small.muted', `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '…'} ${line.moves[ply - 1]}${theirNote ? ' — ' + theirNote : ''}`) : null,
      h('p.prompt', `Move ${Math.floor(ply / 2) + 1}: your move${learning ? '' : ' — from memory'}`),
      learning && line.notes[ply] ? h('p', h('strong', line.moves[ply]), ' — ', line.notes[ply]) : null);
  }

  function attempt(uci) {
    if (finished) return;
    const expected = uciOf(ply);
    if (uci === expected || (uci.length === 5 && uci.slice(0, 4) === expected)) {
      const explained = line.notes[ply];
      ply++;
      if (whyAt.has(ply - 1)) return askWhy(ply - 1);
      if (!learning && explained) mount(note, h('p.ok', `✓ ${line.moves[ply - 1]} — ${explained}`));
      stepTimer = setTimeout(step, learning ? 150 : 600);
      return;
    }
    // Beginners: any move that follows the principles and hangs nothing is fine; then learn the line's move.
    if (!learning && line.level === 'beginner') {
      const earlier = [...Array(ply).keys()].filter(mine).map((i) => { const u = uciOf(i); return { from: u.slice(0, 2), to: u.slice(2, 4), castled: line.moves[i].startsWith('O-O') }; });
      const fb = openingFeedback(positions[ply].fen(), uci, earlier);
      if (fb && fb.good.length && !fb.bad.length) {
        board.show(positions[ply].fen(), { lastMove: ply ? uciOf(ply - 1) : undefined, movable: true, shapes: [arrow(expected, 'green')] });
        mount(note,
          h('p.prompt.ok', `👍 ${fb.san} is a good move too.`),
          h('p', fb.good.join(' ')),
          h('p', 'This line plays ', h('strong', line.moves[ply]), line.notes[ply] ? ` — ${line.notes[ply]}` : '.', ' Play it to continue.'));
        return;
      }
    }
    mistakes++;
    board.show(positions[ply].fen(), { lastMove: ply ? uciOf(ply - 1) : undefined, movable: true, shapes: [arrow(expected, 'green')] });
    mount(note,
      h('p.prompt.cls.blunder', 'Not this line.'),
      h('p', 'The move here is ', h('strong', line.moves[ply]), line.notes[ply] ? ` — ${line.notes[ply]}` : '.'),
      h('p.small.muted', 'Play it to continue.'));
  }

  async function finish() {
    finished = true;
    board.show(positions.at(-1).fen(), { lastMove: uciOf(line.moves.length - 1) });
    const result = learning ? 'learned' : mistakes || whyMisses ? 'fail' : 'pass';
    const saved = await api(`/lessons/${line.id}`, { result });
    const next = OPENINGS[OPENINGS.indexOf(line) + 1];
    mount(note,
      h('p.prompt.ok', learning ? '✓ Line complete' : mistakes ? `Done, with ${mistakes} slip${mistakes > 1 ? 's' : ''}` : whyMisses ? '✓ Every move right' : '✓ Perfect from memory'),
      whyAsked ? h('p', `Ideas: ${whyAsked - whyMisses} of ${whyAsked} right.`) : null,
      h('p', learning
        ? 'Now try it from memory. It comes back for review in 10 minutes.'
        : mistakes || whyMisses ? `It comes back soon so ${mistakes ? 'the moves' : 'the ideas'} stick.` : `Next review in ${Math.max(1, Math.round(saved.interval_days))} day(s).`),
      h('div.row',
        learning ? h('button.btn.primary', { onclick: () => { scrollTo(0, 0); window.dispatchEvent(new HashChangeEvent('hashchange')); } }, 'Try from memory now') : null,
        h('a.btn', { href: '#/learn' }, 'Back to Learn'),
        next ? h('a.btn', { href: `#/learn/line/${next.id}` }, `Next: ${next.title}`) : null));
  }

  /** "Why is this a good move?": the line's own note against notes about other kinds of moves. */
  function askWhy(i) {
    whyAsked++;
    board.show(positions[i + 1].fen(), { lastMove: uciOf(i), movable: false });
    const options = shuffle([line.notes[i], ...whyDistractors(line.moves[i], line.notes[i])]);
    const buttons = h('div.stack', { style: 'gap:6px' });
    const answer = (choice, btn) => {
      const right = choice === line.notes[i];
      if (!right) whyMisses++;
      for (const b of buttons.children) {
        b.disabled = true;
        if (b.textContent === line.notes[i]) b.classList.add('right');
      }
      if (!right) btn.classList.add('wrong');
      mount(note,
        h(`p.prompt${right ? '.ok' : '.cls.blunder'}`, right ? `✓ Exactly.` : `✗ The idea behind ${line.moves[i]}:`),
        h('p', line.notes[i]),
        buttons,
        h('button.btn.primary', { type: 'button', onclick: step }, 'Continue'));
    };
    for (const o of options) buttons.append(h('button.btn.choice', { type: 'button', onclick: (e) => answer(o, e.currentTarget) }, o));
    mount(note, h('p.prompt.ok', `✓ ${line.moves[i]}`), h('p', h('strong', 'Why is it a good move?')), buttons);
  }

  let stepTimer = null;
  step();
  return () => clearTimeout(stepTimer); // a move played just before leaving doesn't step a board that's gone
}

function shuffle(xs) {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/** Kind of move, so wrong answers come from clearly different moves (a castling note for a pawn move, …). */
const moveKind = (san) => (san.startsWith('O-O') ? 'castle' : /^[a-h]/.test(san) ? 'pawn' : san[0]);

/** Two notes about other kinds of moves, from any line, as wrong answers (one per kind, so no near-twins). */
function whyDistractors(san, right) {
  const pool = OPENINGS.flatMap((o) => Object.entries(o.notes).map(([i, text]) => ({ text, kind: moveKind(o.moves[i]) })))
    .filter((n) => n.kind !== moveKind(san) && n.text !== right);
  const out = [];
  const kinds = new Set();
  for (const n of shuffle(pool)) {
    if (out.length === 2) break;
    if (!kinds.has(n.kind)) { kinds.add(n.kind); out.push(n.text); }
  }
  return out;
}

/**
 * The first ten moves of a game against Stockfish, with feedback on the opening principles after every
 * move and a summary at the end. For beginners, instead of memorising lines.
 */
async function principlesGame(main, ctx) {
  const color = ctx.params.get('side') === 'b' ? 'b' : 'w';
  const MOVES = 10;
  let chess = new Chess();
  let mine = [];
  let log = [];
  let busy = false;
  let over = false;
  let engine = null;
  const status = h('div.card.stack');
  const history = h('div.stack', { style: 'gap:2px' });
  const board = createBoard({ orientation: color, onMove: (uci) => userMove(uci) });
  const lastMove = () => { const m = chess.history({ verbose: true }).at(-1); return m ? m.from + m.to : undefined; };
  const say = (...c) => mount(status, c);

  mount(main, h('div.stack',
    h('div.row', h('a.btn', { href: '#/learn' }, '◀ Learn'), h('h1', { style: 'margin:0' }, 'Opening principles game')),
    h('div.chips',
      h(`a.chip${color === 'w' ? '.on' : ''}`, { href: '#/learn/principles' }, 'Play White'),
      h(`a.chip${color === 'b' ? '.on' : ''}`, { href: '#/learn/principles?side=b' }, 'Play Black')),
    h('div.board-layout', board.el, h('div.side',
      status,
      h('div.card.stack', h('h3', 'Your moves'), history),
      h('details.card', h('summary', h('strong', 'The principles')),
        h('div.stack', { style: 'margin-top:10px' }, PRINCIPLES.map(([t, d]) => h('div', h('strong', t), h('p.small.muted', { style: 'margin:0' }, d)))))))));

  say(h('p.muted', 'Starting Stockfish…'));
  board.show(chess.fen(), { orientation: color, movable: false });
  // not awaited: the page hands the router its cleanup at once, so leaving while Stockfish starts stops it
  let left = false;
  engine = new BrowserEngine();
  engine.init({ 'Skill Level': 2 }).then(() => { if (!left) start(); }, () => {});

  function start() {
    chess = new Chess();
    mine = [];
    log = [];
    over = false;
    mount(history, h('p.small.muted', 'Nothing yet.'));
    say(h('div.prompt', `Play your first ${MOVES} moves`), h('p.muted', 'Centre, develop your knights and bishops, castle, and never leave a piece where it can be taken. GM comments on every move.'));
    if (color === 'b') reply(); else yourTurn();
  }

  function yourTurn() { board.show(chess.fen(), { orientation: color, movable: true, lastMove: lastMove() }); }

  function userMove(uci) {
    if (busy || over) return;
    const fb = openingFeedback(chess.fen(), uci, mine);
    if (!fb) { yourTurn(); return; }
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? 'q' });
    mine.push({ from: m.from, to: m.to, castled: fb.castled });
    log.push(fb);
    showFeedback(fb);
    if (chess.isGameOver() || mine.length >= MOVES) { finish(); return; }
    reply();
  }

  function showFeedback(fb) {
    const n = mine.length;
    say(
      h('div.prompt', `Move ${n}: ${fb.san}`),
      fb.good.map((t) => h('p.ok', { style: 'margin:0' }, `✓ ${t}`)),
      fb.bad.map((t) => h('p.cls.blunder', { style: 'margin:0;white-space:normal' }, `✗ ${t}`)),
      !fb.good.length && !fb.bad.length ? h('p.muted', { style: 'margin:0' }, 'Fine. Keep developing.') : null,
      fb.bad.length ? h('button.btn', { type: 'button', onclick: takeBack }, '↺ Take it back') : null);
    mount(history, log.map((f, i) => h('div.small', h('strong', `${i + 1}. ${f.san}`), ' ',
      f.bad.length ? h('span.cls.blunder', '✗') : f.good.length ? h('span.ok', '✓') : '·')));
  }

  async function reply() {
    busy = true;
    board.show(chess.fen(), { movable: false, lastMove: lastMove() });
    const { bestmove } = await engine.search(chess.fen(), 'movetime 300');
    if (over) return;
    if (bestmove) chess.move({ from: bestmove.slice(0, 2), to: bestmove.slice(2, 4), promotion: bestmove[4] });
    busy = false;
    if (chess.isGameOver()) { finish(); return; }
    yourTurn();
  }

  function takeBack() {
    if (busy || !mine.length) return;
    // back to before your last move (and the reply to it)
    while (chess.history().length && chess.turn() !== color) chess.undo();
    chess.undo();
    mine.pop();
    log.pop();
    over = false;
    say(h('div.prompt', 'Taken back. Try another move.'));
    mount(history, log.map((f, i) => h('div.small', h('strong', `${i + 1}. ${f.san}`))));
    yourTurn();
  }

  function finish() {
    over = true;
    board.show(chess.fen(), { movable: false, lastMove: lastMove() });
    const s = openingSummary(chess.fen(), color);
    const hung = log.filter((f) => f.hung).length;
    const missed = log.filter((f) => f.bad.some((t) => t.startsWith('You could have taken'))).length;
    const habits = log.filter((f) => f.bad.some((t) => /Queen out early|Same piece twice|side pawn|f-pawn|King moves|Rooks join/.test(t))).length;
    const score = [s.developed === 4, s.castled, s.centre >= 1, hung === 0, missed === 0, habits <= 1].filter(Boolean).length;
    api('/activity', { kind: 'principles' }).catch(() => {});
    say(
      h('div.prompt', chess.isCheckmate() ? (chess.turn() === color ? 'Checkmated. Let\'s look at why.' : 'Checkmate! You won.') : `Done: ${score} of 6`),
      h('ul', { style: 'margin:0;padding-left:1.2em' },
        h('li', `${s.developed === 4 ? '✓' : '✗'} Knights and bishops developed: ${s.developed} of 4`),
        h('li', `${s.castled ? '✓' : '✗'} ${s.castled ? 'Castled' : 'Not castled yet'}`),
        h('li', `${s.centre ? '✓' : '✗'} Centre pawns: ${s.centre}`),
        h('li', `${hung ? '✗' : '✓'} Pieces left hanging: ${hung}`),
        h('li', `${missed ? '✗' : '✓'} Free material you didn't take: ${missed}`),
        h('li', `${habits <= 1 ? '✓' : '✗'} Wasted moves (early queen, same piece twice, side pawns): ${habits}`)),
      h('p', score >= 5 ? 'That\'s how to start a game. Do it again with the other colour.' : 'Play it again and aim for all six. The opening is where good habits save the most games.'),
      h('div.row', h('button.btn.primary', { type: 'button', onclick: start }, 'Play again'), h('a.btn', { href: '#/' }, 'Back to Today')));
  }

  return () => { left = true; over = true; engine?.quit(); };
}

/** Play out a key position against full-strength Stockfish until the goal is reached. */
async function practisePosition(main, lesson) {
  if (!lesson) { location.hash = '#/learn'; return; }
  let engine = null;
  let chess = new Chess(lesson.fen);
  let moves = 0;
  let done = false;
  const status = h('div.card.stack');
  const board = createBoard({ orientation: lesson.side, onMove: (uci) => userMoved(uci) });

  mount(main, h('div.stack',
    h('div.row', h('a.btn', { href: '#/learn' }, '◀ Learn'), h('h1', { style: 'margin:0' }, lesson.title)),
    h('div.board-layout', board.el, h('div.side',
      status,
      h('div.card.stack',
        h('h3', 'How to do it'),
        h('ul', { style: 'margin:0;padding-left:1.2em' }, lesson.tips.map((t) => h('li', t)))),
      h('div.row',
        h('button.btn', { onclick: restart }, 'Restart'),
        h('button.btn', { onclick: hint }, 'Hint'))))));

  function say(...c) { mount(status, c); }
  const them = lesson.side === 'w' ? 'black' : 'white';
  const goalText = { mate: `Checkmate the ${them} king.`, promote: 'Make a queen (that can\'t be taken right away).', hold: `Hold the draw for ${lesson.par} moves.` }[lesson.goal];

  // each restart is a new run: anything still waiting on Stockfish from an earlier run is dropped
  let runId = 0;
  let engineReady = null;
  async function restart() {
    const id = ++runId;
    chess = new Chess(lesson.fen);
    moves = 0;
    done = false;
    board.show(chess.fen(), { orientation: lesson.side, movable: false });
    if (!engineReady) {
      say(h('p.muted', 'Starting Stockfish…'));
      engine = new BrowserEngine();
      engineReady = engine.init({});
    }
    await engineReady;
    if (left || id !== runId) return;
    yourTurn();
  }

  function yourTurn() {
    const last = chess.history({ verbose: true }).at(-1);
    board.show(chess.fen(), { movable: true, lastMove: last ? last.from + last.to : undefined });
    say(h('p.prompt', goalText), h('p.small.muted', lesson.goal === 'hold'
      ? `Moves held: ${moves} of ${lesson.par}. The engine attacks as well as it can.`
      : `Moves: ${moves} · par ${lesson.par}. The engine defends as well as it can.`));
  }

  async function hint() {
    if (done || !engine || chess.turn() !== lesson.side) return;
    const id = runId;
    await engineReady;
    const { bestmove } = await engine.search(chess.fen(), 'depth 16');
    if (bestmove && !done && id === runId) board.cg.setAutoShapes([arrow(bestmove, 'yellow')]);
  }

  function goalReached(lastMove) {
    if (lesson.goal === 'mate') return chess.isCheckmate();
    if (!lastMove?.promotion) return false;
    // the new queen must survive the reply
    return !chess.moves({ verbose: true }).some((m) => m.to === lastMove.to);
  }

  async function userMoved(uci) {
    if (done) return;
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    moves++;
    const hold = lesson.goal === 'hold';
    if (!hold && goalReached(m)) return finish(true);
    if (hold && chess.isDraw()) return finish(true);
    if (chess.isStalemate()) return finish(false, 'Stalemate! The king has no legal move but isn\'t in check, so it\'s a draw. Always leave the king a square until you can mate.');
    if (chess.isDraw()) return finish(false, 'That\'s a draw — not enough material left, or the position repeated.');
    board.show(chess.fen(), { lastMove: uci });
    say(h('p.muted', 'Engine is thinking…'));
    const id = runId;
    const { bestmove, cp } = await engine.search(chess.fen(), 'depth 14');
    if (done || id !== runId || !bestmove) return;
    const reply = chess.move({ from: bestmove.slice(0, 2), to: bestmove.slice(2, 4), promotion: bestmove[4] });
    if (hold) {
      const mine = lesson.side === 'w' ? cp : -cp;
      if (mine < -350 || reply.promotion || (reply.captured && reply.captured !== 'p')) {
        return finish(false, `After ${m.san}, ${reply.san} and the engine now wins this. ${lesson.tips[0]}`);
      }
      if (moves >= lesson.par || chess.isDraw()) return finish(true);
      return yourTurn();
    }
    if (reply.promotion) return finish(false, `They made a new queen with ${reply.san}. Stop the pawn first.`);
    if (reply.captured && (lesson.goal === 'mate' || reply.captured !== 'p')) {
      return finish(false, `The engine took your ${{ q: 'queen', r: 'rook', p: 'pawn', b: 'bishop', n: 'knight' }[reply.captured]}. Keep your pieces protected or far from the enemy king.`);
    }
    if (chess.isDraw()) return finish(false, 'That\'s a draw.');
    if (lesson.goal === 'promote' && reply.captured === 'p') return finish(false, 'Your pawn was captured. Lead with your king and only push when the path is safe.');
    yourTurn();
  }

  async function finish(won, why) {
    done = true;
    const id = runId;
    const last = chess.history({ verbose: true }).at(-1);
    board.show(chess.fen(), { lastMove: last ? last.from + last.to : undefined });
    await api(`/lessons/${lesson.id}`, won ? { result: 'solved', moves } : { result: 'failed' });
    if (left || id !== runId) return;
    say(
      h(`p.prompt.${won ? 'ok' : 'cls.blunder'}`, !won ? 'Not this time' : lesson.goal === 'hold' ? `✓ Held the draw for ${moves} moves` : `✓ Done in ${moves} moves${moves <= lesson.par ? ' — par or better!' : ''}`),
      won ? h('p', lesson.goal === 'hold' || moves <= lesson.par ? 'Excellent. Do it again tomorrow to make it automatic.' : `Par is ${lesson.par}. Try again and be more efficient: restrict the king first, then bring your king.`) : h('p', why),
      h('div.row', h('button.btn.primary', { onclick: restart }, 'Try again'), h('a.btn', { href: '#/learn' }, 'Back to Learn')));
  }

  // not awaited: the router gets the cleanup at once, so leaving while Stockfish starts stops it
  let left = false;
  restart();
  return () => { left = true; done = true; engine?.quit(); };
}
