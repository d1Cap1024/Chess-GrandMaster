// Learn: opening lines drilled from memory (spaced repetition), the endgame basics course, key positions played
// out vs the engine, and the opening principles. The index is split into tabs so a phone shows one thing at a time.
import { api } from '../api.js';
import * as dom from '../dom.js';
import { createBoard, arrow, Chess } from '../board.js';
import { BrowserEngine } from '../engine.js';
import { PRINCIPLES, OPENINGS, POSITIONS, LEVELS, levelFor } from '../curriculum.js';
import { ENDGAMES, courseProgress, findPractice, practiceId, judgeMine, judgeReply, safeQueen } from '../endgames.js';
import { learnTab, LEARN_TABS, nextStep, dueSummary } from '../learnplan.js';
import { openingFeedback, openingSummary } from '../principles.js';
import { clue } from '../explain.js';
import { getPref, setPref } from '../prefs.js';
import { cue } from '../feedback.js';

const { h, mount, headerBottom } = dom;
/** List a page's keys in the "?" overlay when dom.js offers it (it only lists them; the page handles them). */
const listKeys = (name, list) => (typeof dom.registerShortcuts === 'function' ? dom.registerShortcuts(name, list) : () => {});

/** A line drill, key position, endgame practice or principles game starts over on every visit: open those at the top. */
export const freshEachVisit = ([kind]) => ['line', 'pos', 'principles', 'end'].includes(kind);

export async function render(main, ctx) {
  const [kind, id, n] = ctx.rest;
  if (kind === 'line') return drillLine(main, OPENINGS.find((o) => o.id === id));
  if (kind === 'pos') {
    const p = findPractice(id); // an endgame practice id (from coach homework or Today) opens the course
    if (p) { location.replace(`#/learn/end/${p.lesson.id}/${p.index + 1}`); return; }
    return practisePosition(main, POSITIONS.find((x) => x.id === id));
  }
  if (kind === 'end') {
    const lesson = ENDGAMES.find((l) => l.id === id);
    return n ? practiseEndgame(main, lesson, Number(n) - 1) : endgameLesson(main, lesson);
  }
  if (kind === 'principles') return principlesGame(main, ctx);
  if (kind === 'prep') return (await import('./prep.js')).render(main, ctx);
  return index(main, ctx);
}

const due = (p, now = Date.now()) => p && p.last_result && p.due_at <= now;

/** A small mark at the end of a line's row: due (accent dot), learned (★) or practised (✓); new lines have none. */
function lineMark(p) {
  if (!p?.last_result) return null;
  if (due(p)) return h('span.learn-dot', { title: 'Review due', 'aria-label': 'review due' });
  if (p.interval_days >= 21) return h('span.small.ok', { title: 'Learned' }, '★');
  return h('span.small.ok', { title: 'Practised' }, '✓');
}

const START_HERE = {
  beginner: 'The fastest way to win more: follow the opening principles (centre, develop, castle), never leave a piece where it can be taken, and know how to finish a won endgame.',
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
  if (fromUrl) saveLevel(level);
  return level;
}
const saveLevel = (level) => { try { localStorage.setItem('gm.level', level); } catch { /* storage blocked */ } };

function goalLabel(p) {
  if (p.goal === 'mate') return `Goal: checkmate · par ${p.par} moves`;
  if (p.goal === 'hold') return `Goal: hold the draw for ${p.par} moves`;
  return `Goal: make a queen · par ${p.par} moves`;
}

const moveLabel = (ply) => `${Math.floor(ply / 2) + 1}${ply % 2 ? '...' : '.'}`;

/** Where your real games leave the lines you've learned (null when there's nothing to say). */
function repertoireCard(report) {
  const slips = report.filter((l) => l.learned && l.top).sort((a, b) => b.top.count - a.top.count);
  const learned = report.filter((l) => l.learned && l.reached);
  if (!slips.length && !learned.length) return null;
  return h('div.card.stack',
    h('h2', 'Your games vs your lines'),
    slips.length
      ? h('div.lesson-list', slips.slice(0, 3).map((l) => h('a.lesson', { href: `#/learn/line/${l.id}` },
          h('div', h('strong', l.title), h('div.small.muted',
            `In ${l.top.count} game${l.top.count > 1 ? 's' : ''} you played ${moveLabel(l.top.ply)} ${l.top.played}; your line has ${moveLabel(l.top.ply)} ${l.top.expected}.`)),
          h('span.small', { style: 'color:var(--accent);flex:none' }, 'Drill ›'))))
      : h('p.muted', 'In your games you stick to the lines you\'ve learned. Nice.'));
}

