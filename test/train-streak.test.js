import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import {
  streakRating, nextStreakPuzzle, bestStreak, finishStreak, startStreakRun, streakSolved, attemptTime, offlineQueue,
  noteOfflineIssued, offlineHandouts, attemptIdOf, REPLAY_WINDOW, STREAK_RUN_MAX,
} from '../src/puzzles.js';
import { schedule } from '../src/srs.js';

const FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
function withPublic(store, ratings) {
  store.replacePublicPuzzles(ratings.map((r, i) => ({ id: `p${i}`, fen: FEN, moves: 'f1c4 g8f6', rating: r, themes: 'fork', popularity: 90, url: '' })));
}

test('streak puzzles start near your level and get harder', () => {
  assert.equal(streakRating(100, 0), 400); // beginners start on the easiest puzzles
  assert.equal(streakRating(1200, 0), 1300);
  assert.ok(streakRating(1200, 10) > streakRating(1200, 5));
  assert.equal(streakRating(1200, 5), 1550);
  assert.equal(streakRating(null, 0), 900); // no rating yet
  assert.equal(streakRating(2800, 1000), 3000); // capped
});

test('the streak never repeats a puzzle from the same run and prefers ones you haven\'t tried', () => {
  const store = openDb(':memory:');
  withPublic(store, [1000, 1010, 1020, 1500]);
  const seen = [];
  for (let i = 0; i < 3; i++) {
    const p = nextStreakPuzzle(store, 'me', { target: 1000, skip: seen });
    assert.ok(p && !seen.includes(p.id));
    assert.ok(p.rating < 1100);
    seen.push(p.id);
  }
  // near puzzles used up: the window widens rather than stopping the run
  assert.equal(nextStreakPuzzle(store, 'me', { target: 1000, skip: seen }).id, 'p3');
  assert.equal(nextStreakPuzzle(store, 'me', { target: 1000, skip: [...seen, 'p3'] }), null);
  // a puzzle you already tried comes after fresh ones
  store.recordPublicAttempt('me', 'p0', { correct: true, ms: 1, schedule: schedule({}, true, 0), now: 0 });
  for (let i = 0; i < 10; i++) assert.notEqual(nextStreakPuzzle(store, 'me', { target: 1000, skip: [] }).id, 'p0');
  // odd ids in the skip list are ignored, not passed to SQL
  assert.ok(nextStreakPuzzle(store, 'me', { target: 1000, skip: ["x' OR 1=1 --", ''] }));
});

/** `n` correct streak answers (and a miss) at time `at`. */
function solveStreak(store, user, n, at, mode = 'streak') {
  for (let i = 0; i < n; i++) store.recordPublicAttempt(user, `p${i}`, { correct: true, ms: 1, schedule: schedule({}, true, at), mode, now: at });
  store.recordPublicAttempt(user, 'p9', { correct: false, ms: 1, schedule: schedule({}, false, at), mode, now: at });
}

test('the best streak is kept per player', () => {
  const store = openDb(':memory:');
  const now = 1_000_000_000_000;
  withPublic(store, [1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000, 1000]);
  assert.equal(bestStreak(store, 'me'), 0);
  startStreakRun(store, 'me', now);
  solveStreak(store, 'me', 7, now + 1000);
  assert.deepEqual(finishStreak(store, 'me', 7, now + 2000), { best: 7, newBest: true, previous: 0, score: 7 });
  startStreakRun(store, 'me', now + 3000);
  solveStreak(store, 'me', 5, now + 4000);
  assert.deepEqual(finishStreak(store, 'me', 5, now + 5000), { best: 7, newBest: false, previous: 7, score: 5 });
  assert.deepEqual(finishStreak(store, 'me', 'lots', now + 6000), { best: 7, newBest: false, previous: 7, score: 0 });
  assert.equal(bestStreak(store, 'you'), 0);
});

