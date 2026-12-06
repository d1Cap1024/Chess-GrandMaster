import { test } from 'node:test';
import assert from 'node:assert/strict';
import { winPercent, moverWin, classify, moveAccuracy, gameAccuracy, scoreToCp, phaseOf, clockBucket } from '../src/evaluate.js';

test('winPercent is 50 at equality, symmetric, and saturates on mate', () => {
  assert.equal(winPercent(0), 50);
  assert.ok(Math.abs(winPercent(300) + winPercent(-300) - 100) < 1e-9);
  assert.ok(winPercent(300) > 70 && winPercent(300) < 80);
  assert.equal(winPercent(scoreToCp({ mate: 3 })), 100);
  assert.equal(winPercent(scoreToCp({ mate: -1 })), 0);
});

test('moverWin flips for Black', () => {
  assert.equal(moverWin(0, 'b'), 50);
  assert.ok(moverWin(500, 'b') < 20);
});

test('classify thresholds', () => {
  assert.equal(classify(2), 'good');
  assert.equal(classify(5), 'inaccuracy');
  assert.equal(classify(12), 'mistake');
  assert.equal(classify(40), 'blunder');
});

test('accuracy is 100 for a perfect move and falls with loss', () => {
  assert.ok(moveAccuracy(60, 60) > 99.9);
  assert.ok(moveAccuracy(60, 20) < 20);
  assert.ok(gameAccuracy([100, 100, 10]) < (100 + 100 + 10) / 3);
});

test('phase and clock buckets', () => {
  assert.equal(phaseOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 0), 'opening');
  assert.equal(phaseOf('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', 30), 'middlegame');
  assert.equal(phaseOf('4k3/8/8/8/8/8/4P3/R3K3 w - - 0 1', 30), 'endgame');
  assert.equal(clockBucket(15, 180), 'time-trouble');
  assert.equal(clockBucket(50, 180), 'low');
  assert.equal(clockBucket(150, 180), 'comfortable');
  assert.equal(clockBucket(null, 180), null);
});
