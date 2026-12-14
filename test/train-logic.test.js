import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  settingsFrom, paramsFrom, effectiveParams, safeStorage, readQueue, saveQueue, remaining, needsRefill, takeQueued,
  markDone, judgeOffline, queueAttempt, readOutbox, flushOutbox, isRejected, streakAfter, hearts, QUEUE_MAX_AGE,
  isNetworkError, memoryStorage, countStreak, alreadyAnswered, STREAK_LIVES,
} from '../public/js/train-logic.js';

const P = (s) => new URLSearchParams(s);
function memory() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
}

test('Train remembers the mode and theme, not one-off filters', () => {
  assert.deepEqual(settingsFrom(P('timed=30')), { mode: 'timed-30', theme: null });
  assert.deepEqual(settingsFrom(P('drill=clock')), { mode: 'clock', theme: null });
  assert.deepEqual(settingsFrom(P('mode=streak')), { mode: 'streak', theme: null });
  assert.deepEqual(settingsFrom(P('theme=fork&timed=15')), { mode: 'timed-15', theme: 'fork' });
  assert.deepEqual(settingsFrom(P('game=abc&phase=endgame')), { mode: null, theme: null });
  assert.deepEqual(settingsFrom(P('timed=999')), { mode: null, theme: null }); // not a real choice
});

test('remembered settings come back only when Train is opened with nothing chosen', () => {
  assert.equal(paramsFrom({ mode: 'timed-30', theme: 'fork' }).toString(), 'timed=30&theme=fork');
  assert.equal(paramsFrom({ mode: 'streak', theme: 'fork' }).toString(), 'mode=streak');
  assert.equal(paramsFrom({ mode: 'timed-7', theme: 'bad theme!' }).toString(), ''); // tampered storage is ignored
  assert.equal(paramsFrom(null).toString(), '');
  const saved = { mode: 'clock', theme: null };
  assert.equal(effectiveParams(P(''), saved).toString(), 'drill=clock');
  assert.equal(effectiveParams(P('game=g1'), saved).toString(), 'game=g1'); // a link from a game wins
  assert.equal(effectiveParams(P(''), null).toString(), '');
  // round trip
  for (const s of ['timed=15', 'drill=clock', 'mode=streak', 'theme=pin', 'timed=60&theme=pin']) {
    assert.equal(paramsFrom(settingsFrom(P(s))).toString(), s);
  }
});

test('storage that throws never breaks Train', () => {
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const s = safeStorage(blocked);
  assert.deepEqual(s.read('x', []), []);
  assert.equal(s.write('x', 1), false);
  assert.equal(queueAttempt(s, 'me', '/puzzles/1/attempt', { uci: 'e2e4' }), false);
  assert.deepEqual(readOutbox(s, 'me'), []);
  assert.deepEqual(readQueue(s, 'me').puzzles, []);
  const broken = safeStorage({ getItem: () => '{not json', setItem() {} });
  assert.equal(broken.read('x', 'fallback'), 'fallback');
});

test('the offline queue serves each puzzle once, matching the chosen practice', () => {
  const s = safeStorage(memory());
  const now = 1_000_000_000;
  const puzzles = [
    { id: 1, fen: 'x', clock_before: null },
    { id: 2, fen: 'x', clock_before: 30 },
    { kind: 'public', id: 'L-a', themes: ['fork'] },
    { kind: 'public', id: 'L-b', themes: ['pin'] },
  ];
  saveQueue(s, 'me', { at: now, puzzles, done: [] });
  let q = readQueue(s, 'me', now + 1000);
  assert.equal(takeQueued(q).id, 1);
  assert.equal(takeQueued(q, { theme: 'pin' }).id, 'L-b');
  assert.equal(takeQueued(q, { drill: true }).id, 2);
  q = markDone(q, 1);
  assert.equal(takeQueued(q).id, 2);
  assert.equal(remaining(q).length, 3);
  assert.equal(needsRefill(q, now + 1000), false);
  q = markDone(markDone(q, 2), 'L-a');
  assert.equal(needsRefill(q, now + 1000), true); // nearly used up
  assert.equal(takeQueued(q, { theme: 'fork' }), null);
  // stale puzzles are dropped: they may have been done on another device
  assert.deepEqual(readQueue(s, 'me', now + QUEUE_MAX_AGE + 1).puzzles, []);
});

