import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseInfo, toWhitePov } from '../src/engine.js';

test('parseInfo reads score, multipv and pv', () => {
  const i = parseInfo('info depth 12 seldepth 18 multipv 2 score cp -35 nodes 1000 nps 1 pv e7e5 g1f3 b8c6');
  assert.deepEqual(i, { multipv: 2, depth: 12, score: { cp: -35 }, pv: ['e7e5', 'g1f3', 'b8c6'], bound: false });
  assert.equal(parseInfo('info depth 3 score mate 2 lowerbound pv a1a2').bound, true);
  assert.equal(parseInfo('info string hello'), null);
});

test('toWhitePov flips Black-to-move scores and handles being mated', () => {
  assert.deepEqual(toWhitePov({ cp: 50 }, 'b'), { cp: -50 });
  assert.deepEqual(toWhitePov({ mate: 3 }, 'b'), { mate: -3 });
  assert.deepEqual(toWhitePov({ mate: 0 }, 'w'), { cp: -10000 });
});
