// Learn: opening lines drilled from memory (spaced repetition) and key positions played out vs the engine.
import { api } from '../api.js';
import { h, mount } from '../dom.js';
import { createBoard, arrow, Chess } from '../board.js';
import { BrowserEngine } from '../engine.js';
import { PRINCIPLES, OPENINGS, POSITIONS, LEVELS, levelFor } from '../curriculum.js';

export async function render(main, ctx) {
  const [kind, id] = ctx.rest;
  if (kind === 'line') return drillLine(main, OPENINGS.find((o) => o.id === id));
  if (kind === 'pos') return practisePosition(main, POSITIONS.find((p) => p.id === id));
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
  beginner: 'The fastest way to win more: know your first 6–8 moves by heart, don\'t leave pieces where they can be taken, and move quickly. Learn one line a day; review the due ones first.',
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
        dueLines.length ? h('a.btn.primary', { href: `#/learn/line/${dueLines[0].id}` }, `Review due line (${dueLines.length})`) : null,
        nextNew ? h(`a.btn${dueLines.length ? '' : '.primary'}`, { href: `#/learn/line/${nextNew.id}` }, `Learn next: ${nextNew.title}`) : null)),

    repertoireCard(report),

    level === 'beginner' ? h('details.card', h('summary', h('strong', 'Opening principles')),
      h('div.stack', { style: 'margin-top:12px' }, PRINCIPLES.map(([t, d]) => h('div', h('strong', t), h('p.small.muted', d))))) : null,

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
  const board = createBoard({ orientation: line.side, onMove: (uci) => attempt(uci) });

  mount(main, h('div.stack',
    h('div.row', h('a.btn', { href: '#/learn' }, '◀ Learn'), h('h1', { style: 'margin:0' }, line.title)),
    h('div.board-layout', board.el, h('div.side',
      note,
      h('div.card.stack',
        h('p', line.intro),
        h('p.small.muted', learning
          ? `First time: play the move shown by the arrow. You are ${sideName}.`
          : `From memory: play ${sideName}'s moves. Mistakes send the line back for review sooner.`))))));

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
      if (!learning && explained) mount(note, h('p.ok', `✓ ${line.moves[ply - 1]} — ${explained}`));
      setTimeout(step, learning ? 150 : 600);
      return;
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
    const result = learning ? 'learned' : mistakes ? 'fail' : 'pass';
    const saved = await api(`/lessons/${line.id}`, { result });
    const next = OPENINGS[OPENINGS.indexOf(line) + 1];
    mount(note,
      h('p.prompt.ok', learning ? '✓ Line complete' : mistakes ? `Done, with ${mistakes} slip${mistakes > 1 ? 's' : ''}` : '✓ Perfect from memory'),
      h('p', learning
        ? 'Now try it from memory. It comes back for review in 10 minutes.'
        : mistakes ? 'It comes back soon so it sticks.' : `Next review in ${Math.max(1, Math.round(saved.interval_days))} day(s).`),
      h('div.row',
        learning ? h('button.btn.primary', { onclick: () => window.dispatchEvent(new HashChangeEvent('hashchange')) }, 'Try from memory now') : null,
        h('a.btn', { href: '#/learn' }, 'Back to Learn'),
        next ? h('a.btn', { href: `#/learn/line/${next.id}` }, `Next: ${next.title}`) : null));
  }

  step();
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

  async function restart() {
    chess = new Chess(lesson.fen);
    moves = 0;
    done = false;
    engine ??= await new BrowserEngine().init({});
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
    const { bestmove } = await engine.search(chess.fen(), 'depth 16');
    if (bestmove) board.cg.setAutoShapes([arrow(bestmove, 'yellow')]);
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
    const { bestmove, cp } = await engine.search(chess.fen(), 'depth 14');
    if (done || !bestmove) return;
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
    const last = chess.history({ verbose: true }).at(-1);
    board.show(chess.fen(), { lastMove: last ? last.from + last.to : undefined });
    await api(`/lessons/${lesson.id}`, won ? { result: 'solved', moves } : { result: 'failed' });
    say(
      h(`p.prompt.${won ? 'ok' : 'cls.blunder'}`, !won ? 'Not this time' : lesson.goal === 'hold' ? `✓ Held the draw for ${moves} moves` : `✓ Done in ${moves} moves${moves <= lesson.par ? ' — par or better!' : ''}`),
      won ? h('p', lesson.goal === 'hold' || moves <= lesson.par ? 'Excellent. Do it again tomorrow to make it automatic.' : `Par is ${lesson.par}. Try again and be more efficient: restrict the king first, then bring your king.`) : h('p', why),
      h('div.row', h('button.btn.primary', { onclick: restart }, 'Try again'), h('a.btn', { href: '#/learn' }, 'Back to Learn')));
  }

  await restart();
  return () => engine?.quit();
}