test('offline, the puzzle\'s own answer and any mate count; other moves wait for the engine', () => {
  // a back-rank mate: Re8#
  const p = { fen: '6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1', solutions: ['e1e8'], best_line: { uci: ['e1e8'] } };
  assert.equal(judgeOffline(p, 'e1e8').correct, true);
  assert.deepEqual({ ...judgeOffline(p, 'e1e2'), san: undefined }, { correct: false, how: 'unchecked', offline: true, san: undefined, captured: null });
  const other = { fen: '6k1/5ppp/8/8/8/8/8/4R1K1 w - - 0 1', solutions: ['g1f2'], best_line: { uci: ['g1f2'] } };
  assert.equal(judgeOffline(other, 'e1e8').how, 'mate'); // a mate in one is always right
  assert.equal(judgeOffline(p, 'zzzz').correct, false); // nonsense doesn't throw
});

test('answers given offline are sent later, in order, with when they happened', async () => {
  const s = safeStorage(memory());
  queueAttempt(s, 'me', '/puzzles/1/attempt', { uci: 'e2e4', ms: 900 }, 111);
  queueAttempt(s, 'me', '/puzzles/2/attempt', { uci: 'd2d4', ms: 800 }, 222);
  queueAttempt(s, 'me', '/public/L-x/attempt', { giveUp: true }, 333);
  assert.equal(readOutbox(s, 'other').length, 0); // per player
  const sent = [];
  // the network drops after the first one
  let n = await flushOutbox(s, 'me', async (url, body) => {
    if (sent.length === 1) throw new TypeError('Failed to fetch');
    sent.push([url, body.at]);
  });
  assert.equal(n, 1);
  assert.deepEqual(sent, [['/puzzles/1/attempt', 111]]);
  assert.equal(readOutbox(s, 'me').length, 2);
  // back online: the server refuses one (puzzle deleted) and it's dropped instead of blocking the rest
  n = await flushOutbox(s, 'me', async (url, body) => {
    if (url.includes('/2/')) throw Object.assign(new Error('Puzzle not found'), { status: 404 });
    sent.push([url, body.at]);
  });
  assert.equal(n, 1);
  assert.deepEqual(sent.at(-1), ['/public/L-x/attempt', 333]);
  assert.equal(readOutbox(s, 'me').length, 0);
});

test('a streak ends on the third miss', () => {
  let run = { solved: 0, lives: 3 };
  run = streakAfter(run, true);
  run = streakAfter(run, false);
  run = streakAfter(run, true);
  assert.deepEqual(run, { solved: 2, lives: 2, over: false });
  run = streakAfter(streakAfter(run, false), false);
  assert.deepEqual(run, { solved: 2, lives: 0, over: true });
  assert.equal(hearts(2), '♥♥♡');
  assert.equal(hearts(0), '♡♡♡');
});

const httpErr = (status, message = 'x') => Object.assign(new Error(message), { status });

test('a storage getter that throws doesn\'t break loading or using Train', async () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new DOMException('denied', 'SecurityError'); } });
  try {
    const mod = await import(`../public/js/train-logic.js?blocked=${Date.now()}`); // a fresh load with storage blocked
    const s = mod.safeStorage();
    assert.deepEqual(s.read('x', []), []);
    assert.equal(s.write('x', 1), false);
    assert.equal(mod.queueAttempt(s, 'me', '/puzzles/1/attempt', { uci: 'e2e4' }), false);
    assert.equal(await mod.flushOutbox(s, 'me', async () => {}), 0);
  } finally {
    if (desc) Object.defineProperty(globalThis, 'localStorage', desc); else delete globalThis.localStorage;
  }
});

test('queued answers keep each an id, sent with them so the server counts a replay once', () => {
  const s = safeStorage(memory());
  queueAttempt(s, 'me', '/puzzles/1/attempt', { uci: 'e2e4', attemptId: 'given-id-1' }, 1);
  queueAttempt(s, 'me', '/puzzles/2/attempt', { uci: 'e2e4' }, 2);
  const [a, b] = readOutbox(s, 'me');
  assert.equal(a.id, 'given-id-1');
  assert.equal(a.body.attemptId, 'given-id-1');
  assert.ok(b.id && b.body.attemptId === b.id && b.id !== a.id);
});

