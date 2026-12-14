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
    // chess.js accepts a FEN where the side not to move is in check; Stockfish refuses it
    const flipped = p.fen.split(' ');
    flipped[1] = flipped[1] === 'w' ? 'b' : 'w';
    flipped[3] = '-';
    assert.ok(!new Chess(flipped.join(' ')).inCheck(), `${p.id}: the side not to move is in check`);
  }
  assert.equal(new Set(ALL_LESSON_IDS).size, ALL_LESSON_IDS.length);
});

test('every lesson has a level, positions have a known goal, levels follow ratings', async () => {
  const { LEVELS, levelFor } = await import('../public/js/curriculum.js');
  const ids = LEVELS.map((l) => l.id);
  for (const l of [...OPENINGS, ...POSITIONS]) assert.ok(ids.includes(l.level), `${l.id} level ${l.level}`);
  for (const p of POSITIONS) {
    assert.ok(['mate', 'promote', 'hold'].includes(p.goal), p.id);
    assert.ok(p.par > 0 && p.tips.length, p.id);
  }
  for (const id of ids) assert.ok(OPENINGS.some((o) => o.level === id) && POSITIONS.some((p) => p.level === id), `content for ${id}`);
  assert.deepEqual([null, 100, 999, 1000, 1799, 1800, 2700].map(levelFor), ['beginner', 'beginner', 'beginner', 'club', 'club', 'advanced', 'advanced']);
});
