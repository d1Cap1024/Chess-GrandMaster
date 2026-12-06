import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recommend } from '../src/insights.js';

const base = { games: { analyzed: 0 }, byPhase: [], byClock: [], tags: [], openings: [] };

test('losing on time is flagged even before any analysis', () => {
  const recs = recommend({ ...base, endings: [{ key: 'timeout', n: 6 }, { key: 'resigned', n: 4 }], timeUse: [{ key: 'opening', seconds: 21.4 }] });
  assert.equal(recs[0].kind, 'timeouts');
  assert.equal(recs[0].title, '60% of your losses are on time');
  assert.match(recs[0].detail, /21s per opening move/);
  assert.equal(recs[0].link.href, '#/play?clock=usual');
});

test('no time advice when few losses are on time', () => {
  const recs = recommend({ ...base, endings: [{ key: 'timeout', n: 1 }, { key: 'checkmated', n: 9 }] });
  assert.equal(recs.length, 0);
});
