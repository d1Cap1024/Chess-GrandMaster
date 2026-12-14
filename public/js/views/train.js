// Drill puzzles built from your own mistakes (and, when none are due, Lichess puzzles that train the
// same weaknesses) on a spaced-repetition schedule. Timed mode adds a per-puzzle clock; the time-trouble
// drill sets that clock from what you really had left in the game; themes practise one Lichess motif;
// the streak serves Lichess puzzles that get harder until you miss three.
import { api, currentPlayer } from '../api.js';
import * as dom from '../dom.js';
import { h, mount, moveNumber, colorName, pct, SYMBOL, TAG_LABEL, CLOCK_LABEL, headerBottom } from '../dom.js';
import { createBoard, linePlayer, arrow, Chess, destroyDetachedBoards } from '../board.js';
import { consequence, clue } from '../explain.js';
import { threatQuestion, whyItWorks } from '../why.js';
import { askPanel } from '../ask.js';
import { getPref, setPref } from '../prefs.js';
import { cue } from '../feedback.js';
import { sharePuzzleButton } from '../share.js';
import {
  TIMES, settingsFrom, effectiveParams, safeStorage, isNetworkError, readQueue, saveQueue, needsRefill, takeQueued,
  markDone, judgeOffline, readOutbox, queueAttempt, flushOutbox, newAttemptId, STREAK_LIVES, countStreak, hearts,
  memoryStorage, alreadyAnswered,
} from '../train-logic.js';