async function index(main, ctx) {
  const [progress, report] = await Promise.all([api('/lessons'), api('/repertoire').catch(() => [])]);
  let tab = learnTab(ctx.params.get('tab'), getPref('learnTab'));
  let level = chooseLevel(ctx);
  const body = h('div.stack');
  const tabs = h('div.learn-tabs', { role: 'tablist', 'aria-label': 'Learn sections' }, LEARN_TABS.map(([id, label]) =>
    h('button', { type: 'button', role: 'tab', 'data-tab': id, onclick: () => show(id) }, label)));

  mount(main, h('div.stack.learn', h('h1', 'Learn'), tabs, body));

  function show(id) {
    tab = id;
    setPref('learnTab', id);
    // keep the address in step (a deep link to this tab) without a new history entry or a re-render
    const qs = new URLSearchParams(location.hash.split('?')[1] ?? '');
    qs.set('tab', id);
    qs.delete('level');
    try { history.replaceState(history.state, '', `#/learn?${qs}`); } catch { /* sandboxed */ }
    for (const b of tabs.children) b.setAttribute('aria-selected', String(b.dataset.tab === id));
    const view = { today: todayTab, openings: openingsTab, endgames: endgamesTab, principles: principlesTab }[id];
    mount(body, view());
  }

  function levelChips(then) {
    return h('div.chips.scroll', LEVELS.map((l) => h(`button.chip${l.id === level ? '.on' : ''}`, {
      type: 'button', onclick: () => { level = l.id; saveLevel(level); show(then); },
    }, `${l.label} · ${l.range}`)));
  }

  function todayTab() {
    const step = nextStep({ progress, level, openings: OPENINGS, course: courseProgress(progress) });
    const dueCount = dueSummary(OPENINGS, progress).length;
    const course = courseProgress(progress);
    const done = course.lessons.reduce((n, l) => n + l.done, 0);
    const total = course.lessons.reduce((n, l) => n + l.total, 0);
    return [
      h('div.card.stack',
        h('h2', 'Next up'),
        h('p', h('strong', step.title)),
        h('p.small.muted', { style: 'margin:0' }, step.why),
        h('a.btn.primary', { href: step.href, style: 'align-self:flex-start' }, step.action)),
      h('div.learn-stats',
        h('a.card', { href: dueCount ? `#/learn/line/${dueSummary(OPENINGS, progress)[0].id}` : '#/learn?tab=openings', onclick: dueCount ? null : (e) => { e.preventDefault(); show('openings'); } },
          h('div.learn-big', String(dueCount)), h('div.small.muted', dueCount === 1 ? 'line due for review' : 'lines due for review')),
        h('a.card', { href: '#/learn?tab=endgames', onclick: (e) => { e.preventDefault(); show('endgames'); } },
          h('div.learn-big', `${done}/${total}`), h('div.small.muted', 'endgame drills done'))),
      repertoireCard(report),
      h('p.small.muted', START_HERE[level]),
    ];
  }

  function openingsTab() {
    const dueLines = dueSummary(OPENINGS, progress);
    const lines = OPENINGS.filter((o) => o.level === level);
    const groups = [...new Set(lines.map((o) => o.group))];
    const seen = Object.fromEntries(report.map((r) => [r.id, r]));
    const rating = ctx.state?.rating;
    return [
      dueLines.length
        ? h('div.card.row.learn-due', h('div', h('strong', `${dueLines.length} due`), h('div.small.muted', 'Lines to review from memory today.')),
            h('a.btn.primary', { href: `#/learn/line/${dueLines[0].id}` }, 'Review'))
        : null,
      levelChips('openings'),
      rating ? h('p.small.muted', { style: 'margin:0' }, `Suggested for your ${rating} rating: ${LEVELS.find((l) => l.id === levelFor(rating)).label}.`) : null,
      groups.map((g) => {
        const mine = lines.filter((o) => o.group === g);
        const n = mine.filter((o) => due(progress[o.id])).length;
        // open only what needs you: a group with reviews due, or the one holding your next new line
        const nextNew = lines.find((o) => !progress[o.id]?.last_result);
        return h('details.card.learn-group', { open: n || (!dueLines.length && nextNew?.group === g) ? true : null },
          h('summary', h('strong', g === 'White' ? 'As White' : `As Black — ${g.replace('Black vs ', 'against ')}`),
            h('span.small.muted', { style: 'margin-left:auto' }, `${mine.length} lines${n ? ` · ${n} due` : ''}`)),
          h('div.lesson-list', mine.map((o) => h('a.lesson.learn-row', { href: `#/learn/line/${o.id}` },
            h('div', h('strong', o.title), seen[o.id]?.reached ? h('div.small.muted', `In ${seen[o.id].reached} of your games`) : null),
            lineMark(progress[o.id])))));
      }),
      h('div.card.row', { style: 'justify-content:space-between' },
        h('div', h('strong', 'Your own openings'), h('div.small.muted', 'What you actually play and where it goes wrong.')),
        h('a.btn', { href: '#/openings' }, 'Open tree')),
    ];
  }

  function endgamesTab() {
    const course = courseProgress(progress);
    const covered = new Set(ENDGAMES.flatMap((l) => l.covers ?? []));
    const positions = POSITIONS.filter((p) => p.level === level && !covered.has(p.id));
    return [
      h('div.card.stack',
        h('h2', 'Endgame basics'),
        h('p.small.muted', { style: 'margin:0' }, 'Six short lessons that turn won positions into wins. Read the idea, then do it against Stockfish.'),
        h('div.lesson-list', course.lessons.map(({ lesson, done, total }) => h('a.lesson', { href: `#/learn/end/${lesson.id}` },
          h('div', h('strong', lesson.title), h('div.small.muted', lesson.short)),
          done === total ? h('span.small.ok', { style: 'flex:none' }, '✓ done') : h('span.small.muted', { style: 'flex:none' }, `${done}/${total}`))))),
      h('h2', { style: 'margin:8px 0 0' }, 'Key positions'),
      levelChips('endgames'),
      h('div.card', h('div.lesson-list', positions.map((p) => {
        const pr = progress[p.id];
        return h('a.lesson', { href: `#/learn/pos/${p.id}` },
          h('div', h('strong', p.title), h('div.small.muted', goalLabel(p))),
          pr?.completed_at ? h('span.small.ok', { style: 'flex:none' }, p.goal === 'hold' ? '✓ held' : `✓ ${pr.best} moves`) : null);
      }))),
    ];
  }

  function principlesTab() {
    return [
      h('div.card.stack',
        h('h2', 'Opening principles'),
        h('p.small.muted', 'Play the first ten moves of a game against Stockfish. After each move GM tells you which principle it follows or breaks, and catches pieces left hanging. No moves to memorise.'),
        h('div.row', h('a.btn.primary', { href: '#/learn/principles' }, 'Play as White'), h('a.btn', { href: '#/learn/principles?side=b' }, 'Play as Black')),
        h('details', h('summary', h('strong', 'The six principles')),
          h('div.stack', { style: 'margin-top:8px' }, PRINCIPLES.map(([t, d]) => h('div', h('strong', t), h('p.small.muted', { style: 'margin:0' }, d)))))),
      h('div.card.stack',
        h('h2', 'Your opening prep'),
        h('p.small.muted', 'What players at your level really answer to the moves you play (from thousands of rated Lichess games), the best reply to each, and the traps most of them fall into.'),
        h('div.row', h('a.btn', { href: '#/learn/prep?color=w' }, 'As White'), h('a.btn', { href: '#/learn/prep?color=b' }, 'As Black'))),
    ];
  }

  show(tab);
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

  const bar = h('div', { style: 'display:contents' }); // the finish buttons, at the bottom within thumb reach
  mount(main, h('div.stack',
    h('div.row', h('a.btn', { href: '#/learn?tab=openings' }, '◀ Learn'), h('h1', { style: 'margin:0' }, line.title)),
    h('div.board-layout', board.el, h('div.side',
      note,
      h('div.card.stack',
        h('p', line.intro),
        h('p.small.muted', learning
          ? `First time: play the move shown by the arrow. You are ${sideName}.`
          : `From memory: play ${sideName}'s moves, and say why for a few of them. Slips send the line back for review sooner.${line.level === 'beginner' ? ' A different good move counts too; GM shows you the line\'s move after.' : ''}`)))),
    bar));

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
    cue('wrong');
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
    let saved;
    try { saved = await api(`/lessons/${line.id}`, { result }); }
    catch {
      mount(note, h('p.prompt.cls.blunder', 'Couldn\'t reach GM — try again'),
        h('p.small.muted', 'Your result isn\'t saved yet.'),
        h('button.btn.primary', { type: 'button', style: 'align-self:flex-start', onclick: () => finish() }, '↻ Try again'));
      return;
    }
    const next = OPENINGS[OPENINGS.indexOf(line) + 1];
    mount(note,
      h('p.prompt.ok', learning ? '✓ Line complete' : mistakes ? `Done, with ${mistakes} slip${mistakes > 1 ? 's' : ''}` : whyMisses ? '✓ Every move right' : '✓ Perfect from memory'),
      whyAsked ? h('p', `Ideas: ${whyAsked - whyMisses} of ${whyAsked} right.`) : null,
      h('p', learning
        ? 'Now try it from memory. It comes back for review in 10 minutes.'
        : mistakes || whyMisses ? `It comes back soon so ${mistakes ? 'the moves' : 'the ideas'} stick.` : `Next review in ${Math.max(1, Math.round(saved.interval_days))} day(s).`),
      next ? h('p.small', h('a', { href: `#/learn/line/${next.id}` }, `Next line: ${next.title} ›`)) : null);
    cue(mistakes || whyMisses ? 'end' : 'right');
    mount(bar, h('div.action-bar',
      h('a.btn', { href: '#/learn?tab=openings' }, 'Back to Learn'),
      learning
        ? h('button.btn.primary', { type: 'button', onclick: () => { scrollTo(0, 0); window.dispatchEvent(new HashChangeEvent('hashchange')); } }, 'Try from memory')
        : next ? h('a.btn.primary', { href: `#/learn/line/${next.id}` }, 'Next line') : null));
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
    h('div.row', h('a.btn', { href: '#/learn?tab=principles' }, '◀ Learn'), h('h1', { style: 'margin:0' }, 'Opening principles game')),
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
    turnId++;
    busy = false;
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

  let turnId = 0; // a take-back (or a new game) drops a reply that's still on its way
  async function reply() {
    const id = ++turnId;
    busy = true;
    board.show(chess.fen(), { movable: false, lastMove: lastMove() });
    const { bestmove } = await engine.search(chess.fen(), 'movetime 300');
    if (over || id !== turnId) return;
    if (bestmove) chess.move({ from: bestmove.slice(0, 2), to: bestmove.slice(2, 4), promotion: bestmove[4] });
    busy = false;
    if (chess.isGameOver()) { finish(); return; }
    yourTurn();
  }

  function takeBack() {
    if (!mine.length) return;
    turnId++;
    busy = false;
    // back to before your last move: undo the reply to it (if it came already), then your move
    while (chess.history().length) { if (chess.undo().color === color) break; }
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
  const board = createBoard({ orientation: lesson.side, askPromotion: true, onMove: (uci) => userMoved(uci) });
  const hintBox = h('div', { style: 'display:contents' });

  mount(main, h('div.stack',
    h('div.row', h('a.btn', { href: '#/learn?tab=endgames' }, '◀ Learn'), h('h1', { style: 'margin:0' }, lesson.title)),
    h('div.board-layout', board.el, h('div.side',
      status,
      hintBox,
      h('div.card.stack',
        h('h3', 'How to do it'),
        h('ul', { style: 'margin:0;padding-left:1.2em' }, lesson.tips.map((t) => h('li', t)))))),
    h('div.action-bar',
      h('button.btn', { type: 'button', onclick: restart }, '↺ Restart'),
      h('button.btn.primary', { type: 'button', onclick: hint }, 'Hint'))));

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
    mount(hintBox);
    const last = chess.history({ verbose: true }).at(-1);
    board.show(chess.fen(), { movable: true, lastMove: last ? last.from + last.to : undefined });
    say(h('p.prompt', goalText), h('p.small.muted', lesson.goal === 'hold'
      ? `Moves held: ${moves} of ${lesson.par}. The engine attacks as well as it can.`
      : `Moves: ${moves} · par ${lesson.par}. The engine defends as well as it can.`));
  }

  // Hint gets more specific with each tap in the same position: the idea in words, then the piece, then the move
  let hinted = { fen: null, level: 0, best: null };
  async function hint() {
    if (done || !engine || chess.turn() !== lesson.side) return;
    const id = runId;
    const fen = chess.fen();
    if (hinted.fen !== fen) hinted = { fen, level: 0, best: null };
    if (!hinted.best) {
      await engineReady;
      const { bestmove } = await engine.search(fen, 'depth 16');
      if (!bestmove || done || id !== runId || chess.fen() !== fen) return;
      hinted.best = bestmove;
    }
    hinted.level = Math.min(hinted.level + 1, 3);
    if (hinted.level >= 3) {
      board.cg.setAutoShapes([arrow(hinted.best, 'yellow')]);
      mount(hintBox, h('div.card', h('p', { style: 'margin:0' }, h('strong', 'Hint: '), 'play the yellow arrow.')));
      return;
    }
    const c = clue(fen, [hinted.best], { level: hinted.level });
    board.cg.setAutoShapes(c.squares.map((sq) => ({ orig: sq, brush: 'yellow' })));
    mount(hintBox, h('div.card', h('p', { style: 'margin:0' }, h('strong', 'Hint: '), c.text, ' ', h('span.small.muted', '(Tap Hint again for more.)'))));
  }

  function goalReached(lastMove) {
    // checkmate always ends it well, whatever the goal (a promotion that mates included)
    if (chess.isCheckmate()) return true;
    if (lesson.goal === 'mate') return false;
    // a queen (not a knight) that survives the reply, and no stalemate or draw first
    return safeQueen(chess, lastMove);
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
    if (chess.isCheckmate()) return finish(false, `${reply.san} is checkmate. Before each move, look at every check they could give.`);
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
    cue(won ? 'right' : 'wrong');
    const last = chess.history({ verbose: true }).at(-1);
    board.show(chess.fen(), { lastMove: last ? last.from + last.to : undefined });
    mount(hintBox);
    try { await api(`/lessons/${lesson.id}`, won ? { result: 'solved', moves } : { result: 'failed' }); }
    catch {
      if (left || id !== runId) return;
      say(h('p.prompt.cls.blunder', 'Couldn\'t reach GM — try again'), h('p.small.muted', 'Your result isn\'t saved yet.'),
        h('div.row', h('button.btn.primary', { type: 'button', onclick: () => finish(won, why) }, '↻ Try again'), h('button.btn', { onclick: restart }, 'Restart')));
      return;
    }
    if (left || id !== runId) return;
    say(
      h(`p.prompt.${won ? 'ok' : 'cls.blunder'}`, !won ? 'Not this time' : lesson.goal === 'hold' ? `✓ Held the draw for ${moves} moves` : `✓ Done in ${moves} moves${moves <= lesson.par ? ' — par or better!' : ''}`),
      won ? h('p', lesson.goal === 'hold' || moves <= lesson.par ? 'Excellent. Do it again tomorrow to make it automatic.' : `Par is ${lesson.par}. Try again and be more efficient: restrict the king first, then bring your king.`) : h('p', why),
      h('div.row', h('button.btn.primary', { onclick: restart }, 'Try again'), h('a.btn', { href: '#/learn?tab=endgames' }, 'Back to Learn')));
  }

  // not awaited: the router gets the cleanup at once, so leaving while Stockfish starts stops it
  let left = false;
  restart();
  return () => { left = true; done = true; engine?.quit(); };
}

