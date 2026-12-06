import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { openDb } from '../src/db.js';
import { hungPieces, hungReport, gradeSelfReview } from '../src/habits.js';
import { hangs, aheadNote } from '../public/js/why.js';
import { clockSummary, targetPerMove } from '../public/js/clock.js';
import { todayReport } from '../src/today.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** A game as analysed rows: each move with its position and a classification by ply. */
function movesOf(sans, cls = {}, userColor = 'w') {
  const chess = new Chess();
  return sans.map((san, ply) => {
    const fenBefore = chess.fen();
    const m = chess.move(san);
    return {
      ply, color: m.color, isUser: m.color === userColor, san: m.san, uci: m.from + m.to, fenBefore,
      evalBefore: 0, evalAfter: 0, bestUci: null, bestSan: null, pv: [], winBefore: 50, winAfter: 50, winDrop: 0,
      accuracy: 90, classification: cls[ply] ?? 'good', phase: 'opening', clock: null, clockBucket: null,
    };
  });
}

function addGame(store, id, endTime, moves, puzzles = []) {
  store.insertGames([{ id, username: 'a', url: null, pgn: '1. e4', white: 'a', black: 'b', whiteElo: null, blackElo: null,
    userColor: 'w', userElo: null, result: 'loss', resultDetail: 'timeout', timeClass: 'rapid', timeControl: '600',
    baseSeconds: 600, increment: 0, rated: 1, endTime, eco: null, opening: null, openingFamily: null }]);
  store.saveAnalysis(id, { userAccuracy: 60, oppAccuracy: 60, moves, puzzles });
}

test('a hung piece: left where it can be taken, not a fair trade', () => {
  // 1.e4 e5 2.Nf3 d6 3.Ng5: the queen on d8 takes the knight for free
  assert.deepEqual(hangs('rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3', 'f3g5'), { square: 'g5', type: 'n' });
  assert.equal(hangs(START, 'g1f3'), null);
  // Bxc6 is a bishop for a knight: the bishop on c6 can be taken back, but that's a trade
  assert.equal(hangs('r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', 'b5c6'), null);
  // pawns don't count: 1.e4 d5 2.e5?? is just a pawn
  assert.equal(hangs('rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2', 'b2b4'), null);
});

test('pieces hung per game, week by week, counted only when they cost you', () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  const now = 1_800_000_000;
  const blunder = ['e4', 'e5', 'Nf3', 'd6', 'Ng5', 'Qxg5'];
  addGame(store, 'g1', now - 3600, movesOf(blunder, { 4: 'blunder' })); // this week: one hung knight
  addGame(store, 'g2', now - 7200, movesOf(blunder)); // the same move, but the engine didn't mind: not counted
  addGame(store, 'g3', now - 8 * 86_400, movesOf(blunder, { 4: 'mistake' })); // last week
  const games = hungPieces(store, 'a');
  assert.deepEqual(games.find((g) => g.id === 'g1').hung, [{ ply: 4, san: 'Ng5', piece: 'knight', square: 'g5' }]);
  const r = hungReport(store, 'a', { now, weeks: 2 });
  assert.deepEqual([r.thisWeek.games, r.thisWeek.hung, r.thisWeek.perGame], [2, 1, 0.5]);
  assert.deepEqual([r.lastWeek.games, r.lastWeek.perGame], [1, 1]);
  assert.equal(r.latest[0].gameId, 'g1');
  assert.equal(todayReport(store, 'a', { now: now * 1000 }).hung.thisWeek.perGame, 0.5);
});

test('finding your own mistakes: exact, one move off, missed and extra flags', () => {
  const moves = movesOf(['e4', 'e5', 'Nf3', 'd6', 'Ng5', 'Qxg5', 'd4', 'Qxg2', 'Qf3', 'Qxh1'], { 4: 'blunder', 6: 'inaccuracy', 8: 'mistake' })
    .map((m) => ({ ...m, is_user: m.isUser ? 1 : 0 }));
  const g = gradeSelfReview(moves, [4, 6, 3]); // 3 is the opponent's move: ignored
  assert.deepEqual([g.found, g.missed, g.score], [[4], [], { found: 2, total: 2 }]);
  assert.deepEqual(g.near, [8]); // 6 is next to the mistake at 8
  assert.deepEqual(g.extra, []);
  const g2 = gradeSelfReview(moves, [0]);
  assert.deepEqual([g2.found, g2.near, g2.missed, g2.extra.map((x) => x.san)], [[], [], [4, 8], ['e4']]);
  assert.deepEqual(gradeSelfReview(moves, []).score, { found: 0, total: 2 });
});

