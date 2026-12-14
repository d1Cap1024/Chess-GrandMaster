// Rules about which mistakes become separate puzzles.

/**
 * Beginners often leave the same piece hanging for several moves in a row, and each of those
 * moves would become a puzzle with the same answer. Only the first one is worth drilling.
 */
export const REPEAT_WINDOW = 12; // plies

/** True when `cand` ({ ply, best }) repeats an earlier kept puzzle from the same game. */
export function isRepeat(kept, cand) {
  return kept.some((k) => k.ply < cand.ply && cand.ply - k.ply <= REPEAT_WINDOW && k.best === cand.best);
}

// ---- Puzzle streak: Lichess puzzles that get harder until you miss three ----

export const STREAK_LIVES = 3;

/**
 * The puzzle rating to aim for after `solved` puzzles in a run. It starts a little below what
 * Lichess puzzles a player of `rating` usually solve (their puzzle ratings run ~300 above game
 * ratings at the bottom) and climbs 50 points a puzzle, so the first few are warm-ups.
 */
export function streakRating(rating, solved = 0) {
  const start = Math.max(400, Math.min(2200, (rating ?? 800) + 100));
  return Math.min(3000, Math.round(start + 50 * Math.max(0, solved)));
}

/**
 * A fresh Lichess puzzle near `target` for the streak, never one in `skip` (ids already seen in
 * this run). Puzzles you have never tried come first; the window widens when the set runs thin.
 */
export function nextStreakPuzzle(store, username, { target, skip = [] }) {
  const ids = skip.filter((s) => /^[\w-]{1,20}$/.test(s)).slice(-200);
  const notIn = ids.length ? `AND q.id NOT IN (${ids.map(() => '?').join(',')})` : '';
  const pick = (width, freshOnly) => store.get(`SELECT q.id FROM public_puzzles q
    WHERE q.rating BETWEEN ? AND ? ${notIn}
      ${freshOnly ? 'AND NOT EXISTS (SELECT 1 FROM public_progress pr WHERE pr.username = ? AND pr.puzzle_id = q.id)' : ''}
    ORDER BY random() LIMIT 1`, target - width, target + width, ...ids, ...(freshOnly ? [username] : []));
  const row = pick(75, true) ?? pick(200, true) ?? pick(200, false) ?? pick(600, false);
  return row ? store.getPublic(username, row.id) : null;
}

const bestKey = (username) => `streak-best:${username}`;
const runKey = (username) => `streak-run:${username}`;
export const STREAK_RUN_MAX = 6 * 3_600_000; // a run older than this can't count toward a best
/** Your best streak so far. Kept in settings, so no new table is needed. */
export const bestStreak = (store, username) => Number(store.getSetting(bestKey(username), 0)) || 0;
/** A run begins (the first puzzle of a run is served): only answers from now on can count toward it. */
export const startStreakRun = (store, username, now = Date.now()) => store.setSetting(runKey(username), now);
/**
 * How many streak puzzles this player really solved in the current run: correct first answers in
 * streak mode since the run began (at most the last few hours). A reported score can't exceed it.
 */
export function streakSolved(store, username, now = Date.now()) {
  const since = Math.max(Number(store.getSetting(runKey(username), 0)) || 0, now - STREAK_RUN_MAX);
  return store.get(`SELECT COUNT(*) AS n FROM public_attempts
    WHERE username = ? AND mode = 'streak' AND correct = 1 AND at >= ? AND at <= ?`, username, since, now)?.n ?? 0;
}
/** Record a finished run; returns { best, newBest, previous, score }. The score is capped by what was solved. */
export function finishStreak(store, username, score, now = Date.now()) {
  const claimed = Math.max(0, Math.min(10_000, Math.floor(Number(score) || 0)));
  const n = Math.min(claimed, streakSolved(store, username, now));
  store.setSetting(runKey(username), now); // the run is over: its answers can't be counted again
  const best = bestStreak(store, username);
  if (n > best) store.setSetting(bestKey(username), n);
  return { best: Math.max(best, n), newBest: n > best, previous: best, score: n };
}

// ---- Offline answers ----

export const REPLAY_WINDOW = 48 * 3_600_000;
const issuedKey = (username) => `offline-issued:${username}`;
const HANDOUTS_MAX = 20;

/** When puzzles were last handed out for offline use (ms, oldest first). Reads the older single-time format too. */
export function offlineHandouts(store, username) {
  const raw = store.getSetting(issuedKey(username), null);
  if (raw == null) return [];
  let list;
  try { list = JSON.parse(raw); } catch { return []; }
  return (Array.isArray(list) ? list : [list]).map(Number).filter((t) => Number.isFinite(t) && t > 0);
}

/**
 * Puzzles were handed out for offline use. Each hand-out opens its own replay window, so answers to a batch
 * fetched before a later refill keep their time, and an old hand-out can't keep the window open forever.
 * Hand-outs that can no longer open a window (older than two windows: one to answer, one to send) are dropped.
 */
export function noteOfflineIssued(store, username, now = Date.now()) {
  const keep = offlineHandouts(store, username).filter((t) => t <= now && now - t <= 2 * REPLAY_WINDOW);
  store.setSetting(issuedKey(username), JSON.stringify([...keep, now].slice(-HANDOUTS_MAX)));
}

/**
 * When an answer really happened. Answers given offline are sent later with their original time (`at`, ms),
 * honoured only when it isn't in the future, is within the last 48 hours, and falls within 48 hours after a
 * hand-out of puzzles for offline use (`handouts`: a list of times, or one); anything else counts as now.
 */
export function attemptTime(at, now = Date.now(), handouts = []) {
  const t = Number(at);
  if (at == null || !Number.isFinite(t) || t > now || now - t > REPLAY_WINDOW) return now;
  const list = Array.isArray(handouts) ? handouts : handouts == null ? [] : [handouts];
  return list.some((h) => h <= t && t - h <= REPLAY_WINDOW) ? Math.round(t) : now;
}

/** A client's id for one answer, so an answer sent twice (a lost response, then a replay) counts once. */
export const attemptIdOf = (body) => (typeof body?.attemptId === 'string' && /^[\w-]{8,64}$/.test(body.attemptId) ? body.attemptId : null);

/**
 * Puzzles to keep on the device for when the network drops: your own due ones in the order
 * Train shows them, then a few fresh Lichess puzzles near `rating`.
 */
export function offlineQueue(store, username, { rating, own = 4, lichess = 3, now = Date.now() } = {}) {
  const ownRows = store.all(`SELECT p.id FROM puzzles p JOIN games g ON g.id = p.game_id
    WHERE g.username = ? AND p.due_at <= ?
    ORDER BY CASE WHEN p.reps = 0 THEN 2 WHEN p.interval_days >= 1 THEN 0 ELSE 1 END,
      CASE WHEN p.reps = 0 THEN 0 ELSE p.due_at END, g.end_time DESC, p.ply LIMIT ?`, username, now, own);
  const target = Math.max(500, Math.min(2800, rating ?? 1200));
  const pubRows = lichess ? store.all(`SELECT q.id FROM public_puzzles q WHERE q.rating BETWEEN ? AND ?
      AND NOT EXISTS (SELECT 1 FROM public_progress pr WHERE pr.username = ? AND pr.puzzle_id = q.id)
    ORDER BY random() LIMIT ?`, target - 250, target + 250, username, lichess) : [];
  return {
    own: ownRows.map((r) => store.getPuzzle(r.id)).filter(Boolean),
    lichess: pubRows.map((r) => store.getPublic(username, r.id)).filter(Boolean),
  };
}