test('only definitive refusals drop a waiting answer', () => {
  assert.equal(isRejected(new TypeError('Failed to fetch')), false);
  assert.equal(isRejected(httpErr(500)), false); // restarting
  assert.equal(isRejected(httpErr(502)), false);
  assert.equal(isRejected(httpErr(401)), false);
  assert.equal(isRejected(httpErr(403, 'Wrong PIN')), false);
  assert.equal(isRejected(httpErr(400, 'Choose who is playing in Setup first')), false); // sign-in expired
  assert.equal(isRejected(new Error('no status')), false);
  assert.equal(isRejected(httpErr(404, 'Puzzle not found')), true);
  assert.equal(isRejected(httpErr(410)), true);
  assert.equal(isRejected(httpErr(400, 'Illegal move')), true);
  assert.equal(isRejected(httpErr(400, 'Bad move')), true);
});

test('a flush keeps answers on server errors and expired sign-ins, and drops refused ones', async () => {
  for (const err of [httpErr(503), httpErr(401), httpErr(400, 'Choose who is playing in Setup first')]) {
    const s = safeStorage(memory());
    queueAttempt(s, 'me', '/puzzles/1/attempt', { uci: 'e2e4' }, 1);
    queueAttempt(s, 'me', '/puzzles/2/attempt', { uci: 'e2e4' }, 2);
    let calls = 0;
    assert.equal(await flushOutbox(s, 'me', async () => { calls++; throw err; }), 0);
    assert.equal(calls, 1, 'stops at the first failure that may pass later');
    assert.equal(readOutbox(s, 'me').length, 2);
  }
  const s = safeStorage(memory());
  queueAttempt(s, 'me', '/puzzles/1/attempt', { uci: 'e2e4' }, 1);
  queueAttempt(s, 'me', '/puzzles/2/attempt', { uci: 'e2e4' }, 2);
  const sent = [];
  assert.equal(await flushOutbox(s, 'me', async (url) => { if (url.includes('/1/')) throw httpErr(404); sent.push(url); }), 1);
  assert.deepEqual(sent, ['/puzzles/2/attempt']);
  assert.equal(readOutbox(s, 'me').length, 0);
});

test('answers queued while a flush is running are not lost', async () => {
  const s = safeStorage(memory());
  queueAttempt(s, 'me', '/puzzles/1/attempt', { uci: 'e2e4' }, 1);
  queueAttempt(s, 'me', '/puzzles/2/attempt', { uci: 'e2e4' }, 2);
  const sent = [];
  const n = await flushOutbox(s, 'me', async (url) => {
    // another answer (this tab or another) arrives while the first is on its way
    if (!sent.length) queueAttempt(s, 'me', '/puzzles/3/attempt', { uci: 'e2e4' }, 3);
    sent.push(url);
  });
  assert.equal(n, 3);
  assert.deepEqual(sent, ['/puzzles/1/attempt', '/puzzles/2/attempt', '/puzzles/3/attempt']);
  assert.equal(readOutbox(s, 'me').length, 0);
  // and one added during a send that then fails stays queued with the failed one
  queueAttempt(s, 'me', '/puzzles/4/attempt', { uci: 'e2e4' }, 4);
  await flushOutbox(s, 'me', async () => { queueAttempt(s, 'me', '/puzzles/5/attempt', { uci: 'e2e4' }, 5); throw new TypeError('offline'); });
  assert.deepEqual(readOutbox(s, 'me').map((e) => e.url), ['/puzzles/4/attempt', '/puzzles/5/attempt']);
});

test('a flush sends as the player who answered, and stops when someone else is chosen', async () => {
  const s = safeStorage(memory());
  for (let i = 1; i <= 3; i++) queueAttempt(s, 'alice', `/puzzles/${i}/attempt`, { uci: 'e2e4' }, i);
  let current = 'alice';
  const sent = [];
  const n = await flushOutbox(s, 'alice', async (url, body, as) => {
    sent.push([url, as]);
    current = 'bob'; // switched players while the first answer was on its way
  }, { current: () => current });
  assert.equal(n, 1);
  assert.deepEqual(sent, [['/puzzles/1/attempt', 'alice']]);
  assert.equal(readOutbox(s, 'alice').length, 2); // the rest wait for Alice
  assert.equal(readOutbox(s, 'bob').length, 0);
});

