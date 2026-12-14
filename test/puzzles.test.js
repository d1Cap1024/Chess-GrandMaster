import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isRepeat } from '../src/puzzles.js';
import { openDb } from '../src/db.js';
import { schedule } from '../src/srs.js';

test('a puzzle with the same answer a few moves later is a repeat', () => {
  const kept = [{ ply: 5, best: 'e5f4' }];
  assert.equal(isRepeat(kept, { ply: 7, best: 'e5f4' }), true);
  assert.equal(isRepeat(kept, { ply: 7, best: 'g8f6' }), false);
  assert.equal(isRepeat(kept, { ply: 41, best: 'e5f4' }), false); // much later: a new situation
});

function seed(store, n, { game = 'g1', plyStep = 20 } = {}) {
  store.db.prepare(`INSERT INTO games (id, username, pgn, end_time) VALUES (?, 'me', '', 1)`).run(game);
  const ins = store.db.prepare(`INSERT INTO puzzles (game_id, ply, fen, color, played_uci, solutions, best_line, refutation, tags, due_at, created_at)
    VALUES (?, ?, '8/8/8/8/8/8/8/8 w - - 0 1', 'w', 'a2a3', '[]', ?, '{}', '[]', 0, 0)`);
  for (let i = 0; i < n; i++) ins.run(game, i * plyStep + 1, JSON.stringify({ uci: [`b${i % 8 + 1}b2`], san: [] }));
}

test('missed puzzles are spaced out instead of coming straight back', () => {
  const store = openDb(':memory:');
  seed(store, 10);
  const seen = [];
  let now = 0;
  for (let i = 0; i < 12; i++) {
    const p = store.nextPuzzle('me', { now });
    seen.push(p.id);
    store.recordAttempt(p.id, { correct: false, schedule: schedule(p, false, now), now });
    now += 5 * 60_000; // five minutes per puzzle
  }
  for (let i = 1; i < seen.length; i++) {
    const gap = seen.slice(Math.max(0, i - 6), i);
    assert.ok(!gap.includes(seen[i]), `puzzle ${seen[i]} came back within 6 puzzles: ${seen.join(',')}`);
  }
});

test('with one puzzle left it is still offered', () => {
  const store = openDb(':memory:');
  seed(store, 1);
  const p = store.nextPuzzle('me');
  store.recordAttempt(p.id, { correct: false, schedule: { ...schedule(p, false, 0), dueAt: 0 }, now: 0 });
  assert.equal(store.nextPuzzle('me', { now: 1 })?.id, p.id);
});

test('repeat puzzles already in the database are removed on open', () => {
  const store = openDb(':memory:');
  seed(store, 3, { plyStep: 2 }); // plies 1, 3, 5 with answers b1b2, b2b2, b3b2: all different
  store.db.prepare(`UPDATE puzzles SET best_line = '{"uci":["e5f4"]}'`).run();
  assert.equal(store.dropRepeatPuzzles(), 2);
  assert.deepEqual(store.db.prepare('SELECT ply FROM puzzles').all().map((r) => r.ply), [1]);
});

test('a solve after a hint is not a clean solve', () => {
  const now = 1_000_000_000_000;
  const clean = schedule({ reps: 0, interval_days: 0, ease: 2.5 }, true, now);
  const hinted = schedule({ reps: 0, interval_days: 0, ease: 2.5 }, true, now, { hinted: true });
  assert.equal(clean.intervalDays, 2);
  assert.equal(hinted.intervalDays, 1);
  assert.ok(hinted.ease < 2.5 && hinted.lapses === 0);
  // a long interval doesn't grow on a hinted solve
  assert.equal(schedule({ reps: 4, interval_days: 20, ease: 2.5 }, true, now, { hinted: true }).intervalDays, 1);
});
