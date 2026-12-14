import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clue } from '../public/js/explain.js';

const OLD_GENERIC = 'What does their last move threaten? Deal with that first, then look for checks, captures and threats.';
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// 1.e4 e5 2.Qh5 Nc6 3.Bc4 Nf6?? : Qxf7 is mate
const SCHOLAR = 'r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 4 4';
// Nc7+ forks king and rook
const FORK = 'r3k3/8/8/1N6/8/8/8/4K3 w - - 0 1';
// the black knight on d4 is free
const FREE = '4k3/8/8/8/3n4/8/8/3RK3 w - - 0 1';

test('mate in one says so, then names the piece, then the square', () => {
  assert.match(clue(SCHOLAR, ['h5f7']).text, /checkmate in one/);
  const two = clue(SCHOLAR, ['h5f7'], { level: 2 });
  assert.match(two.text, /queen .*checkmate/);
  assert.deepEqual(two.squares, ['h5']);
  assert.deepEqual(clue(SCHOLAR, ['h5f7'], { level: 3 }).squares, ['h5', 'f7']);
});

test('a fork, a free piece and a quiet move each get their own clue', () => {
  assert.match(clue(FORK, ['b5c7']).text, /two things at once/);
  assert.match(clue(FORK, ['b5c7'], { level: 2 }).text, /knight .*two things/);
  assert.match(clue(FREE, ['d1d4']).text, /unprotected/);
  assert.match(clue(START, ['e2e4']).text, /pawn move/);
});

test('Lichess themes become plain-language clues', () => {
  assert.match(clue(START, ['g1f3'], { themes: ['middlegame', 'pin'] }).text, /pin/);
});

test('their last move is only blamed when it really attacks something', () => {
  // 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6: the pawn attacks the bishop; the answer (d4 here) doesn't save it
  const ruy = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
  assert.match(clue(ruy, ['d2d4'], { lastMove: 'a7a6' }).text, /last move attacks your bishop on b5/);
  // 1.e4 h6: a harmless last move is never blamed
  const quiet = 'rnbqkbnr/ppppppp1/7p/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
  assert.doesNotMatch(clue(quiet, ['d2d4'], { lastMove: 'h7h6' }).text, /last move/);
});

test('the old one-size-fits-all clue is gone', () => {
  for (const [fen, line] of [[START, ['e2e4']], [START, ['g1f3']], [FORK, ['b5c7']], [FREE, ['d1d4']], [SCHOLAR, ['h5f7']]]) {
    assert.notEqual(clue(fen, line).text, OLD_GENERIC);
  }
});

test('a wrong move: a trade is called a trade, and a Lichess move that also wins says so', async () => {
  const { consequence, describe } = await import('../public/js/explain.js');
  // 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6: Bxc6 dxc6 is a trade, not a lost bishop
  const fen = 'r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4';
  const after = 'r1bqkbnr/1ppp1ppp/p1B5/4p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 0 4';
  const r = { ...describe(fen, 'b5c6'), reply: describe(after, 'd7c6'), winAfter: 45 };
  assert.match(consequence(r, 60), /only a trade|don't come out ahead/);
  // 1.e4 e5 2.Nc3 Nf6 3.Nd5: Nxd5 exd5 is a trade, so it doesn't say the knight is lost
  const nd5 = 'rnbqkb1r/pppp1ppp/5n2/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 2 3';
  const afterNd5 = 'rnbqkb1r/pppp1ppp/5n2/3Np3/4P3/8/PPPP1PPP/R1BQKBNR b KQkq - 3 3';
  const r1 = { ...describe(nd5, 'c3d5'), reply: describe(afterNd5, 'f6d5'), winAfter: 40 };
  assert.match(consequence(r1, 55), /Nxd5 is only a trade/);
  assert.match(consequence({ san: 'Nd5', reply: { uci: 'f6d5', san: 'Nxd5', captured: 'n' }, winAfter: 40 }, 55, { fen: nd5, uci: 'c3d5' }), /only a trade/);
  // a knight that is really lost
  const hang = '4k3/8/8/8/3p4/8/1P6/1N2K3 w - - 0 1';
  const r2 = { ...describe(hang, 'b1c3'), reply: describe('4k3/8/8/8/3p4/2N5/1P6/4K3 b - - 1 1', 'd4c3'), winAfter: 10 };
  assert.match(consequence(r2, 50), /dxc3 and win your knight/);
  // a plain reply capture without the position is still described as before
  assert.match(consequence({ san: 'Nc3', reply: { san: 'dxc3', captured: 'n' } }, 50), /win your knight/);
  // Lichess puzzles: no winBest, but the move wins anyway
  assert.match(consequence({ san: 'Qd5', winAfter: 92, reply: { san: 'Kh8' } }), /Qd5 also wins, but this puzzle wants one specific move/);
  assert.doesNotMatch(consequence({ san: 'Qd5', winAfter: 20, reply: { san: 'Kh8' } }), /also wins/);
});