const GOAL_TEXT = {
  mate: (t) => `Checkmate in ${t.limit} move${t.limit > 1 ? 's' : ''} or fewer`,
  promote: (t) => `Make a queen within ${t.limit} moves`,
  draw: (t) => `Hold the draw: catch the pawn, or last ${t.limit} moves`,
};

/** An endgame-course lesson: the idea in a few short paragraphs, then its practice positions. */
async function endgameLesson(main, lesson) {
  if (!lesson) { location.hash = '#/learn?tab=endgames'; return; }
  const progress = await api('/lessons');
  const solved = (i) => !!progress[practiceId(lesson, i)]?.completed_at;
  const first = lesson.practice.findIndex((_, i) => !solved(i));
  const next = ENDGAMES[ENDGAMES.indexOf(lesson) + 1];
  mount(main, h('div.stack.learn',
    h('div.row', h('a.btn', { href: '#/learn?tab=endgames' }, '◀ Endgames'), h('h1', { style: 'margin:0' }, lesson.title)),
    h('div.card.stack.learn-explain', lesson.explain.map((t) => h('p', t))),
    h('div.card.stack',
      h('h2', 'Practice'),
      h('div.lesson-list', lesson.practice.map((t, i) => h('a.lesson', { href: `#/learn/end/${lesson.id}/${i + 1}` },
        h('div', h('strong', `${i + 1}. ${t.prompt}`), h('div.small.muted', GOAL_TEXT[t.goal](t))),
        solved(i) ? h('span.small.ok', { style: 'flex:none' }, '✓') : null)))),
    h('div.action-bar',
      h('a.btn.primary', { href: `#/learn/end/${lesson.id}/${(first < 0 ? 0 : first) + 1}` }, first < 0 ? 'Practise again' : first ? 'Continue practice' : 'Start practice'),
      first < 0 && next ? h('a.btn', { href: `#/learn/end/${next.id}` }, 'Next lesson') : null)));
}

