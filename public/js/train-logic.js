// Train's plain logic, kept apart from the page so it can be tested: remembered settings, the
// offline puzzle queue and the answers waiting to be sent, and the streak's lives.
import { Chess } from 'chess.js';

// ---- remembered settings: { mode: 'timed-30' | 'clock' | 'streak' | null, theme: Lichess theme | null } ----

export const TIMES = [15, 30, 60];

/** The settings worth remembering from a Train address. Other filters (a game, a phase) are one-offs. */
export function settingsFrom(params) {
  const timed = Number(params.get('timed'));
  const mode = params.get('mode') === 'streak' ? 'streak'
    : params.get('drill') === 'clock' ? 'clock'
    : TIMES.includes(timed) ? `timed-${timed}` : null;
  const theme = mode === 'streak' ? null : params.get('theme') || null;
  return { mode, theme };
}

/** The address for remembered settings. */
export function paramsFrom(settings) {
  const p = new URLSearchParams();
  const mode = settings?.mode;
  if (mode === 'streak') { p.set('mode', 'streak'); return p; }
  if (mode === 'clock') p.set('drill', 'clock');
  else if (/^timed-\d+$/.test(mode ?? '') && TIMES.includes(Number(mode.slice(6)))) p.set('timed', mode.slice(6));
  if (settings?.theme && /^[A-Za-z0-9]{2,40}$/.test(settings.theme) && mode !== 'clock') p.set('theme', settings.theme);
  return p;
}

/** Opening Train with nothing chosen brings back what you used last time; an explicit address wins. */
export function effectiveParams(params, saved) {
  return params.size || !saved ? params : paramsFrom(saved);
}

// ---- storage that never throws (private mode, full or blocked storage) ----

/** Storage wrapper. With no argument it uses localStorage, looked up on each use: merely touching it can throw. */
export function safeStorage(storage) {
  const target = () => (storage === undefined ? globalThis.localStorage : storage);
  return {
    read(key, fallback) {
      try { const v = target()?.getItem(key); return v == null ? fallback : JSON.parse(v); } catch { return fallback; }
    },
    write(key, value) {
      try { target().setItem(key, JSON.stringify(value)); return true; } catch { return false; }
    },
  };
}

/** Storage that lives only as long as the page: where answers go when the device's storage can't keep them. */
export function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); } };
}

// ---- offline queue ----

export const QUEUE_MAX_AGE = 12 * 3_600_000; // older puzzles may have been done on another device
const queueKey = (user) => `gm.trainQueue:${user ?? ''}`;
const outboxKey = (user) => `gm.trainOutbox:${user ?? ''}`;

/**
 * A fetch failure (no network, server down, a request that timed out), as opposed to the server answering
 * with an error. Anything with an HTTP `status` came from the server, whatever the browser thinks of the
 * network: a GM on this computer or the local network still answers with Wi-Fi "offline".
 */
export const isNetworkError = (e) => e?.status == null && (e instanceof TypeError
  || e?.name === 'TimeoutError' || e?.name === 'AbortError'
  || (typeof navigator !== 'undefined' && navigator.onLine === false));

/** Puzzles kept on the device: { at, puzzles, counts, done: [ids] }. */
export function readQueue(store, user, now = Date.now()) {
  const q = store.read(queueKey(user), null);
  if (!q || !Array.isArray(q.puzzles) || !(now - q.at < QUEUE_MAX_AGE)) return { at: 0, puzzles: [], done: [] };
  return { ...q, done: Array.isArray(q.done) ? q.done : [] };
}
export const saveQueue = (store, user, q) => store.write(queueKey(user), q);

/** Puzzles in the queue not yet done. */
export const remaining = (q) => q.puzzles.filter((p) => !q.done.includes(String(p.id)));

/** Worth fetching a new batch? When it's old or nearly used up. */
export const needsRefill = (q, now = Date.now()) => !q.at || now - q.at > QUEUE_MAX_AGE / 4 || remaining(q).length < 3;

/** The next queued puzzle that fits the chosen practice: Lichess themes only take Lichess puzzles with that theme. */
export function takeQueued(q, { theme = null, drill = false } = {}) {
  return remaining(q).find((p) => (theme ? p.kind === 'public' && p.themes?.includes(theme)
    : drill ? p.kind !== 'public' && p.clock_before != null : true)) ?? null;
}

/** Remember that a queued puzzle was played, so it isn't served again offline. */
export function markDone(q, id) {
  return q.done.includes(String(id)) ? q : { ...q, done: [...q.done, String(id)].slice(-100) };
}

/**
 * Judge a move without the server. The puzzle's own answer (or any mate in one) is right; anything
 * else can't be checked without the engine, so it's marked "unchecked" and the server decides later.
 */