const PHASES = ['opening', 'middlegame', 'endgame'];
// Lichess puzzle themes worth practising on their own
export const THEMES = {
  fork: 'Fork', pin: 'Pin', skewer: 'Skewer', discoveredAttack: 'Discovered attack', doubleCheck: 'Double check',
  hangingPiece: 'Hanging piece', trappedPiece: 'Trapped piece', capturingDefender: 'Remove the defender',
  deflection: 'Deflection', attraction: 'Attraction', intermezzo: 'In-between move', sacrifice: 'Sacrifice',
  quietMove: 'Quiet move', defensiveMove: 'Defence', mateIn1: 'Mate in 1', mateIn2: 'Mate in 2', mateIn3: 'Mate in 3',
  backRankMate: 'Back-rank mate', smotheredMate: 'Smothered mate', promotion: 'Promotion',
  rookEndgame: 'Rook endgame', pawnEndgame: 'Pawn endgame',
};
// Filters that can't be combined: Lichess themes have no phase, game or clock; the drill has its own clock;
// the streak is a mode of its own.
const CLEARS = {
  theme: ['phase', 'tag', 'opening', 'game', 'drill', 'mode'],
  phase: ['theme', 'mode'], tag: ['theme', 'mode'], opening: ['theme', 'mode'], game: ['theme', 'mode'],
  drill: ['theme', 'timed', 'mode'], timed: ['drill', 'mode'],
  mode: ['theme', 'phase', 'tag', 'opening', 'game', 'drill', 'timed'],
};
const MOVES_TO_GO = 20; // a rule of thumb for how many moves your remaining time must last
const fmtClock = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
const themeLabel = (t) => THEMES[t] ?? t.replace(/([A-Z])/g, ' $1').toLowerCase();
const cap = (s) => s[0].toUpperCase() + s.slice(1);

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
/** The position after `uci` in `fen`. */
function afterMove(fen, uci) {
  const c = new Chess(fen);
  try { c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { /* shown as it was */ }
  return c.fen();
}
// this visit's tally, for the player it belongs to (switching players starts a new one)
let session = { user: null, solved: 0, tried: 0 };
const mySession = () => {
  if (session.user !== currentPlayer()) session = { user: currentPlayer(), solved: 0, tried: 0 };
  return session;
};

function when(ms) {
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'}`;
  const days = Math.round(ms / 86400000);
  if (days < 1) return `${Math.round(mins / 60)} hours`;
  return `${days} day${days === 1 ? '' : 's'}`;
}

/** What the best move does when no tactic explains it, worded for the position (winning, level or lost). */
function keeps(san, win) {
  if (win == null) return `${san} is the best move here.`;
  if (win >= 70) return `${san} keeps you winning (${pct(win)} winning chances).`;
  if (win >= 40) return `${san} keeps the game balanced (${pct(win)} winning chances).`;
  if (win >= 15) return `${san} is the best defence: it keeps your chances at ${pct(win)}.`;
  return `The position is hard to save, and ${san} is the least bad move: it makes them work hardest for the win.`;
}

/** Ply number of the side to move in `fen` (for numbering moves in line players). */
function plyOf(fen) {
  const [, turn, , , , full] = fen.split(' ');
  return (Number(full) - 1) * 2 + (turn === 'b' ? 1 : 0);
}

// ---- offline: a few puzzles kept on the device, answers sent when the network is back ----
const store = safeStorage();
// answers the device's storage couldn't keep (full or blocked): kept for as long as this page stays open
const memStore = safeStorage(memoryStorage());
const me = () => currentPlayer();
const waitingCount = (user) => (user ? readOutbox(store, user).length + readOutbox(memStore, user).length : 0);
let offlineNow = false; // the last request failed for want of a network
let flushing = null; // { user, promise }
const REPLAY_TIMEOUT = 8000; // a hung request mustn't keep Train from loading
/** Send the answers waiting for the player chosen now. Resolves when done; never rejects. */
function syncAnswers() {
  const user = me();
  // a flush for someone else is on its way: then check again for whoever is playing now
  if (flushing) return flushing.user === user ? flushing.promise : flushing.promise.then(() => syncAnswers());
  if (!waitingCount(user)) return Promise.resolve();
  // sent as the player who answered them; stops if someone else is chosen meanwhile
  const send = (url, body) => api(url, body, { as: user, timeoutMs: REPLAY_TIMEOUT });
  const promise = (async () => {
    let sent = await flushOutbox(store, user, send, { current: me });
    if (!readOutbox(store, user).length) sent += await flushOutbox(memStore, user, send, { current: me });
    if (sent) offlineNow = false;
  })().catch(() => { /* still offline: they wait */ })
    .finally(() => { flushing = null; window.dispatchEvent(new CustomEvent('gm:train-sync')); });
  flushing = { user, promise };
  return promise;
}
addEventListener('online', () => { offlineNow = false; syncAnswers(); });
/** Top up the puzzles kept for offline use (quietly: it's only a spare). */
async function refillQueue() {
  const user = me();
  if (!user || !needsRefill(readQueue(store, user))) return;
  // puzzles played before the batch was asked for are in it only if they're due again; ones played while
  // it was on its way may not have reached the server yet, so they stay skipped
  const before = [...(playedHere.get(user) ?? [])];
  try {
    const r = await api('/puzzles/offline', undefined, { as: user, timeoutMs: 15000 });
    // a fresh batch knows what was played: forget those (else a puzzle due again is skipped all session),
    // unless answers are still waiting to be sent (the server doesn't know about those yet)
    if (saveQueue(store, user, { at: r.at, puzzles: r.puzzles, counts: r.counts, done: [] }) && !waitingCount(user)) {
      for (const id of before) playedHere.get(user)?.delete(id);
    }
  } catch { /* offline or storage full: try again next puzzle */ }
}
/** Mark a kept puzzle played, in the queue of the player it was dealt to. */
// `playedHere`: puzzles played this page session, per player, so a queue that couldn't be saved (storage
// full) still doesn't deal the same puzzle again
const playedHere = new Map();
const doneOffline = (id, user) => {
  if (!user) return;
  if (!playedHere.has(user)) playedHere.set(user, new Set());
  playedHere.get(user).add(String(id));
  const q = readQueue(store, user);
  if (q.puzzles.length) saveQueue(store, user, markDone(q, id));
};
/** The kept queue, minus puzzles already played this session (in case marking them done couldn't be saved). */
const queueFor = (user) => {
  const q = readQueue(store, user);
  const seen = playedHere.get(user);
  return seen?.size ? markDoneAll(q, seen) : q;
};
const markDoneAll = (q, ids) => [...ids].reduce((acc, id) => markDone(acc, id), q);

// ---- streak: one run lasts until three misses, even if you look at another page meanwhile ----
// `current`: the puzzle on the board, kept until it's answered so leaving and coming back doesn't skip it
let run = null;
// `counted`: ids of the puzzles whose answer already changed the score, so one answer never costs two lives
const newRun = () => ({ user: me(), solved: 0, lives: STREAK_LIVES, skip: [], best: 0, over: false, current: null, counted: new Set() });

// ---- the practice sheet: modes, filters and themes, out of the way of the board ----
/**
 * A link that picks practice settings: they're remembered for the next time you open Train (one-off
 * filters like a game aren't). The address may not change (settings restored from last time), so redraw then.
 */
function pickLink(cls, p, label) {
  const href = `#/train${p.size ? '?' + p : ''}`;
  return h(cls, {
    href,
    onclick: () => {
      setPref('train', settingsFrom(p));
      if (location.hash === href) setTimeout(() => window.dispatchEvent(new HashChangeEvent('hashchange')));
    },
  }, label);
}
function chip(params, key, value, label) {
  const p = new URLSearchParams(params);
  const on = p.get(key) === value;
  if (on) p.delete(key);
  else { p.set(key, value); for (const k of CLEARS[key] ?? []) p.delete(k); }
  return pickLink(`a.chip${on ? '.on' : ''}`, p, label);
}

/** What the Practice button says: the mode or filter you're on. */
function practiceLabel(params) {
  if (params.get('mode') === 'streak') return '⚡ Streak';
  if (params.get('drill') === 'clock') return '⏰ Time trouble';
  const parts = [];
  if (params.get('timed')) parts.push(`⏱ ${params.get('timed')}s`);
  if (params.get('theme')) parts.push(themeLabel(params.get('theme')));
  if (params.get('phase')) parts.push(cap(params.get('phase')));
  if (params.get('tag')) parts.push(TAG_LABEL[params.get('tag')] ?? params.get('tag'));
  if (params.get('opening')) parts.push(params.get('opening'));
  if (params.get('game')) parts.push('Last game');
  return parts.length ? parts.join(' · ') : 'Practice';
}

function practiceSheet(params, { think, counts, publicInstalled }) {
  const toggle = think == null ? null : h(`button.chip${think ? '.on' : ''}`, {
    type: 'button', title: 'Before each puzzle, say what your opponent is threatening',
    onclick: () => { setThinkFirst(!think); window.dispatchEvent(new HashChangeEvent('hashchange')); },
  }, '🧠 Think first');
  const yours = [
    params.get('game') ? chip(params, 'game', params.get('game'), 'From your last game') : null,
    params.get('opening') ? chip(params, 'opening', params.get('opening'), params.get('opening')) : null,
    ...PHASES.map((ph) => chip(params, 'phase', ph, cap(ph))),
    ...Object.entries(TAG_LABEL).map(([k, v]) => chip(params, 'tag', k, v)),
  ];
  const plain = !params.size;
  return h('div.train-sheet-body.stack',
    counts ? h('p.small.muted', { style: 'margin:0' },
      `${counts.due ?? 0} due · ${counts.fresh ?? 0} new · ${counts.mastered ?? 0} mastered · ${counts.total ?? 0} total`,
      mySession().tried ? ` · this session ${mySession().solved}/${mySession().tried}` : '') : null,
    h('div.stack.train-sheet-group',
      h('h3', 'How to train'),
      h('div.chips',
        pickLink(`a.chip${plain ? '.on' : ''}`, new URLSearchParams(), 'Your puzzles'),
        chip(params, 'mode', 'streak', '⚡ Streak'),
        ...TIMES.map((t) => chip(params, 'timed', String(t), `⏱ ${t}s a puzzle`)),
        chip(params, 'drill', 'clock', '⏰ Time-trouble drill'),
        toggle),
      h('p.small.muted', { style: 'margin:0' }, 'Streak: puzzles get harder until you miss three. Timed: a clock on every puzzle. Think first: name their threat before you move.')),
    h('div.stack.train-sheet-group', h('h3', 'Your mistakes'), h('div.chips', yours)),
    h('div.stack.train-sheet-group', h('h3', 'Lichess themes'),
      publicInstalled
        ? h('div.chips', Object.entries(THEMES).map(([k, v]) => chip(params, 'theme', k, v)))
        : h('p.small.muted', { style: 'margin:0' }, 'Themes and the streak use the free Lichess puzzle set. ', h('a', { href: '#/setup' }, 'Install it in Setup'), '.')));
}

/** The line above the board: what to do now, an offline note, and the Practice button that opens the sheet. */
function topLine(params, status, opts) {
  const sheet = h('div.train-sheet', { hidden: true, role: 'dialog', 'aria-label': 'Practice options' },
    h('div.row', { style: 'justify-content:space-between' }, h('h2', { style: 'margin:0' }, 'Practice'),
      h('button.btn', { type: 'button', onclick: () => close() }, 'Close')),
    practiceSheet(params, opts));
  const backdrop = h('div.train-sheet-backdrop', { hidden: true, onclick: () => close() });
  const btn = h('button.btn.train-practice', { type: 'button', 'aria-expanded': 'false', 'aria-haspopup': 'dialog', onclick: () => (sheet.hidden ? open() : close()) },
    `${practiceLabel(params)} ▾`);
  const onKey = (e) => { if (e.key === 'Escape' && !sheet.hidden) close(); };
  function open() { sheet.hidden = false; backdrop.hidden = false; btn.setAttribute('aria-expanded', 'true'); addEventListener('keydown', onKey); sheet.querySelector('.chip.on')?.focus({ preventScroll: true }); }
  function close() { sheet.hidden = true; backdrop.hidden = true; btn.setAttribute('aria-expanded', 'false'); removeEventListener('keydown', onKey); }
  const note = h('span.train-offline', { hidden: true });
  const showNote = () => {
    const waiting = waitingCount(me());
    note.hidden = !offlineNow && !waiting;
    note.textContent = offlineNow ? 'Offline — answers will sync' : `${waiting} answer${waiting === 1 ? '' : 's'} to sync`;
  };
  showNote();
  addEventListener('gm:train-sync', showNote);
  const el = h('div.train-line', status, note, btn, backdrop, sheet);
  return { el, showNote, close: () => { close(); removeEventListener('gm:train-sync', showNote); } };
}

/** Every visit loads a new puzzle: open at the top, not where an earlier visit was scrolled. */
export const freshEachVisit = true;

export async function render(main, ctx) {
  // Next re-renders through the router; with no network the router can't load, so Train redraws itself
  let stop = null; // disposes the view on the page now; called once, by whoever takes it out of `stop`
  let alive = true;
  let gen = 0; // a double tap on Next starts two calls: only the newest one keeps its view
  let initial = true;
  const go = async () => {
    const my = ++gen;
    const isCurrent = () => alive && my === gen;
    const first = initial;
    initial = false;
    const prev = stop;
    stop = null;
    prev?.();
    scrollTo(0, 0);
    // each call draws into its own element: an older call that finishes last writes into an element no
    // longer on the page, and the old view's buttons go away at once
    const slot = h('div', h('p.muted', 'Loading…'));
    mount(main, slot);
    let s = null;
    try {
      // answers kept offline go first, so a puzzle already answered isn't served again (quick when none wait)
      await syncAnswers();
      if (!isCurrent()) return;
      s = await show(slot, ctx, go, isCurrent);
    } catch (e) {
      if (!isCurrent()) return;
      if (first) throw e; // the router shows it
      mount(slot, h('div.card', h('h2', 'Something went wrong'), h('p.error', e.message),
        h('button.btn', { type: 'button', onclick: go }, '↻ Try again')));
      return;
    }
    if (!isCurrent()) { s?.(); return; } // overtaken: this view was never shown
    destroyDetachedBoards(); // the views this one replaced
    stop = s;
  };
  // opened from the cached state because GM couldn't be reached: don't wait long for it now
  if (ctx.state?.offline) offlineNow = true;
  await go();
  return () => { alive = false; const s = stop; stop = null; s?.(); };
}

/**
 * Draw the next puzzle (or why there's none) into `main`. `isCurrent()` turns false once a newer call or
 * leaving the page has overtaken this one: then it stops after each wait without touching anything shared
 * and returns nothing.
 */
async function show(main, { params: given, state }, redraw, isCurrent) {
  const saved = getPref('train');
  const params = effectiveParams(given, saved);
  const think = thinkFirst(state?.rating);
  if (params.get('mode') === 'streak') return showStreak(main, params, { redraw, isCurrent });

  const filters = new URLSearchParams(params);
  filters.delete('timed');
  const query = filters.toString();
  const theme = params.get('theme');
  let data;
  try {
    data = await api(`/puzzles/next${query ? '?' + query : ''}`, undefined, { timeoutMs: offlineNow ? 4000 : 12000 });
    if (!isCurrent()) return null;
    offlineNow = false;
  } catch (e) {
    if (!isCurrent()) return null;
    if (!isNetworkError(e)) throw e;
    // no network: a puzzle kept on the device, if one fits
    offlineNow = true;
    const q = queueFor(me());
    data = { puzzle: takeQueued(q, { theme, drill: params.get('drill') === 'clock' }), counts: q.counts, publicInstalled: true, offline: true };
  }
  const { puzzle: p, counts, publicInstalled } = data;
  const isPublic = p?.kind === 'public';
  // the drill: as long as you could afford for one move at the clock you had in the game
  const drill = params.get('drill') === 'clock' && p && !isPublic && p.clock_before != null;
  const limit = drill
    ? Math.round(Math.min(30, Math.max(5, p.clock_before / MOVES_TO_GO + (p.increment ?? 0))))
    : TIMES.includes(Number(params.get('timed'))) ? Number(params.get('timed')) : 0;
  const mode = drill ? 'clock' : limit ? 'timed' : undefined;
  const sheetOpts = { think, counts, publicInstalled };

  if (!p) {
    const none = !counts?.total && !theme;
    const why = data.offline ? 'You\'re offline and there are no puzzles saved on this device. Come back when you\'re connected.'
      : theme
      ? (publicInstalled ? `You've done every ${themeLabel(theme).toLowerCase()} puzzle that's due. Pick another theme or come back later.` : 'Theme practice uses the Lichess puzzle set. Download it in Setup first.')
      : params.get('drill') ? 'No positions from your games with clock data are due. Games with a clock are analysed automatically; come back after you play more.'
      : params.get('game') ? 'You\'ve practised every position from this game that\'s due. Missed ones come back in 10 minutes.'
      : query ? 'Nothing due with this filter. Clear it or come back later.' : 'Nothing is due right now. Play some games and come back: new games are analysed automatically, and reviews reappear on schedule.';
    const line = topLine(params, h('h1.train-title', 'Train'), sheetOpts);
    mount(main, h('div.stack.train', line.el, h('div.card.empty.stack',
      h('h2', none && !data.offline ? 'No puzzles yet' : 'All caught up'),
      h('p.muted', none && !data.offline ? 'Import and analyse your games; every mistake you made becomes a puzzle here.' : why),
      !publicInstalled && !query ? h('p.muted', 'Want more? Install the Lichess puzzle set in Setup and you\'ll get puzzles matched to your weak spots whenever your own run out.') : null,
      h('div.row',
        h('a.btn.primary', { href: none ? '#/setup' : '#/play' }, none ? 'Set up' : 'Play a training game'),
        publicInstalled && !data.offline ? pickLink('a.btn', new URLSearchParams('mode=streak'), '⚡ Try a streak') : null,
        !publicInstalled && !query ? h('a.btn', { href: '#/setup' }, 'Get Lichess puzzles') : null))));
    return () => line.close();
  }
  if (!data.offline) setTimeout(refillQueue, 1500);
  // no questions against the clock, nor offline (the engine that finds the threat is on GM)
  const asking = think && !limit && !!p && !data.offline;
  return puzzleView(main, p, { params, limit, drill, mode, asking, theme, sheetOpts, offline: !!data.offline, redraw });
}

async function showStreak(main, params, { redraw, isCurrent }) {
  // a finished run starts again when you come back; so does another player's
  if (!run || run.over || run.user !== me()) run = newRun();
  const sheetOpts = { think: null, counts: null, publicInstalled: true };
  if (run.current) { // left before answering: the same puzzle, not a new one
    return puzzleView(main, run.current, { params, limit: 0, mode: 'streak', asking: false, sheetOpts, streak: run, redraw });
  }
  let data;
  try {
    data = await api(`/puzzles/streak/next?solved=${run.solved}&skip=${encodeURIComponent(run.skip.slice(-100).join(','))}`,
      undefined, { timeoutMs: offlineNow ? 4000 : 12000 });
    if (!isCurrent()) return null; // a newer call deals the puzzle: this one mustn't skip or keep it
    offlineNow = false;
  } catch (e) {
    if (!isCurrent()) return null;
    if (!isNetworkError(e)) throw e;
    offlineNow = true;
    const line = topLine(params, h('h1.train-title', 'Streak'), sheetOpts);
    mount(main, h('div.stack.train', line.el, h('div.card.empty.stack', h('h2', 'You\'re offline'),
      h('p.muted', 'The streak needs GM to pick each puzzle. Your run is kept: carry on when you\'re back online.'),
      h('div.row', h('button.btn.primary', { type: 'button', onclick: redraw }, '↻ Try again')))));
    return () => line.close();
  }
  run.best = Math.max(run.best, data.best ?? 0);
  if (!data.publicInstalled || !data.puzzle) {
    const line = topLine(params, h('h1.train-title', 'Streak'), { ...sheetOpts, publicInstalled: data.publicInstalled });
    mount(main, h('div.stack.train', line.el, h('div.card.empty.stack',
      h('h2', data.publicInstalled ? 'No more puzzles at this level' : 'The streak needs the Lichess puzzles'),
      h('p.muted', data.publicInstalled
        ? `You've seen every puzzle near this rating. That's a run of ${run.solved}: impressive.`
        : 'Streak puzzles come from the free Lichess puzzle set (about 30,000 puzzles, from easy to very hard). Install it once in Setup; it takes a minute or two.'),
      h('div.row',
        data.publicInstalled ? null : h('a.btn.primary', { href: '#/setup' }, 'Install Lichess puzzles'),
        pickLink('a.btn', new URLSearchParams(), 'Your own puzzles')))));
    return () => line.close();
  }
  run.skip.push(String(data.puzzle.id));
  run.current = data.puzzle;
  return puzzleView(main, data.puzzle, { params, limit: 0, mode: 'streak', asking: false, sheetOpts, streak: run, redraw });
}

function puzzleView(main, p, { params, limit, drill, mode, asking, theme, sheetOpts, offline, streak, redraw }) {
  const isPublic = p.kind === 'public';
  let started = performance.now();
  let answered = false;
  // the page was left: an answer still on its way mustn't draw here or count again (a new view of the same
  // streak puzzle may be showing it now)
  let disposed = false;
  const feedback = h('div.feedback-slot'); // scrolled to after an answer, clear of the tab bar (style.css)
  const lines = h('div.stack');
  const actions = h('div.action-bar.train-actions'); // sticky above the tab bar: what you can do now
  const board = createBoard({ orientation: p.color, askPromotion: true, onMove: (uci, san) => answer(uci, san) });
  // a new puzzle starts at the top; offline the router can't load, so the page redraws itself
  const next = () => {
    if (streak?.over) return;
    if (offlineNow || offline) return redraw();
    scrollTo(0, 0);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  };
  const attemptUrl = isPublic ? `/public/${p.id}/attempt` : `/puzzles/${p.id}/attempt`;
  // the first (recorded) answer to this puzzle, however often it's sent (a streak puzzle keeps it if you leave and come back)
  const attemptId = streak ? (streak.attemptId ??= newAttemptId()) : newAttemptId();
  const owner = me(); // the player this puzzle was dealt to

  // ---- timed mode ----
  const timerBar = h('div', { style: 'width:100%' });
  const timerText = h('span.small.muted');
  let timer = null;
  // the clock stops while a move is being checked: a move made in time is never thrown away
  let pausedAt = null;
  const pauseTimer = () => { pausedAt ??= performance.now(); };
  const resumeTimer = () => { if (pausedAt != null) { started += performance.now() - pausedAt; pausedAt = null; } };
  if (limit) {
    timer = setInterval(() => {
      if (pausedAt != null || busy) return;
      const left = limit - (performance.now() - started) / 1000;
      timerBar.style.width = `${Math.max(0, (100 * left) / limit)}%`;
      timerBar.style.background = left < limit / 4 ? 'var(--blunder, #dc2626)' : 'var(--accent)';
      timerText.textContent = `${Math.max(0, Math.ceil(left))}s`;
      if (left <= 0) { clearInterval(timer); if (!answered) answer(null, null, true); }
    }, 100);
  }
  const stopTimer = () => clearInterval(timer);

  // where the puzzle comes from: one muted line, the full story behind "more"
  const opponent = p.color === 'w' ? p.black : p.white;
  const short = p.transfer ? `Same idea as a puzzle you missed against ${p.transfer.opponent}`
    : streak ? `Lichess puzzle · rating ${p.rating}`
    : isPublic ? `Lichess puzzle · rating ${p.rating}${theme ? ` · ${themeLabel(theme).toLowerCase()}` : ''}`
    : `Your ${p.time_class ?? ''} game against ${opponent} · move ${moveNumber(p.ply)}`;
  const full = p.transfer
    ? `A new position with the same idea as a puzzle you missed from your game against ${p.transfer.opponent}. Spotting the idea somewhere new is how it sticks; that puzzle comes next. (Lichess puzzle · rating ${p.rating})`
    : streak ? 'Each puzzle you solve makes the next one a little harder. Three misses end the run. Lichess puzzles accept only their move (or any mate in one).'
    : isPublic
    ? `${theme ? `Practising: ${themeLabel(theme).toLowerCase()}.` : 'Picked because it trains what your own games need.'} Lichess puzzles accept only their move (or any mate in one).`
    : [`You went wrong here in your ${p.time_class} game against ${opponent} (${p.opening}), at move ${moveNumber(p.ply)}.`,
        drill ? ` You had ${fmtClock(p.clock_before)} left${p.increment ? ` (+${p.increment}s a move)` : ''}; to last about ${MOVES_TO_GO} more moves, that's ${limit}s for this one.` : ''];
  const context = h('details.train-context',
    h('summary', h('span', short), h('span.more', 'more')),
    h('p.small.muted', { style: 'margin:6px 0 0' }, full),
    h('div.chips',
      isPublic ? (p.themes ?? []).slice(0, 4).map((t) => h('span.badge', themeLabel(t).toLowerCase())) : h('span.badge', p.phase),
      p.reps ? h('span.badge', `review #${p.reps + 1}`) : h('span.badge', 'new'),
      limit ? h('span.badge', `${drill ? '⏰' : '⏱'} ${limit}s`) : null));

  const threatBox = h('div', { style: 'display:contents' }); // no gap in the side column when empty
  // the line above the board says what to do and how a try went, so a wrong move never scrolls the board away
  const toMove = () => [`${colorName(p.color)} to move`, h('span.small.muted',
    drill ? ` · you had ${fmtClock(p.clock_before)} left: ${limit}s`
      : streak ? ` · ${p.rating}`
      : p.reps ? ` · review #${p.reps + 1}` : ' · new')];
  const smPrompt = h('div.prompt.train-status', asking ? 'First, answer the question below' : toMove());
  const line = topLine(params, smPrompt, sheetOpts);
  const streakBar = streak ? h('div.streak-bar') : null;
  const drawStreak = () => streakBar && mount(streakBar,
    h('span', h('strong', `⚡ ${streak.solved}`), ' solved'),
    h('span.hearts', { 'aria-label': `${streak.lives} of ${STREAK_LIVES} lives left` }, hearts(streak.lives)),
    h('span.muted', `best ${Math.max(streak.best, streak.solved)}`));
  drawStreak();
  mount(main, h('div.stack.train',
    h('div.row.hide-sm.train-head', h('h1', { style: 'margin:0' }, streak ? 'Puzzle streak' : 'Train'),
      sheetOpts.counts && !streak ? h('span.small.muted', `${sheetOpts.counts.due ?? 0} due · ${sheetOpts.counts.fresh ?? 0} new · ${sheetOpts.counts.total ?? 0} total`) : null),
    streakBar,
    line.el,
    limit ? h('div.row', { style: 'gap:10px' }, h('div.bar-eval', { style: 'flex:1' }, timerBar), timerText) : null,
    h('div.board-layout', board.el, h('div.side',
      threatBox, // beside the board on wide screens, right under it on phones: you need the position to answer
      context,
      feedback, lines, actions))));
  board.show(p.fen, { orientation: p.color, movable: !asking, lastMove: p.last_move });

  // ---- the sticky action bar: Hint / Show answer while solving; Try again after a miss; Next at the end ----
  const solvingActions = () => mount(actions,
    limit || streak ? null : h('button.btn', { type: 'button', onclick: hint, title: 'Hint (h)' }, '💡 Hint'),
    h('button.btn', { type: 'button', onclick: () => answer(null), title: 'Show answer (a)' }, streak ? 'Give up' : 'Show answer'));
  solvingActions();

  // ---- think first: what are they threatening? ----
  let threat = null; // the engine's answer, used again to explain the solution
  if (asking) askThreat();
  async function askThreat() {
    mount(threatBox, h('div.card.stack', h('p.muted', { style: 'margin:0' }, 'Before you move: what is your opponent threatening? Looking…')));
    let q = null;
    let inCheck = false;
    try {
      const r = await api('/threat', { fen: p.fen }, { timeoutMs: 8000 });
      if (answered || disposed) return; // they showed the answer while the engine looked, or left
      threat = r.threat;
      inCheck = r.inCheck;
      q = inCheck ? null : threatQuestion(p.fen, threat?.uci ?? null, { line: threat?.line });
    } catch { /* engine busy, slow or offline: just let them play */ }
    if (answered || disposed) return;
    const go = () => { if (!answered) { board.show(p.fen, { movable: true, lastMove: p.last_move }); mount(smPrompt, toMove()); } };
    if (!q) {
      mount(threatBox, inCheck ? h('div.card', h('p', { style: 'margin:0' }, 'You\'re in check: deal with that first.')) : null);
      go();
      return;
    }
    const pick = (choice) => {
      const right = choice === q.answer;
      if (choice) cue(right ? 'right' : 'wrong');
      const seq = threat ? sanLine(fenAfterPass(p.fen), threat.line) : [];
      mount(threatBox, h(`div.card.stack.feedback.${right ? 'right' : 'wrong'}`,
        h('p', { style: 'margin:0' }, h('strong', right ? '✓ Right. ' : choice ? '✗ Not quite. ' : ''),
          threat ? `They threaten: ${q.answer}.` : 'Nothing serious is threatened, so look for your own best move.'),
        threat && seq.length > 1 ? h('p.small.muted', { style: 'margin:0' }, `If you ignored it: ${seq.join(' ')}`) : null,
        h('p.small', { style: 'margin:0' }, threat ? 'Keep that in mind: your move has to deal with it, or do something even stronger.' : 'Now: checks, captures and threats for you.')));
      if (threat && !answered) { board.show(p.fen, { movable: true, lastMove: p.last_move, shapes: [arrow(threat.uci, 'red')] }); mount(smPrompt, toMove()); }
      else go();
      // the question sits under the board on a phone: bring the board (and the line above it) back for the move
      const anchor = line.el.offsetParent ? line.el : board.el;
      if (anchor.getBoundingClientRect().top < headerBottom()) anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    mount(threatBox, h('div.card.stack',
      h('p', { style: 'margin:0' }, h('strong', 'Before you move: '), 'what is your opponent threatening?'),
      h('div.stack', { style: 'gap:6px' }, q.options.map((o) => h('button.btn.choice', { type: 'button', onclick: () => pick(o) }, o))),
      h('button.btn', { type: 'button', style: 'align-self:flex-start', onclick: () => pick(null) }, 'Not sure: show me')));
  }
  const fenAfterPass = (fen) => { const parts = fen.split(' '); parts[1] = parts[1] === 'w' ? 'b' : 'w'; parts[3] = '-'; return parts.join(' '); };

  // clues get more specific with each Hint tap or wrong try: the idea, then the piece, then the square
  let clueLevel = 0;
  const nextClue = () => {
    clueLevel = Math.min(clueLevel + 1, 3);
    return clue(p.fen, p.best_line?.uci ?? p.solutions, {
      tags: p.tags ?? [], themes: p.themes ?? [], lastMove: p.last_move, threatUci: threat?.uci, level: clueLevel,
    });
  };
  const clueShapes = (c) => c.squares.map((sq) => ({ orig: sq, brush: 'yellow' }));
  let hinted = false; // a solve after a clue isn't clean: the server schedules it sooner
  function hint() {
    if (answered || limit || streak) return;
    if (!first) hinted = true;
    const c = nextClue();
    mount(feedback, h('div.feedback.stack', h('p', { style: 'margin:0' }, h('strong', 'Clue: '), c.text)));
    mount(smPrompt, h('span', '💡 '), h('span.small', c.text));
    board.cg.setAutoShapes(clueShapes(c));
  }

  let tries = 0;
  let busy = false;
  let first = null; // the recorded first attempt; it decides when the puzzle comes back
  let reported = false; // a streak counts each puzzle once, whatever you do after

  let giveUpWaiting = false; // Show answer tapped while a move was being checked
  // the server answered with an error: put the puzzle back as it was and offer to send it again
  function failed(again) {
    mount(smPrompt, h('span.cls.blunder', 'Couldn\'t reach GM — try again'));
    mount(feedback, h('div.feedback.wrong.stack',
      h('p', { style: 'margin:0' }, 'Couldn\'t reach GM — try again.'),
      h('div.row', h('button.btn.primary', { type: 'button', onclick: () => { mount(feedback); again(); } }, '↻ Try again'))));
  }
  /**
   * Send an answer. With no network (and not in a streak, which needs GM), the puzzle is judged here and the
   * first answer is kept to send later with when it happened.
   */
  async function send(body, uci) {
    if (!body.retry) body = { ...body, attemptId };
    try {
      // a kept puzzle, or no network a moment ago: don't wait long before judging it here
      const r = await api(attemptUrl, body, { as: owner, timeoutMs: offlineNow || offline ? 4000 : 15000 });
      offlineNow = false;
      return r;
    } catch (e) {
      if (!isNetworkError(e) || streak) throw e;
      offlineNow = true;
      let unsaved = false;
      if (!body.retry && !queueAttempt(store, owner, attemptUrl, body)) {
        // the device's storage refused it: keep it in this page until GM can be reached
        queueAttempt(memStore, owner, attemptUrl, body);
        unsaved = true;
      }
      line.showNote();
      return { ...(uci ? judgeOffline(p, uci) : { correct: false, how: 'gave-up', offline: true }), unsaved };
    }
  }
  async function answer(uci, san, timedOut = false) {
    if (answered) return;
    if (busy) { if (!uci && !timedOut) giveUpWaiting = true; return; }
    busy = true;
    try {
      const ms = Math.round(performance.now() - started);
      if (!uci) { // Show answer, or the clock ran out
        answered = true;
        stopTimer();
        if (!first) {
          try {
            first = await send(isPublic ? { giveUp: true, ms, mode, forPuzzle: p.transfer?.for } : { uci: p.played_uci, ms, mode });
          } catch {
            if (disposed) return;
            answered = false;
            giveUpWaiting = false;
            return failed(() => answer(null, null, timedOut));
          }
          mySession().tried++;
          if (first.already && first.correct) mySession().solved++;
          doneOffline(p.id, owner);
          if (disposed) return;
          // a move sent earlier reached GM (its reply was lost): that answer counted, not this give-up
          if (first.already) return showResult(alreadyAnswered(first));
        }
        if (disposed) return;
        return showResult({ correct: false, gaveUp: true, timedOut, schedule: first.schedule, offline: first.offline, unsaved: first.unsaved });
      }
      pauseTimer(); // resumed in `finally` if the puzzle goes on (a wrong try, or it couldn't be sent)
      board.show(afterMove(p.fen, uci), { lastMove: uci }); // every try is from the puzzle position
      mount(feedback, h('p.muted', `Checking ${san}…`));
      mount(smPrompt, h('span.muted', `Checking ${san}…`));
      let result;
      try {
        result = await send({ uci, ms, retry: !!first, hinted: !first && hinted, mode, forPuzzle: p.transfer?.for }, uci);
      } catch {
        if (answered || disposed) return;
        giveUpWaiting = false;
        board.show(p.fen, { movable: true, lastMove: p.last_move });
        return failed(() => answer(uci, san));
      }
      if (answered) return; // shown the answer meanwhile
      tries++;
      if (!first) {
        first = result;
        mySession().tried++;
        if (result.correct && !hinted) mySession().solved++;
        doneOffline(p.id, owner);
      }
      if (disposed) return; // left meanwhile: the answer is recorded, but nothing more happens here
      // the server already had an answer for this puzzle (an earlier send whose reply was lost, perhaps of
      // another move, or from a view you left): that one counted, so the puzzle ends with its verdict
      if (result.already) {
        answered = true;
        stopTimer();
        return showResult(alreadyAnswered(result));
      }
      if (result.correct) {
        answered = true;
        stopTimer();
        return showResult({ ...result, schedule: first.schedule, unsaved: first.unsaved, seconds: ms / 1000 }, san);
      }
      // in a streak the first move decides: a miss costs a life and shows the answer
      if (streak && !reported) {
        answered = true;
        return showResult({ ...result, schedule: first.schedule, missed: true, uci }, san);
      }
      showWrong(uci, san, result);
    } finally {
      busy = false;
      if (!answered && !disposed) resumeTimer();
      if (giveUpWaiting && !answered && !disposed) { giveUpWaiting = false; answer(null); } // the tap wasn't lost
    }
  }

  // After seeing the answer, play the position again yourself (not recorded, no clock).
  function retryPuzzle() {
    clearTimeout(resetTimer);
    answered = false;
    clueLevel = 0;
    tries = 0;
    hinted = false;
    started = performance.now();
    mount(smPrompt, toMove());
    mount(feedback); mount(lines);
    solvingActions();
    board.show(p.fen, { movable: true, lastMove: p.last_move });
    board.el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  let resetTimer = null;
  let resetNow = null; // a wrong try: put the position back straight away (Try again, or r)
  function showWrong(uci, san, r) {
    clearTimeout(resetTimer);
    cue('wrong');
    const c = limit ? null : nextClue();
    // one line, so the board under it doesn't jump on every try
    mount(smPrompt, h('span.cls.blunder', `✗ ${san} isn't it`), h('span.small', limit ? ' · try again' : ` · ${c.text}`));
    const unchecked = r.how === 'unchecked';
    mount(feedback, h('div.feedback.wrong.stack',
      h('div.prompt.cls.blunder', `✗ ${san} isn't it${tries > 1 ? ` (try ${tries})` : ''}`),
      unchecked
        ? h('p', `${san} isn't the move this puzzle expects. You're offline, so other good moves can't be checked yet: GM checks your first move when you're back.`)
        : h('p', (r.how === 'repeated-game-move' ? 'That\'s the move you played in the game. ' : '') + consequence(r, p.win_after_best, { fen: p.fen, uci })),
      c ? h('p', h('strong', 'Clue: '), c.text) : null,
      h('p.small.muted', 'The board resets by itself, so you can also just play another move. Only your first try counts for the schedule.')));
    // let the wrong move register on the board, then put the position back with the clue on it
    const shapes = [arrow(uci, 'red'), ...(c ? clueShapes(c) : [])];
    const reset = () => { if (!answered) board.show(p.fen, { movable: true, shapes, lastMove: p.last_move }); };
    resetNow = () => { clearTimeout(resetTimer); reset(); board.el.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
    resetTimer = setTimeout(reset, 900);
    mount(actions,
      h('button.btn.primary', { type: 'button', onclick: resetNow, title: 'Try again (r)' }, '↺ Try again'),
      h('button.btn', { type: 'button', onclick: () => answer(null), title: 'Show answer (a)' }, 'Show answer'));
  }

  function showResult(r, san) {
    clearTimeout(resetTimer); // a wrong try's reset mustn't redraw its arrow later
    resetNow = null;
    const best = p.best_line;
    mount(threatBox);
    cue(r.correct ? 'right' : 'wrong');
    mount(smPrompt, r.already ? h(`span${r.correct ? '.ok' : ''}`, `${r.correct ? '✓' : '✗'} Your first answer counted · the answer: ${best.san[0]}`)
      : r.correct ? h('span.ok', `✓ ${san}: correct`) : h('span', `The answer: ${best.san[0]}`));
    // why the answer works, in words (the engine's line alone doesn't say)
    const reasons = whyItWorks(p.fen, best.uci, { maxPlies: isPublic ? 20 : 6, threatUci: threat?.uci });
    const why = reasons.length
      ? h('div.stack', { style: 'gap:4px' }, h('strong', `Why ${best.san[0]} works`), reasons.map((t) => h('p', { style: 'margin:0' }, t)))
      : !isPublic ? h('p', { style: 'margin:0' }, `${keeps(best.san[0], p.win_after_best)} Step through the best line below to see how.`) : null;
    const fast = r.correct && r.seconds != null ? ` in ${r.seconds.toFixed(1)}s` : '';
    const verdict = r.already // the first answer sent counted, not the move just made: say so, not "✓ <move>"
      ? h(`div.feedback.${r.correct ? 'right' : 'wrong'}.stack`,
          h(`div.prompt${r.correct ? '.ok' : '.cls.blunder'}`, r.heading),
          h('p', { style: 'margin:0' }, `The answer is ${best.san[0]}.`),
          why)
      : r.correct
      ? h('div.feedback.right.stack',
          h('div.prompt.ok', tries > 1 ? `✓ ${san} — found it on try ${tries}${fast}` : hinted ? `✓ ${san} — correct, with a hint${fast}` : `✓ ${san} — correct${fast}!`),
          hinted && tries <= 1 ? h('p.small.muted', 'Solved with a hint, so it comes back sooner. Next time, try it without one.') : null,
          r.how === 'engine' ? h('p.small.muted', `The engine's top choice was ${best.san[0]}, but ${san} is just as good.`) : null,
          why)
      : h('div.feedback.wrong.stack',
          h('div.prompt.cls.blunder', r.timedOut ? `⏱ Time's up. The answer was ${best.san[0]}`
            : r.missed ? `✗ ${san} isn't it. The answer was ${best.san[0]}` : `The answer was ${best.san[0]}`),
          r.missed && r.how !== 'unchecked' && r.winAfter != null ? h('p', { style: 'margin:0' }, consequence(r, p.win_after_best, { fen: p.fen, uci: r.uci })) : null,
          r.timedOut ? h('p.small', drill
            ? 'In the game you\'d have had to move by now. When you\'re short of time, play the first safe move that doesn\'t hang anything: checks, captures and threats first.'
            : 'In a real game, a decent move in time beats a perfect move too late. Look at checks, captures and threats first; they are usually where the answer is.') : null,
          why);

    // the streak: count this puzzle once (the first answer), end the run on the third miss
    let streakNote = null;
    if (streak && !reported) {
      reported = true;
      if (streak.current?.id === p.id) { streak.current = null; streak.attemptId = null; } // answered: coming back deals the next one
    }
    // once per puzzle, whichever view answers; an answer GM already had counts with its recorded verdict
    const counted = streak ? countStreak(streak, p.id, r.already ? r.correct : !!r.correct && tries <= 1) : null;
    if (streak && counted !== streak) {
      Object.assign(streak, counted);
      drawStreak();
      if (streak.over) {
        cue('end');
        streakNote = h('div.card.stack.streak-over', h('p.prompt', { style: 'margin:0' }, `Streak over: ${streak.solved} solved`), h('p.small.muted', { style: 'margin:0' }, 'Saving…'));
        // saved for the player who ran it, never for someone chosen since
        (streak.user === me() ? api('/puzzles/streak/end', { score: streak.solved }, { as: streak.user }) : Promise.reject(new Error('player changed'))).then((e) => {
          streak.best = e.best;
          drawStreak();
          mount(streakNote, h('p.prompt', { style: 'margin:0' }, `Streak over: ${streak.solved} solved`),
            h('p', { style: 'margin:0' }, e.newBest ? `🎉 A new best!${e.previous ? ` Your old best was ${e.previous}.` : ''}`
              : `Your best: ${e.best}. ${streak.solved && streak.solved >= e.best - 2 ? 'So close!' : 'Before each move: checks, captures and threats. Streaks grow with practice.'}`));
        }, () => mount(streakNote, h('p.prompt', { style: 'margin:0' }, `Streak over: ${streak.solved} solved`), h('p.small.muted', { style: 'margin:0' }, 'Couldn\'t save your best: you look offline.')));
      }
    }

    const links = h('div.row',
      isPublic ? null : h('a.btn', { href: `#/game/${encodeURIComponent(p.game_id)}?ply=${p.ply}` }, 'Open game'),
      p.game_url ? h('a.btn', { href: p.game_url, target: '_blank', rel: 'noopener' }, isPublic ? 'Lichess ↗' : p.game_url.includes('lichess') ? 'Lichess ↗' : 'Chess.com ↗') : null,
      streak || r.offline ? null : sharePuzzleButton(p));
    const review = streak ? null
      : r.unsaved ? h('p.small.error', 'Couldn\'t save this answer on the device — keep GM open until you\'re back online.')
      : r.offline || !r.schedule ? h('p.small.muted', 'You\'re offline: GM records this answer and schedules the next review when you\'re back.')
      : h('p.small.muted', `Next review in ${when(r.schedule.dueAt - Date.now())}.`);
    const again = () => { run = null; scrollTo(0, 0); redraw(); };
    if (streak?.over) {
      mount(actions,
        h('button.btn.primary', { type: 'button', onclick: again, id: 'next-btn' }, '⚡ Again'),
        h('button.btn', { type: 'button', onclick: retryPuzzle }, '↺ Play it yourself'),
        h('button.btn', { type: 'button', onclick: () => {
          run = null;
          setPref('train', { mode: null, theme: null });
          scrollTo(0, 0);
          if (location.hash === '#/train') window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = '#/train';
        } }, 'Done'));
    } else {
      mount(actions,
        !r.correct ? h('button.btn', { type: 'button', onclick: retryPuzzle, title: 'Retry (r)' }, '↺ Play it yourself') : null,
        h('button.btn.primary', { type: 'button', onclick: next, id: 'next-btn', title: 'Next (n)' }, streak ? 'Next →' : 'Next puzzle →'));
    }

    if (isPublic) {
      mount(feedback, h('div.stack', streakNote, verdict, h('div.card.stack', review, links)));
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
          review, links)));
      const bestPlayer = linePlayer(board, p.fen, best.uci, { startPly: p.ply, label: 'Best line' });
      const refPlayer = linePlayer(board, played.fen(), p.refutation.uci, { startPly: p.ply + 1, label: `What happens after ${p.played_san}` });
      mount(lines, h('div.card.stack', bestPlayer.el), h('div.card.stack', refPlayer.el));
      board.show(p.fen, { shapes: [arrow(best.uci[0], 'green'), arrow(p.played_uci, 'red')] });
    }
    const playedMove = isPublic ? null : p.played_uci;
    lines.append(askPanel(() => ({
      fen: p.fen, played: playedMove,
      suggestions: [`Why is ${best.san[0]} best?`, ...(isPublic ? [] : [`Why is ${p.played_san} bad?`]), ...(san && san !== best.san[0] ? [`Why not ${san}?`] : [])],
    })));
    document.getElementById('next-btn')?.focus({ preventScroll: true });
    feedback.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  // ---- keyboard (desktop): h hint, a show answer, r retry, n next ----
  const unlist = dom.registerShortcuts?.('Train', [
    ...(limit || streak ? [] : [{ key: 'h', label: 'Hint' }]),
    { key: 'a', label: streak ? 'Give up' : 'Show answer' },
    { key: 'r', label: 'Retry the puzzle' },
    { key: 'n', label: 'Next puzzle' },
  ]);
  const typing = dom.isTyping ?? ((e) => e.target.closest?.('input, select, textarea') || e.metaKey || e.ctrlKey || e.altKey);
  const onKey = (e) => {
    if (typing(e) || e.repeat) return; // typing in Ask GM
    const k = e.key.toLowerCase();
    if (k === 'n' && answered) next();
    else if (k === 'h' && !answered) hint();
    else if (k === 'a' && !answered && !(streak && busy)) answer(null);
    else if (k === 'r') { if (answered) retryPuzzle(); else resetNow?.(); }
  };
  window.addEventListener('keydown', onKey);
  return () => {
    if (disposed) return; // once only
    disposed = true; stopTimer(); clearTimeout(resetTimer); window.removeEventListener('keydown', onKey); line.close(); unlist?.();
  };
}
