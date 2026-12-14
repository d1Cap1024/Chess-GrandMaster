// Playing with friends on the same GM: send someone a puzzle (yours, a Lichess one, or a position from a
// game), and puzzle races: the same ten Lichess puzzles for both players, each solved on their own time.
// Only players who share their numbers (profiles.share_stats) can be sent things or challenged.
import { Chess } from 'chess.js';
import { toTrainPuzzle } from './publicPuzzles.js';
import { schedule } from './srs.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS shares (
  id INTEGER PRIMARY KEY AUTOINCREMENT, sender TEXT NOT NULL, recipient TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT,
  puzzle TEXT NOT NULL, note TEXT, created_at INT NOT NULL, answered_at INT, correct INT, ms INT, move_uci TEXT
);
CREATE INDEX IF NOT EXISTS shares_recipient ON shares (recipient, created_at);
CREATE TABLE IF NOT EXISTS races (
  id INTEGER PRIMARY KEY AUTOINCREMENT, challenger TEXT NOT NULL, opponent TEXT NOT NULL, puzzles TEXT NOT NULL, created_at INT NOT NULL
);
CREATE TABLE IF NOT EXISTS race_entries (
  race_id INT NOT NULL, username TEXT NOT NULL, answers TEXT NOT NULL DEFAULT '[]', started_at INT, finished_at INT,
  PRIMARY KEY (race_id, username)
);
`;

export const RACE_SIZE = 10;
const MAX_MS = 10 * 60_000; // one answer can't count for more than ten minutes
const DAY = 86_400_000;

const fail = (status, message) => Object.assign(new Error(message), { status });

const ready = new WeakSet();
/** Create the tables once per database (every function here calls it, so tests and old databases just work). */
export function initSocial(store) {
  if (!ready.has(store)) {
    store.db.exec(SCHEMA);
    // added later: each race's frozen puzzles, and when each player was shown their current puzzle
    const has = (table, col) => store.db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
    if (!has('races', 'snapshots')) store.db.exec('ALTER TABLE races ADD COLUMN snapshots TEXT');
    if (!has('race_entries', 'served_at')) store.db.exec('ALTER TABLE race_entries ADD COLUMN served_at INT');
    ready.add(store);
  }
  return store;
}

/** Who you can send things to: everyone else on this GM who shares their numbers. */
export function friends(store, me) {
  return store.profiles().filter((p) => p.username !== me && p.share_stats).map((p) => ({ username: p.username }));
}
function needFriend(store, me, other) {
  const u = String(other ?? '').trim().toLowerCase();
  if (!friends(store, me).some((f) => f.username === u)) throw fail(404, 'That player isn\'t on this GM, or doesn\'t share their numbers');
  return u;
}

/** Is `uci` an answer to `p` ({ fen, solutions })? One of its solutions, or any mate in one. */
export function judge(p, uci) {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(String(uci))) throw fail(400, 'Bad move');
  if (p.solutions.includes(uci)) return true;
  const chess = new Chess(p.fen);
  try { chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { throw fail(400, 'Illegal move'); }
  return chess.isCheckmate();
}

/**
 * The position to send, frozen as it is now: { fen, color, last_move, solutions, best_line, rating, themes, about }.
 * source: { kind: 'own', id } (your puzzle), { kind: 'public', id } (a Lichess puzzle, 'L-…' or bare id),
 * or { kind: 'game', gameId, ply } (a move of yours in a game: find the move the engine preferred).
 */
export function snapshot(store, me, source = {}) {
  if (source.kind === 'own') {
    const p = store.getPuzzle(Number(source.id));
    if (!p || p.owner !== me) throw fail(404, 'Puzzle not found');
    return { ref: String(p.id), puzzle: { fen: p.fen, color: p.color, last_move: null, solutions: p.solutions, best_line: p.best_line,
      rating: null, themes: [], about: `A position from a ${p.time_class ?? ''} game${p.opening ? ` (${p.opening})` : ''}`.replace('  ', ' ') } };
  }
  if (source.kind === 'public') {
    const row = store.getPublic(me, String(source.id ?? '').replace(/^L-/, ''));
    if (!row) throw fail(404, 'Puzzle not found');
    const p = toTrainPuzzle(row);
    return { ref: p.id, puzzle: { fen: p.fen, color: p.color, last_move: p.last_move, solutions: p.solutions, best_line: p.best_line,
      rating: p.rating, themes: p.themes, about: `Lichess puzzle · rating ${p.rating}` } };
  }
  if (source.kind === 'game') {
    const g = store.getGame(String(source.gameId ?? ''));
    if (!g || g.game.username !== me) throw fail(404, 'Game not found');
    const m = g.moves.find((x) => x.ply === Number(source.ply));
    if (!m?.best_uci || !m.fen_before) throw fail(400, 'This move has no analysis to share');
    const prev = g.moves.find((x) => x.ply === m.ply - 1);
    const pv = String(m.pv ?? '').split(' ').filter(Boolean);
    const line = pv[0] === m.best_uci ? pv : [m.best_uci];
    return { ref: `${g.game.id}#${m.ply}`, puzzle: { fen: m.fen_before, color: m.color, last_move: prev?.uci ?? null, solutions: [m.best_uci],
      best_line: { uci: line, san: sanLine(m.fen_before, line) }, rating: null, themes: [],
      about: `A position from a ${g.game.time_class ?? ''} game${g.game.opening ? ` (${g.game.opening})` : ''}`.replace('  ', ' ') } };
  }
  throw fail(400, 'Unknown puzzle');
}
function sanLine(fen, ucis) {
  const c = new Chess(fen);
  const out = [];
  for (const u of ucis) {
    try { out.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); } catch { break; }
  }
  return out;
}

