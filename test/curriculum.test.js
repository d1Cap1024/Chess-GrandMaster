import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { OPENINGS, POSITIONS, ALL_LESSON_IDS } from '../public/js/curriculum.js';

test('every opening line is legal and its notes point at real moves', () => {
  for (const line of OPENINGS) {
    const chess = new Chess();
    for (const san of line.moves) assert.doesNotThrow(() => chess.move(san), `${line.id}: ${san}`);
    for (const ply of Object.keys(line.notes).map(Number)) assert.ok(ply < line.moves.length, `${line.id} note ${ply}`);
    // the line should end on the learner's move so the drill finishes with something to remember
    assert.equal(line.moves.length % 2 === 1, line.side === 'w', `${line.id} should end with ${line.side}'s move`);
  }
});

test('positions are legal, side to move is the learner, ids are unique', () => {
  for (const p of POSITIONS) {
    const chess = new Chess(p.fen);
    assert.equal(chess.turn(), p.side, p.id);
    assert.ok(!chess.isGameOver(), p.id);
  }
  assert.equal(new Set(ALL_LESSON_IDS).size, ALL_LESSON_IDS.length);
});