test('a streak score can\'t exceed the streak puzzles really solved in the run', () => {
  const store = openDb(':memory:');
  const now = 1_000_000_000_000;
  withPublic(store, Array(10).fill(1000));
  startStreakRun(store, 'me', now);
  solveStreak(store, 'me', 3, now + 1000);
  solveStreak(store, 'me', 4, now + 1000, null); // ordinary Train answers don't count
  solveStreak(store, 'you', 6, now + 1000); // nor do someone else's
  assert.equal(streakSolved(store, 'me', now + 2000), 3);
  assert.deepEqual(finishStreak(store, 'me', 500, now + 2000), { best: 3, newBest: true, previous: 0, score: 3 });
  // the finished run's answers can't be claimed again
  assert.equal(finishStreak(store, 'me', 500, now + 3000).score, 0);
  // answers from before the run began don't count
  startStreakRun(store, 'me', now + 10_000);
  assert.equal(streakSolved(store, 'me', now + 11_000), 0);
  // nor does a run left open for hours
  const later = now + 10_000 + STREAK_RUN_MAX + 60_000;
  solveStreak(store, 'me', 2, now + 20_000);
  assert.equal(streakSolved(store, 'me', later), 0);
});

test('answers sent late keep their time only when puzzles were handed out for offline use', () => {
  const now = 10 * 86_400_000 * 3;
  const issued = now - 3_600_000;
  assert.equal(attemptTime(undefined, now, [issued]), now);
  assert.equal(attemptTime(now - 60_000, now, [issued]), now - 60_000);
  assert.equal(attemptTime(now - 60_000, now, issued), now - 60_000); // a single time works too
  assert.equal(attemptTime(now - 60_000, now), now); // nothing handed out: always now
  assert.equal(attemptTime(now - 60_000, now, []), now);
  assert.equal(attemptTime(issued - 60_000, now, [issued]), now); // before the hand-out: made up
  assert.equal(attemptTime(now + 60_000, now, [issued]), now); // the future: a wrong clock
  assert.equal(attemptTime(now - REPLAY_WINDOW - 1, now, [now - 3 * 86_400_000]), now); // too old to trust
  assert.equal(attemptTime('soon', now, [issued]), now);
  // an answer to a batch fetched before a later refill keeps its time
  const first = now - 10 * 3_600_000;
  assert.equal(attemptTime(first + 60_000, now, [first, now - 3_600_000]), first + 60_000);
  // an old hand-out doesn't keep the window open: only the 48 hours after it count
  const old = now - 100 * 86_400_000;
  assert.equal(attemptTime(now - 60_000, now, [old]), now);
});

test('offline hand-outs are kept as a short list of recent times', () => {
  const store = openDb(':memory:');
  const t = 1_000_000_000_000;
  assert.deepEqual(offlineHandouts(store, 'me'), []);
  noteOfflineIssued(store, 'me', t);
  noteOfflineIssued(store, 'me', t + 3_600_000); // a refill keeps the earlier batch's answers valid
  assert.deepEqual(offlineHandouts(store, 'me'), [t, t + 3_600_000]);
  assert.equal(attemptTime(t + 60_000, t + 7_200_000, offlineHandouts(store, 'me')), t + 60_000);
  const later = t + 2 * REPLAY_WINDOW + 3_600_001;
  noteOfflineIssued(store, 'me', later); // long ago: dropped
  assert.deepEqual(offlineHandouts(store, 'me'), [later]);
  for (let i = 1; i <= 30; i++) noteOfflineIssued(store, 'me', later + i);
  assert.equal(offlineHandouts(store, 'me').length, 20); // capped
  assert.equal(offlineHandouts(store, 'me').at(-1), later + 30);
  assert.deepEqual(offlineHandouts(store, 'you'), []);
  // the older single-time format still reads
  store.setSetting('offline-issued:old', t);
  assert.deepEqual(offlineHandouts(store, 'old'), [t]);
  store.setSetting('offline-issued:bad', '{nope');
  assert.deepEqual(offlineHandouts(store, 'bad'), []);
});