/** Send a puzzle to a friend. The same unsolved puzzle isn't sent twice. Returns the share (created: false when it was already open). */
export function sendShare(store, me, to, source, { note = null, now = Date.now() } = {}) {
  initSocial(store);
  const recipient = needFriend(store, me, to);
  const { ref, puzzle } = snapshot(store, me, source);
  const open = store.get(`SELECT id FROM shares WHERE sender = ? AND recipient = ? AND ref = ? AND answered_at IS NULL`, me, recipient, ref);
  if (open) return { ...shareFor(store, open.id, me), created: false };
  const id = Number(store.db.prepare(`INSERT INTO shares (sender, recipient, kind, ref, puzzle, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(me, recipient, source.kind, ref, JSON.stringify(puzzle), note ? String(note).slice(0, 200) : null, now).lastInsertRowid);
  return { ...shareFor(store, id, me), created: true };
}

/** One share as its sender or recipient sees it: the answer only once it has been tried. */
export function shareFor(store, id, me) {
  initSocial(store);
  const r = store.get('SELECT * FROM shares WHERE id = ?', Number(id));
  if (!r || (r.sender !== me && r.recipient !== me)) throw fail(404, 'Puzzle not found');
  const p = JSON.parse(r.puzzle);
  const answered = r.answered_at != null;
  return {
    id: r.id, sender: r.sender, recipient: r.recipient, kind: r.kind, note: r.note, created_at: r.created_at,
    answered, correct: answered ? !!r.correct : null, ms: r.ms,
    puzzle: { fen: p.fen, color: p.color, last_move: p.last_move, rating: p.rating, themes: p.themes, about: p.about,
      ...(answered || r.sender === me ? { solutions: p.solutions, best_line: p.best_line } : {}) },
  };
}

/** The recipient's answer: judged, saved once (the first try counts), and the solution shown. */
export function answerShare(store, id, me, uci, ms, now = Date.now()) {
  initSocial(store);
  const r = store.get('SELECT * FROM shares WHERE id = ?', Number(id));
  if (!r || r.recipient !== me) throw fail(404, 'Puzzle not found');
  const p = JSON.parse(r.puzzle);
  const correct = judge(p, uci);
  if (r.answered_at == null) {
    store.db.prepare('UPDATE shares SET answered_at = ?, correct = ?, ms = ?, move_uci = ? WHERE id = ?')
      .run(now, correct ? 1 : 0, clampMs(ms), uci, r.id);
    store.logActivity(me, 'shared', now);
  }
  return { correct, first: r.answered_at == null, solutions: p.solutions, best_line: p.best_line };
}
const clampMs = (ms) => (Number.isFinite(Number(ms)) ? Math.max(0, Math.min(MAX_MS, Math.round(Number(ms)))) : null);

// ---- puzzle races ----

/**
 * Ten Lichess puzzles near `rating` (both players' level), easiest first. Widens the window until there
 * are enough. Throws when the Lichess set isn't installed.
 */
export function pickRacePuzzles(store, rating, n = RACE_SIZE) {
  if (store.publicCount() < n) throw fail(409, 'Puzzle races use the Lichess puzzle set. Install it in Setup (Lichess puzzles → Download) first.');
  const ids = new Set();
  for (const w of [150, 300, 600, 5000]) {
    for (const r of store.all('SELECT id FROM public_puzzles WHERE rating BETWEEN ? AND ? ORDER BY random() LIMIT ?', rating - w, rating + w, n)) {
      if (ids.size < n) ids.add(r.id);
    }
    if (ids.size >= n) break;
  }
  return store.all(`SELECT id, rating FROM public_puzzles WHERE id IN (${[...ids].map(() => '?').join(',')}) ORDER BY rating`, ...ids).map((r) => r.id);
}

/**
 * A race puzzle frozen as it is now (the Lichess set can be replaced in Setup while a race is open):
 * everything the race page and judging need. null when the puzzle is gone.
 */
function raceSnapshot(row) {
  if (!row) return null;
  const p = toTrainPuzzle(row);
  return { id: row.id, fen: p.fen, color: p.color, last_move: p.last_move, solutions: p.solutions, best_line: p.best_line,
    rating: p.rating, themes: p.themes };
}

/** Challenge a friend. `rating`: the puzzle level for the two of you. */
/** How long an unplayed race between two players keeps them from starting another (as in the inbox). */
const RACE_OPEN_MS = 14 * DAY;

/**
 * The race `me` and `opponent` already have going (either one challenged, not both finished, made in the
 * last two weeks), or null. One open race per pair at a time: a second Challenge returns this one.
 */
export function openRace(store, me, opponent, now = Date.now()) {
  initSocial(store);
  const them = needFriend(store, me, opponent);
  const row = store.get(`SELECT r.id FROM races r WHERE ((r.challenger = ? AND r.opponent = ?) OR (r.challenger = ? AND r.opponent = ?))
    AND r.created_at >= ? AND EXISTS (SELECT 1 FROM race_entries e WHERE e.race_id = r.id AND e.finished_at IS NULL)
    ORDER BY r.created_at DESC LIMIT 1`, me, them, them, me, now - RACE_OPEN_MS);
  return row ? row.id : null;
}

/** A new race between `me` and `opponent`, or the open one they already have (see openRace). Returns its id. */
export function createRace(store, me, opponent, { rating = 1300, now = Date.now() } = {}) {
  initSocial(store);
  const them = needFriend(store, me, opponent);
  const open = openRace(store, me, them, now);
  if (open != null) return open;
  const puzzles = pickRacePuzzles(store, rating);
  const snapshots = puzzles.map((pid) => raceSnapshot(store.getPublic(me, pid)));
  const id = Number(store.db.prepare('INSERT INTO races (challenger, opponent, puzzles, snapshots, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(me, them, JSON.stringify(puzzles), JSON.stringify(snapshots), now).lastInsertRowid);
  for (const u of [me, them]) store.db.prepare('INSERT INTO race_entries (race_id, username) VALUES (?, ?)').run(id, u);
  return id;
}

/**
 * Who is ahead: most puzzles solved, then the least total time. Players who haven't finished come last
 * (in the order they are going). Each: { username, solved, answered, ms, done, place }.
 */
export function standings(entries, size = RACE_SIZE) {
  const rows = entries.map((e) => {
    const answers = Array.isArray(e.answers) ? e.answers : JSON.parse(e.answers ?? '[]');
    return { username: e.username, solved: answers.filter((a) => a.correct).length, answered: answers.length,
      ms: answers.reduce((a, x) => a + (x.ms ?? 0), 0), done: answers.length >= size };
  });
  rows.sort((a, b) => b.done - a.done || b.solved - a.solved || a.ms - b.ms || b.answered - a.answered);
  let place = 0;
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    if (!prev || !r.done || prev.solved !== r.solved || prev.ms !== r.ms || !prev.done) place = i + 1;
    r.place = r.done ? place : null;
  });
  return rows;
}

function raceRow(store, id, me, now = Date.now()) {
  initSocial(store);
  const race = store.get('SELECT * FROM races WHERE id = ?', Number(id));
  if (!race || (race.challenger !== me && race.opponent !== me)) throw fail(404, 'Race not found');
  const ids = JSON.parse(race.puzzles);
  if (race.snapshots == null) {
    // a race from before snapshots: freeze what is still installed; the rest are skipped (count as unsolved)
    race.snapshots = JSON.stringify(ids.map((pid) => raceSnapshot(store.getPublic(me, pid))));
    store.db.prepare('UPDATE races SET snapshots = ? WHERE id = ? AND snapshots IS NULL').run(race.snapshots, race.id);
  }
  const snaps = JSON.parse(race.snapshots);
  const entries = store.all('SELECT * FROM race_entries WHERE race_id = ?', race.id).map((e) => ({ ...e, answers: JSON.parse(e.answers) }));
  const mine = entries.find((e) => e.username === me);
  // skip past puzzles that are gone, so the race can still finish
  const answers = withSkips(mine.answers, snaps);
  if (answers.length !== mine.answers.length) {
    const finished = answers.length >= snaps.length;
    mine.answers = answers;
    mine.served_at = null;
    mine.finished_at = finished ? now : null;
    store.db.prepare('UPDATE race_entries SET answers = ?, served_at = NULL, finished_at = ? WHERE race_id = ? AND username = ?')
      .run(JSON.stringify(answers), mine.finished_at, race.id, me);
  }
  return { race, entries, mine, snaps };
}
/** `answers` plus a skipped (unsolved, no time) answer for each missing puzzle next in line. */
function withSkips(answers, snaps) {
  const out = [...answers];
  while (out.length < snaps.length && !snaps[out.length]) out.push({ correct: false, ms: 0, skipped: true });
  return out;
}

/** A race summary for lists: who, when, where you are, and the result once both have finished. */
function summary(race, entries, me) {
  const table = standings(entries, JSON.parse(race.puzzles).length);
  const mine = table.find((r) => r.username === me);
  const theirs = table.find((r) => r.username !== me);
  const finished = table.every((r) => r.done);
  return {
    id: race.id, challenger: race.challenger, opponent: race.challenger === me ? race.opponent : race.challenger,
    created_at: race.created_at, size: JSON.parse(race.puzzles).length,
    you: mine, them: finished || mine?.done ? theirs : { username: theirs?.username, done: theirs?.done, answered: theirs?.answered },
    finished, won: finished ? (mine.place === 1 && theirs.place !== 1 ? true : mine.place === theirs.place ? null : false) : undefined,
    finishedAt: Math.max(0, ...entries.map((e) => e.finished_at ?? 0)) || null,
  };
}

/**
 * A race as one player sees it: their own answers, the puzzles they have answered or are on now (not the
 * ones ahead), and the other player's result only after they finish themselves (no peeking at the target).
 */
export function raceFor(store, id, me, now = Date.now()) {
  const { race, entries, mine, snaps } = raceRow(store, id, me, now);
  const done = mine.answers.length >= snaps.length;
  const puzzles = snaps.map((p, i) => {
    const answered = mine.answers[i];
    const result = answered ? { correct: answered.correct, ms: answered.ms, ...(answered.skipped ? { skipped: true } : {}) } : {};
    if (!p) return { index: i, missing: true, ...result };
    const visible = answered || (i === mine.answers.length && mine.served_at != null);
    return { index: i, rating: p.rating, ...(visible ? { fen: p.fen, color: p.color, last_move: p.last_move } : {}),
      ...(answered ? { ...result, best_line: p.best_line } : {}) };
  });
  return { ...summary(race, entries, me), puzzles, answers: mine.answers, done, current: done ? null : mine.answers.length,
    started: mine.served_at != null };
}

/** Show a player their next puzzle: its clock starts now (a reload doesn't restart it). Returns raceFor. */
export function startRace(store, id, me, now = Date.now()) {
  const { race, mine, snaps } = raceRow(store, id, me, now);
  if (mine.answers.length < snaps.length && mine.served_at == null) {
    store.db.prepare('UPDATE race_entries SET served_at = ? WHERE race_id = ? AND username = ? AND served_at IS NULL').run(now, race.id, me);
  }
  return raceFor(store, id, me, now);
}

/**
 * Answer the next puzzle of a race. Only the next one, once, after startRace showed it. The time is the
 * server's: from when the puzzle was shown until now (whatever the client says).
 */
export function answerRace(store, id, me, index, uci, now = Date.now()) {
  const { race, mine, snaps } = raceRow(store, id, me, now);
  index = Number(index);
  // the same puzzle again (its reply was lost, say): the answer that counted, not a second try
  if (Number.isInteger(index) && index >= 0 && index < mine.answers.length) {
    const a = mine.answers[index];
    return { correct: !!a.correct, ms: a.ms ?? 0, best_line: snaps[index]?.best_line, finished: mine.answers.length >= snaps.length, already: true };
  }
  if (index !== mine.answers.length || index >= snaps.length) throw fail(409, mine.answers.length > index ? 'That puzzle was already answered' : 'Answer the puzzles in order');
  if (mine.served_at == null) throw fail(409, 'Open the puzzle first');
  const p = snaps[index];
  const correct = judge(p, uci);
  const ms = Math.max(0, Math.min(MAX_MS, now - mine.served_at));
  const answers = withSkips([...mine.answers, { correct, ms }], snaps);
  const finished = answers.length >= snaps.length;
  store.db.prepare(`UPDATE race_entries SET answers = ?, started_at = COALESCE(started_at, ?), served_at = NULL, finished_at = ?
    WHERE race_id = ? AND username = ?`).run(JSON.stringify(answers), now, finished ? now : null, race.id, me);
  // a race puzzle is a puzzle: it counts toward today's puzzles and its review schedule (while it is installed)
  const row = store.getPublic(me, p.id);
  if (row) store.recordPublicAttempt(me, row.id, { correct, ms, schedule: schedule(row, correct, now), mode: 'race', now });
  if (finished) store.logActivity(me, 'race', now);
  return { correct, ms, best_line: p.best_line, finished };
}

/** Your races, newest first. */
export function racesFor(store, me, { limit = 20 } = {}) {
  initSocial(store);
  return store.all(`SELECT * FROM races WHERE challenger = ? OR opponent = ? ORDER BY created_at DESC LIMIT ?`, me, me, limit).map((race) => {
    const entries = store.all('SELECT * FROM race_entries WHERE race_id = ?', race.id).map((e) => ({ ...e, answers: JSON.parse(e.answers) }));
    return summary(race, entries, me);
  });
}

/**
 * What's waiting for you: puzzles friends sent you, races to run, and news (your puzzle was solved, a race
 * has a result) from the last few days.
 */
export function inbox(store, me, now = Date.now()) {
  initSocial(store);
  const puzzles = store.all(`SELECT id, sender, note, created_at, puzzle FROM shares WHERE recipient = ? AND answered_at IS NULL
    ORDER BY created_at DESC LIMIT 10`, me).map((r) => ({ id: r.id, sender: r.sender, note: r.note, created_at: r.created_at, about: JSON.parse(r.puzzle).about }));
  const solved = store.all(`SELECT id, recipient, correct, answered_at FROM shares WHERE sender = ? AND answered_at >= ?
    ORDER BY answered_at DESC LIMIT 5`, me, now - 3 * DAY);
  const races = racesFor(store, me, { limit: 10 });
  return {
    puzzles,
    solved,
    races: races.filter((r) => !r.you?.done && r.created_at >= now - 14 * DAY), // to run
    results: races.filter((r) => r.finished && r.finishedAt >= now - 3 * DAY),
  };
}

/** Puzzles sent to you and by you, newest first (for the Friends page). */
export function sharesFor(store, me, { limit = 30 } = {}) {
  initSocial(store);
  const row = (r) => ({ id: r.id, sender: r.sender, recipient: r.recipient, note: r.note, created_at: r.created_at,
    answered: r.answered_at != null, correct: r.answered_at != null ? !!r.correct : null, about: JSON.parse(r.puzzle).about });
  return {
    received: store.all('SELECT * FROM shares WHERE recipient = ? ORDER BY created_at DESC LIMIT ?', me, limit).map(row),
    sent: store.all('SELECT * FROM shares WHERE sender = ? ORDER BY created_at DESC LIMIT ?', me, limit).map(row),
  };
}