/** One practice position of the endgame course, played out against Stockfish until the goal is reached or missed. */
async function practiseEndgame(main, lesson, index) {
  const task = lesson?.practice[index];
  if (!task) { location.hash = lesson ? `#/learn/end/${lesson.id}` : '#/learn?tab=endgames'; return; }
  const id = practiceId(lesson, index);
  let engine = null;
  let chess = new Chess(task.fen);
  let moves = 0;
  let done = false;
  const status = h('div.card.stack');
  const hintBox = h('div', { style: 'display:contents' });
  const bar = h('div.action-bar');
  const board = createBoard({ orientation: task.side, askPromotion: true, onMove: (uci) => userMoved(uci) });
  const nextUrl = index + 1 < lesson.practice.length ? `#/learn/end/${lesson.id}/${index + 2}`
    : ENDGAMES[ENDGAMES.indexOf(lesson) + 1] ? `#/learn/end/${ENDGAMES[ENDGAMES.indexOf(lesson) + 1].id}` : '#/learn?tab=endgames';
  const nextLabel = index + 1 < lesson.practice.length ? 'Next position' : ENDGAMES[ENDGAMES.indexOf(lesson) + 1] ? 'Next lesson' : 'Back to Endgames';

  mount(main, h('div.stack.learn',
    h('div.row', h('a.btn', { href: `#/learn/end/${lesson.id}` }, '◀ Lesson'),
      h('h1', { style: 'margin:0' }, `${lesson.title} · ${index + 1}/${lesson.practice.length}`)),
    h('div.board-layout', board.el, h('div.side',
      status,
      hintBox,
      h('details.card', h('summary', h('strong', 'How to do it')),
        h('ul', { style: 'margin:8px 0 0;padding-left:1.2em' }, lesson.tips.map((t) => h('li', t)))))),
    bar));

  const say = (...c) => mount(status, c);
  const playing = () => mount(bar, h('button.btn', { type: 'button', onclick: restart }, '↺ Restart'), h('button.btn.primary', { type: 'button', onclick: hint }, 'Hint'));

  let runId = 0;
  let engineReady = null;
  async function restart() {
    const run = ++runId;
    chess = new Chess(task.fen);
    moves = 0;
    done = false;
    hinted = { fen: null, level: 0, best: null };
    mount(hintBox);
    playing();
    board.show(chess.fen(), { orientation: task.side, movable: false });
    if (!engineReady) {
      say(h('p.muted', 'Starting Stockfish…'));
      engine = new BrowserEngine();
      engineReady = engine.init({});
    }
    await engineReady;
    if (left || run !== runId) return;
    yourTurn();
  }

  function yourTurn() {
    const last = chess.history({ verbose: true }).at(-1);
    board.show(chess.fen(), { movable: true, lastMove: last ? last.from + last.to : undefined });
    say(h('p.prompt', task.prompt), h('p.small.muted', { style: 'margin:0' }, `${GOAL_TEXT[task.goal](task)} · moves: ${moves}`));
  }

  // Hint gets more specific with each tap in the same position: the idea in words, then the piece, then the move
  let hinted = { fen: null, level: 0, best: null };
  async function hint() {
    if (done || !engine || chess.turn() !== task.side) return;
    const run = runId;
    const fen = chess.fen();
    if (hinted.fen !== fen) hinted = { fen, level: 0, best: null };
    if (!hinted.best) {
      await engineReady;
      const { bestmove } = await engine.search(fen, 'depth 16');
      if (!bestmove || done || run !== runId || chess.fen() !== fen) return;
      hinted.best = bestmove;
    }
    hinted.level = Math.min(hinted.level + 1, 3);
    if (hinted.level >= 3) {
      board.cg.setAutoShapes([arrow(hinted.best, 'yellow')]);
      mount(hintBox, h('div.card', h('p', { style: 'margin:0' }, h('strong', 'Hint: '), 'play the yellow arrow.')));
      return;
    }
    const c = clue(fen, [hinted.best], { level: hinted.level });
    board.cg.setAutoShapes(c.squares.map((sq) => ({ orig: sq, brush: 'yellow' })));
    mount(hintBox, h('div.card', h('p', { style: 'margin:0' }, h('strong', 'Hint: '), c.text, ' ', h('span.small.muted', '(Tap Hint again for more.)'))));
  }

  async function userMoved(uci) {
    if (done) return;
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    moves++;
    mount(hintBox);
    const end = judgeMine(chess, task, m, moves);
    if (end) return finish(end);
    board.show(chess.fen(), { lastMove: uci });
    say(h('p.muted', 'Stockfish is thinking…'));
    const run = runId;
    const { bestmove, cp } = await engine.search(chess.fen(), 'depth 14');
    if (done || run !== runId || !bestmove) return;
    const reply = chess.move({ from: bestmove.slice(0, 2), to: bestmove.slice(2, 4), promotion: bestmove[4] });
    const after = judgeReply(chess, task, reply, moves, task.side === 'w' ? cp : -cp);
    if (after) return finish(after);
    yourTurn();
  }

  async function finish({ won, why }) {
    done = true;
    const run = runId;
    const last = chess.history({ verbose: true }).at(-1);
    board.show(chess.fen(), { lastMove: last ? last.from + last.to : undefined });
    cue(won ? 'right' : 'wrong');
    try { await api(`/lessons/${id}`, won ? { result: 'solved', moves } : { result: 'failed' }); }
    catch {
      if (left || run !== runId) return;
      say(h('p.prompt.cls.blunder', 'Couldn\'t reach GM — try again'), h('p.small.muted', 'Your result isn\'t saved yet.'));
      mount(bar, h('button.btn', { type: 'button', onclick: restart }, '↺ Restart'), h('button.btn.primary', { type: 'button', onclick: () => finish({ won, why }) }, '↻ Save again'));
      return;
    }
    if (left || run !== runId) return;
    say(h(`p.prompt.${won ? 'ok' : 'cls.blunder'}`, won ? `✓ ${why}` : 'Not this time'),
      won ? h('p', { style: 'margin:0' }, task.goal === 'draw' ? 'Held. That\'s how to defend it.' : `Done in ${moves} move${moves > 1 ? 's' : ''}.`) : h('p', { style: 'margin:0' }, why));
    mount(bar,
      h(`button.btn${won ? '' : '.primary'}`, { type: 'button', onclick: restart }, won ? '↺ Again' : '↺ Try again'),
      won ? h('a.btn.primary', { href: nextUrl }, nextLabel) : null);
  }

  // keys (listed in the "?" overlay when the app has one): H for a hint, R to restart
  const unlist = listKeys('Endgame practice', [{ key: 'H', label: 'Hint' }, { key: 'R', label: 'Restart' }]);
  const onKey = (e) => {
    if (typeof dom.isTyping === 'function' ? dom.isTyping(e) : e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'h' || e.key === 'H') hint();
    else if (e.key === 'r' || e.key === 'R') restart();
  };
  addEventListener('keydown', onKey);

  // not awaited: the router gets the cleanup at once, so leaving while Stockfish starts stops it
  let left = false;
  restart();
  return () => { left = true; done = true; engine?.quit(); removeEventListener('keydown', onKey); unlist(); };
}