export function judgeOffline(p, uci) {
  const solutions = p.solutions ?? [];
  if (solutions.includes(uci) || p.best_line?.uci?.[0] === uci) return { correct: true, how: 'solution', offline: true };
  try {
    const c = new Chess(p.fen);
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    if (c.isCheckmate()) return { correct: true, how: 'mate', offline: true };
    return { correct: false, how: 'unchecked', offline: true, san: m.san, captured: m.captured ?? null };
  } catch {
    return { correct: false, how: 'unchecked', offline: true };
  }
}

// ---- answers waiting to be sent ----

/** A random id for one answer: the server counts an answer it sees twice only once. */
export function newAttemptId() {
  try { if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID(); } catch { /* insecure context */ }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Answers waiting to be sent: [{ id, url, body }], oldest first. Entries from older versions get a stable id. */
export const readOutbox = (store, user) => {
  const list = store.read(outboxKey(user), []);
  return Array.isArray(list) ? list.filter((e) => e && typeof e.url === 'string')
    .map((e) => (e.id ? e : { ...e, id: e.body?.attemptId ?? `${e.url}@${e.body?.at}` })) : [];
};

/** Keep an answer to send later, with when it happened. Returns false when it couldn't be kept. */
export function queueAttempt(store, user, url, body, at = Date.now()) {
  const list = readOutbox(store, user);
  const id = body.attemptId ?? newAttemptId();
  list.push({ id, url, body: { ...body, attemptId: id, at } });
  return store.write(outboxKey(user), list.slice(-200));
}

/** Take one answer out of the waiting list, re-reading it first: others may have been added meanwhile. */
function removeQueued(store, user, id) {
  return store.write(outboxKey(user), readOutbox(store, user).filter((e) => e.id !== id));
}

/**
 * Should a failed send be thrown away? Only when the server definitively refuses that answer (a deleted
 * puzzle, a move it can't accept). Anything that might work later is kept: no network, the server
 * restarting (5xx), an expired sign-in (401/403, or "choose who is playing").
 */
export function isRejected(e) {
  if (isNetworkError(e)) return false;
  if (e?.status === 404 || e?.status === 410) return true;
  return e?.status === 400 && /illegal|bad move/i.test(e.message ?? '');
}

/**
 * Send the waiting answers, oldest first, as `user` (the player they belong to). Stops at the first
 * failure that might pass later, and as soon as `current()` (who is playing now) isn't `user`; an answer
 * the server refuses outright is dropped. Returns how many were sent.
 */
export async function flushOutbox(store, user, send, { current = () => user } = {}) {
  let sent = 0;
  const tried = new Set(); // if storage can't be written, don't send the same answer forever
  for (;;) {
    const entry = readOutbox(store, user).find((e) => !tried.has(e.id));
    if (!entry || current() !== user) break;
    tried.add(entry.id);
    try {
      await send(entry.url, entry.body, user);
      sent++;
    } catch (e) {
      if (!isRejected(e)) break;
    }
    removeQueued(store, user, entry.id);
  }
  return sent;
}

// ---- streak ----

export const STREAK_LIVES = 3;

/** After an answer in a streak run: { solved, lives, over }. */
export function streakAfter(run, correct) {
  const solved = run.solved + (correct ? 1 : 0);
  const lives = run.lives - (correct ? 0 : 1);
  return { ...run, solved, lives, over: lives <= 0 };
}

/**
 * Count one puzzle's answer in a streak run, once: an answer for a puzzle already counted (an earlier view
 * of the same puzzle finishing late) leaves the run as it is. Returns the run, changed or not.
 */
export function countStreak(run, id, correct) {
  const counted = run.counted instanceof Set ? run.counted : new Set(run.counted ?? []);
  if (counted.has(String(id))) return run;
  return { ...streakAfter(run, correct), counted: new Set(counted).add(String(id)) };
}

/** Hearts for the lives left: "♥♥♡". */
export const hearts = (lives, max = STREAK_LIVES) => '♥'.repeat(Math.max(0, lives)) + '♡'.repeat(Math.max(0, max - lives));

// ---- an answer the server had already recorded ----

/**
 * The server already had an answer for this puzzle (`already: true`: the first one sent reached it, its
 * reply was lost, and this send repeated it, perhaps with another move or a give-up). That first answer
 * is the one that counts, so the puzzle ends with its verdict, worded so the new move isn't credited or
 * blamed. Returns what to show: { correct, already, heading, schedule, counts }.
 */
export function alreadyAnswered(result) {
  const correct = result?.correct === true;
  return {
    correct,
    already: true,
    heading: `Your first answer to this puzzle already counted: it was ${correct ? 'right' : 'wrong'}`,
    schedule: result?.schedule ?? null,
    counts: result?.counts ?? null,
  };
}