test('storage that can\'t be written doesn\'t make a flush send the same answer forever', async () => {
  const m = memory();
  const s = safeStorage(m);
  queueAttempt(s, 'me', '/puzzles/1/attempt', { uci: 'e2e4' }, 1);
  m.setItem = () => { throw new Error('full'); };
  let calls = 0;
  assert.equal(await flushOutbox(s, 'me', async () => { calls++; }), 1);
  assert.equal(calls, 1);
});

test('only errors without an HTTP status can be network errors, even with the browser "offline"', () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  try {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });
    assert.equal(isNetworkError(httpErr(500)), false); // GM on this computer or the LAN answered
    assert.equal(isNetworkError(httpErr(404)), false);
    assert.equal(isNetworkError(new Error('no status')), true);
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: true } });
    assert.equal(isNetworkError(new TypeError('Failed to fetch')), true);
    assert.equal(isNetworkError(new DOMException('timed out', 'TimeoutError')), true); // api()'s timeoutMs
    assert.equal(isNetworkError(new DOMException('aborted', 'AbortError')), true);
    assert.equal(isNetworkError(new Error('no status')), false);
    assert.equal(isNetworkError(Object.assign(new TypeError('x'), { status: 502 })), false);
    assert.equal(isRejected(new DOMException('timed out', 'TimeoutError')), false); // a timed-out replay is kept
  } finally {
    if (desc) Object.defineProperty(globalThis, 'navigator', desc); else delete globalThis.navigator;
  }
});

test('answers the device can\'t store are kept in memory for the page and still flushed', async () => {
  const blocked = safeStorage({ getItem() { throw new Error('blocked'); }, setItem() { throw new Error('full'); } });
  const mem = safeStorage(memoryStorage());
  assert.equal(queueAttempt(blocked, 'me', '/puzzles/1/attempt', { uci: 'e2e4' }, 1), false);
  assert.equal(queueAttempt(mem, 'me', '/puzzles/1/attempt', { uci: 'e2e4' }, 1), true);
  assert.equal(readOutbox(mem, 'me').length, 1);
  assert.equal(readOutbox(safeStorage(memoryStorage()), 'me').length, 0); // each page has its own
  const sent = [];
  assert.equal(await flushOutbox(mem, 'me', async (url) => { sent.push(url); }), 1);
  assert.deepEqual(sent, ['/puzzles/1/attempt']);
  assert.equal(readOutbox(mem, 'me').length, 0);
});

test('a streak counts each puzzle once, whichever view of it answers', () => {
  let run = { solved: 0, lives: 3, over: false, counted: new Set() };
  run = countStreak(run, 'L-1', false);
  const again = countStreak(run, 'L-1', false); // the old view's answer arriving after you came back
  assert.equal(again, run);
  assert.equal(run.lives, 2);
  run = countStreak(run, 'L-2', true);
  assert.equal(run.solved, 1);
  assert.deepEqual([...run.counted], ['L-1', 'L-2']);
  // a run from before counting existed starts counting
  assert.equal(countStreak({ solved: 0, lives: 1 }, 7, false).over, true);
});

test('an answer the server already had ends the puzzle with the first answer\'s verdict, not the new move\'s', () => {
  const right = alreadyAnswered({ correct: true, how: 'solution', reply: 'e7e5', winAfter: 80, schedule: { dueAt: 5 }, already: true });
  assert.deepEqual(right, {
    correct: true, already: true, heading: 'Your first answer to this puzzle already counted: it was right', schedule: { dueAt: 5 }, counts: null,
  });
  // nothing from the judged move leaks into the result (no reply, no win chances, no "how")
  assert.equal('reply' in right || 'winAfter' in right || 'how' in right, false);
  const wrong = alreadyAnswered({ correct: false, how: 'gave-up', already: true, counts: { due: 1 } });
  assert.equal(wrong.correct, false);
  assert.equal(wrong.heading, 'Your first answer to this puzzle already counted: it was wrong');
  assert.deepEqual(wrong.counts, { due: 1 });
  assert.equal(alreadyAnswered(undefined).correct, false);
  // a streak counts it once, with the recorded verdict
  let run = { solved: 0, lives: STREAK_LIVES, counted: new Set() };
  run = countStreak(run, 'L-9', right.correct);
  run = countStreak(run, 'L-9', wrong.correct);
  assert.deepEqual([run.solved, run.lives], [1, STREAK_LIVES]);
});
