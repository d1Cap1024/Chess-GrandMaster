import { test } from 'node:test';
import assert from 'node:assert/strict';
import { positionKey, knownIndex, takebackPlies, restoreSettings, reviewTargets, scoreGuesses, moveLabel } from '../public/js/playlog.js';
import { knownPositions, positionKey as serverKey } from '../src/sparring.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

test('positionKey ignores move counters and the en passant square, on both sides', () => {
  const a = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2';
  const b = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 4 9';
  assert.equal(positionKey(a), positionKey(b));
  assert.notEqual(positionKey(a), positionKey(b.replace(' w ', ' b ')));
  assert.notEqual(positionKey(a), positionKey(b.replace('KQkq', 'Kkq')));
  assert.equal(serverKey(a), positionKey(a));
});

test('knownIndex keeps the newest puzzle for a position and skips incomplete rows', () => {
  const key = positionKey(START);
  const index = knownIndex([
    { fenKey: key, played_san: 'f3', puzzle_id: 3 },
    { fenKey: key, played_san: 'g4', puzzle_id: 9 },
    { fenKey: 'x', played_san: null, puzzle_id: 10 },
    null,
  ]);
  assert.equal(index.get(key).played_san, 'g4');
  assert.equal(index.has('x'), false);
  assert.equal(knownIndex(undefined).size, 0);
});

test('knownPositions turns your puzzles into position keys', () => {
  const store = { all: (sql, user) => (user === 'me' ? [{ id: 5, fen: START, played_san: 'f3' }] : []) };
  assert.deepEqual(knownPositions(store, 'me'), [{ fenKey: positionKey(START), played_san: 'f3', puzzle_id: 5 }]);
  assert.deepEqual(knownPositions(store, 'other'), []);
});

test('takebackPlies undoes your move and the reply, or just your move while they think', () => {
  assert.equal(takebackPlies(['w', 'b'], 'w'), 2); // your move, their reply: your turn again
  assert.equal(takebackPlies(['w', 'b', 'w'], 'w'), 1); // they're still thinking
  assert.equal(takebackPlies([], 'w'), 0);
  assert.equal(takebackPlies(['w'], 'b'), 0); // only their first move: nothing of yours to take back
  assert.equal(takebackPlies(['w', 'b', 'w'], 'b'), 2);
});

test('restoreSettings keeps what is still on offer and drops the rest', () => {
  const offer = { levels: [{ elo: 400 }, { elo: 800 }], clocks: [{ base: 0, inc: 0 }, { base: 600, inc: 0 }], coachCount: 5 };
  assert.deepEqual(restoreSettings({ level: 800, color: 'b', clock: { base: 600, inc: 0 }, style: 'engine', coach: 2 }, offer),
    { level: 1, color: 'b', clock: 1, style: 'engine', coach: 2 });
  assert.deepEqual(restoreSettings({ level: 1234, color: 'x', clock: { base: 5, inc: 1 }, style: 'robot', coach: 9 }, offer),
    { level: null, color: null, clock: null, style: null, coach: null });
  assert.deepEqual(restoreSettings(null, offer), { level: null, color: null, clock: null, style: null, coach: null });
});

test('review: your mistakes and blunders are the targets, and guesses are scored against them', () => {
  const record = [
    { color: 'w', cls: 'good' }, { color: 'b', cls: null },
    { color: 'w', cls: 'inaccuracy' }, { color: 'b', cls: null },
    { color: 'w', cls: 'blunder', hung: true }, { color: 'b', cls: null },
    { color: 'w', cls: 'mistake' },
  ];
  assert.deepEqual(reviewTargets(record, 'w'), [4, 6]);
  assert.deepEqual(reviewTargets(record, 'b'), []);
  const s = scoreGuesses(new Set([6, 2, 0, 1]), record, 'w'); // 1 is their move: ignored
  assert.deepEqual(s, { found: [6], missed: [4], near: [2], extra: [0] });
  assert.deepEqual(scoreGuesses(new Set(), record, 'w'), { found: [], missed: [4, 6], near: [], extra: [] });
});

test('moveLabel numbers moves from wherever the game started', () => {
  assert.equal(moveLabel(0), '1.');
  assert.equal(moveLabel(1), '1…');
  assert.equal(moveLabel(4), '3.');
  assert.equal(moveLabel(0, 1), '1…'); // Black to move first
  assert.equal(moveLabel(0, 40), '21.');
});