test('an answer sent twice is recorded once', () => {
  const store = openDb(':memory:');
  const now = 1_000_000_000_000;
  withPublic(store, [1000]);
  assert.equal(attemptIdOf({ attemptId: 'a1b2c3d4-e5' }), 'a1b2c3d4-e5');
  assert.equal(attemptIdOf({ attemptId: "x' OR 1" }), null);
  assert.equal(attemptIdOf({ attemptId: 42 }), null);
  assert.equal(attemptIdOf({}), null);
  // what the attempt routes do: look the id up, record, remember the judgement
  const answer = (user, id, at) => {
    const seen = store.answeredAttempt(user, id);
    if (seen) return seen;
    const next = schedule({}, true, at);
    store.recordPublicAttempt(user, 'p0', { correct: true, ms: 1, schedule: next, now: at });
    const result = { correct: true, how: 'solution', schedule: next };
    store.rememberAttempt(user, id, result, at);
    return result;
  };
  const first = answer('me', 'attempt-0001', now);
  const again = answer('me', 'attempt-0001', now + 5000); // the response was lost; the outbox replays it
  assert.deepEqual(again, first);
  assert.equal(store.get('SELECT COUNT(*) AS n FROM public_attempts').n, 1);
  answer('you', 'attempt-0001', now); // ids are per player
  assert.equal(store.get('SELECT COUNT(*) AS n FROM public_attempts').n, 2);
  // remembered for 30 days, then forgotten
  store.rememberAttempt('me', 'attempt-0002', { correct: false }, now + 31 * 86_400_000);
  assert.equal(store.answeredAttempt('me', 'attempt-0001'), null);
  assert.deepEqual(store.answeredAttempt('me', 'attempt-0002'), { correct: false });
  assert.equal(store.answeredAttempt('me', null), null);
});

test('a late answer is recorded but doesn\'t overwrite a newer schedule', () => {
  const store = openDb(':memory:');
  const t = 1_000_000_000_000;
  withPublic(store, [1000]);
  // solved online today, then an older offline miss arrives
  const fresh = schedule({}, true, t);
  store.recordPublicAttempt('me', 'p0', { correct: true, ms: 1, schedule: fresh, now: t });
  store.recordPublicAttempt('me', 'p0', { correct: false, ms: 1, schedule: schedule({}, false, t - 3_600_000), now: t - 3_600_000 });
  assert.equal(store.get('SELECT COUNT(*) AS n FROM public_attempts').n, 2);
  const prog = store.get("SELECT due_at, last_result FROM public_progress WHERE puzzle_id = 'p0'");
  assert.deepEqual({ ...prog }, { due_at: fresh.dueAt, last_result: 'pass' });
  // the same for your own puzzles
  store.db.prepare(`INSERT INTO games (id, username, pgn, end_time) VALUES ('g1', 'me', '', 1)`).run();
  const id = Number(store.db.prepare(`INSERT INTO puzzles (game_id, ply, fen, color, played_uci, solutions, best_line, refutation, tags, due_at, created_at)
    VALUES ('g1', 1, ?, 'w', 'a2a3', '[]', '{}', '{}', '[]', 0, 0)`).run(FEN).lastInsertRowid);
  store.recordAttempt(id, { correct: true, ms: 1, schedule: fresh, now: t });
  store.recordAttempt(id, { correct: false, ms: 1, schedule: schedule({}, false, t - 60_000), now: t - 60_000 });
  assert.equal(store.get('SELECT COUNT(*) AS n FROM attempts WHERE puzzle_id = ?', id).n, 2);
  assert.deepEqual({ ...store.get('SELECT due_at, last_result FROM puzzles WHERE id = ?', id) }, { due_at: fresh.dueAt, last_result: 'pass' });
  // a newer answer still updates it
  const later = schedule({}, false, t + 60_000);
  store.recordAttempt(id, { correct: false, ms: 1, schedule: later, now: t + 60_000 });
  assert.equal(store.get('SELECT last_result FROM puzzles WHERE id = ?', id).last_result, 'fail');
});

test('the offline queue holds due puzzles of your own and fresh Lichess ones', () => {
  const store = openDb(':memory:');
  store.db.prepare(`INSERT INTO games (id, username, pgn, end_time) VALUES ('g1', 'me', '', 1)`).run();
  const ins = store.db.prepare(`INSERT INTO puzzles (game_id, ply, fen, color, played_uci, solutions, best_line, refutation, tags, due_at, created_at)
    VALUES ('g1', ?, ?, 'w', 'a2a3', '[]', '{"uci":["f1c4"],"san":["Bc4"]}', '{}', '[]', ?, 0)`);
  ins.run(1, FEN, 0);
  ins.run(30, FEN, 0);
  ins.run(60, FEN, Date.now() + 86_400_000); // not due
  withPublic(store, [1000, 1100, 2500]);
  const q = offlineQueue(store, 'me', { rating: 1000 });
  assert.equal(q.own.length, 2);
  assert.ok(q.own.every((p) => p.best_line.uci[0] === 'f1c4'));
  assert.deepEqual(q.lichess.map((p) => p.id).sort(), ['p0', 'p1']);
});