test('won positions come back until you win them, unwon ones first', () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  const p = (ply, winBefore) => ({ gameId: 'g1', ply, fen: START, color: 'w', playedSan: 'a3', playedUci: 'a2a3', solutions: ['e2e4'],
    bestLine: { uci: [], san: [] }, refutation: { uci: [], san: [] }, winBefore, winAfterPlayed: 40, winAfterBest: 80,
    classification: 'blunder', phase: 'middlegame', clockBucket: null, tags: ['threw-away-win'] });
  addGame(store, 'g1', 1000, [], [p(10, 80), p(20, 95), { ...p(30, 50), tags: ['collapsed'] }]);
  const first = store.nextWonPosition('a');
  assert.deepEqual([first.total, first.won, first.position.ply], [2, 0, 10]); // the game's first slip first
  store.recordConversion('a', first.position.id, 'loss', 1);
  assert.equal(store.nextWonPosition('a').position.ply, 20); // fewer tries first
  const second = store.nextWonPosition('a').position;
  store.recordConversion('a', second.id, 'win', 2);
  const next = store.nextWonPosition('a', { skip: first.position.id });
  assert.equal(next.won, 1);
  assert.equal(next.position.id, second.id); // the only other one, though already won
  assert.equal(store.nextWonPosition('a').position.id, first.position.id); // not yet won
});

test('the clock summary finds slow openings and long thinks', () => {
  assert.equal(targetPerMove(600), 15);
  const moves = [
    ...Array.from({ length: 10 }, (_, i) => ({ moveNo: i + 1, san: 'x', seconds: 20 })),
    { moveNo: 11, san: 'Qh5', seconds: 95 },
    { moveNo: 12, san: 'Nf3', seconds: 5 },
  ];
  const c = clockSummary(moves, { base: 600 });
  assert.equal(c.used, 300);
  assert.deepEqual(c.groups.map((g) => [g.label, g.moves, Math.round(g.avg)]), [['Moves 1–10', 10, 20], ['Moves 11–25', 2, 50]]);
  assert.equal(c.longest[0].san, 'Qh5');
  assert.match(c.advice[0], /first ten moves took 20s each/);
  assert.match(c.advice[1], /11\. Qh5 took 1:35/);
  assert.match(clockSummary(moves, { base: 600, flagged: true }).advice.at(-1), /lost on time/);
  assert.match(clockSummary([{ moveNo: 1, san: 'e4', seconds: 2 }], { base: 600 }).advice[0], /Good pace/);
});

test('trading pieces when ahead is praised', () => {
  // White is a rook up and trades knights on d5
  const fen = '4k3/8/8/3n4/8/2N5/8/R3K3 w - - 0 1';
  assert.match(aheadNote(fen, 'c3d5'), /traded knights while ahead/);
  assert.equal(aheadNote(START, 'e2e4'), null);
});

test('won positions: the first slip of each game before later ones from the same game', () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  const p = (gameId, ply, winBefore) => ({ gameId, ply, fen: START, color: 'w', playedSan: 'a3', playedUci: 'a2a3', solutions: ['e2e4'],
    bestLine: { uci: [], san: [] }, refutation: { uci: [], san: [] }, winBefore, winAfterPlayed: 40, winAfterBest: 80,
    classification: 'blunder', phase: 'endgame', clockBucket: null, tags: ['threw-away-win'] });
  addGame(store, 'g1', 1000, [], [p('g1', 40, 99), p('g1', 42, 99)]);
  addGame(store, 'g2', 2000, [], [p('g2', 30, 80)]);
  const first = store.nextWonPosition('a').position;
  assert.deepEqual([first.game_id, first.ply], ['g1', 40]);
  const next = store.nextWonPosition('a', { skip: first.id }).position;
  assert.equal(next.game_id, 'g2'); // another game before move 42 of the same one
});
