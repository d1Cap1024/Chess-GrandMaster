import { test } from 'node:test';
import assert from 'node:assert/strict';
import { schedule } from '../src/srs.js';

const now = 1_000_000_000_000;
const DAY = 86_400_000;

test('a miss comes back in 10 minutes and lowers ease', () => {
  const s = schedule({ reps: 0, ease: 2.5, lapses: 0, interval_days: 0 }, false, now);
  assert.equal(s.dueAt, now + 10 * 60_000);
  assert.equal(s.lapses, 1);
  assert.ok(s.ease < 2.5);
});

test('first solve waits 2 days, after a miss only 1, then intervals grow', () => {
  assert.equal(schedule({ reps: 0, interval_days: 0 }, true, now).intervalDays, 2);
  const afterMiss = schedule({ reps: 1, interval_days: 0, lapses: 1, last_result: 'fail', ease: 2.3 }, true, now);
  assert.equal(afterMiss.intervalDays, 1);
  const grown = schedule({ reps: 2, interval_days: 2, ease: 2.5 }, true, now);
  assert.equal(grown.intervalDays, 5);
  assert.equal(grown.dueAt, now + 5 * DAY);
});
