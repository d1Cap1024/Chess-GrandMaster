import { test } from 'node:test';
import assert from 'node:assert/strict';
import { threatQuestion, whyItWorks, passFen, describeThreat, loosePieces, losesPiece, hangs, NO_THREAT } from '../public/js/why.js';
import { openingFeedback, openingSummary, freeCaptures } from '../public/js/principles.js';
import { Chess } from 'chess.js';
import { openDb } from '../src/db.js';
import { todayReport } from '../src/today.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
// 1.e4 e5 2.Qh5 Nc6 3.Bc4: Black to move, White threatens Qxf7#
const SCHOLAR = 'r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 3';
const seq = (xs) => { let i = 0; return () => xs[i++ % xs.length]; };

test('the threat question has the real threat, harmless wrong answers and "nothing serious"', () => {
  const q = threatQuestion(SCHOLAR, 'h5f7', { rand: seq([0.1, 0.7, 0.3]) });
  assert.equal(q.answer, 'Checkmate with Qxf7#');
  assert.ok(q.options.includes(q.answer));
  assert.ok(q.options.includes(NO_THREAT));
  assert.equal(new Set(q.options).size, q.options.length);
  // the wrong answers are captures that would lose material (defended pawns taken by the queen)
  for (const o of q.options.filter((x) => x !== q.answer && x !== NO_THREAT)) assert.match(o, /^Take your pawn/);
});

test('with no threat, "nothing serious" is the answer; in check there is no question', () => {
  const q = threatQuestion(START, null);
  assert.equal(q.answer, NO_THREAT);
  assert.equal(passFen('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3'), null); // White is mated/in check
  assert.equal(threatQuestion('rnbqkbnr/ppp2ppp/8/1B1pp3/4P3/8/PPPP1PPP/RNBQK1NR b KQkq - 1 3', null), null); // Black in check
});

test('threats are described in words: captures, forks and plain attacks', () => {
  // White knight on d5 can jump to c7: check and attacks the rook on a8
  const fork = describeThreat('r3k2r/ppp2ppp/8/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1', 'd5c7');
  assert.equal(fork.kind, 'capture'); // Nxc7 takes a pawn first
  const quiet = describeThreat('r3k2r/pp3ppp/8/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1', 'd5c7');
  assert.equal(quiet.kind, 'fork');
  assert.match(quiet.text, /check, and it also attacks your rook/);
});

test('why the answer works: mate, forks, free pieces, saving a piece, stopping a threat', () => {
  assert.deepEqual(whyItWorks('r1bqkbnr/pppp1ppp/2n5/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR w KQkq - 3 3', ['h5f7']), ['Qxf7# is checkmate.']);
  const fork = whyItWorks('r3k2r/pp3ppp/8/3N4/8/8/PPP2PPP/R3K2R w KQkq - 0 1', ['d5c7', 'e8d7', 'c7a8']);
  assert.match(fork[0], /Nc7\+ is check and also attacks their rook/);
  assert.match(fork.at(-1), /you've won a rook/);
  assert.deepEqual(whyItWorks('rnbqkb1r/pppp1ppp/8/4p3/4n3/2N5/PPPP1PPP/R1BQKBNR w KQkq - 0 1', ['c3e4']), ['Nxe4 takes a knight that nothing defends.']);
  // the bishop on b5 is attacked by the a6 pawn: retreating it saves it
  assert.deepEqual(whyItWorks('rnbqkbnr/1ppp1ppp/p7/1B2p3/4P3/8/PPPP1PPP/RNBQK1NR w KQkq - 0 3', ['b5a4']), ['It moves your bishop out of danger.']);
  assert.deepEqual(whyItWorks(SCHOLAR, ['g7g6', 'h5f3', 'g8f6'], { threatUci: 'h5f7' }), ['It stops their checkmate threat.']);
  assert.deepEqual(whyItWorks(START, []), []);
});

test('opening principles: good habits praised, bad ones named, hanging pieces caught', () => {
  const fb = (fen, uci, earlier) => openingFeedback(fen, uci, earlier);
  assert.deepEqual(fb(START, 'e2e4').good, ['Took space in the centre.']);
  assert.deepEqual(fb(START, 'g1f3').good, ['Developed your knight.']);
  assert.match(fb(START, 'g1h3').bad[0], /knight on the edge/);
  assert.match(fb(START, 'a2a3').bad[0], /side pawn/);
  assert.match(fb(START, 'f2f3').bad[0], /f-pawn/);
  const afterE4E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
  assert.match(fb(afterE4E5, 'd1h5').bad[0], /Queen out early/);
  // 1.e4 d5 2.Nf3 e5: Ng5 can be taken by the queen
  const hang = fb('rnbqkbnr/ppp2ppp/8/3pp3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3', 'f3g5', [{ from: 'g1', to: 'f3' }]);
  assert.ok(hang.hung);
  assert.match(hang.bad[0], /knight on g5 can be taken/);
  assert.ok(hang.bad.some((t) => /Same piece twice/.test(t)));
  // castling
  const castle = fb('r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', 'e1g1');
  assert.deepEqual([castle.castled, castle.good[0]], [true, 'Castled: your king is safe and a rook joins the game.']);
  // a free pawn left on the board is pointed out
  const free = new Chess('rnbqkbnr/pppp1ppp/8/4p3/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2');
  assert.equal(freeCaptures(free)[0].san, 'dxe5');
  assert.match(fb(free.fen(), 'g1f3').bad[0], /could have taken the pawn on e5/);
  assert.equal(illegal(), null);
  function illegal() { return fb(START, 'e2e5'); }
});

test('opening summary counts development, castling and the centre', () => {
  const s = openingSummary('r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 w kq - 1 5', 'w');
  assert.deepEqual(s, { developed: 2, castled: true, centre: 1 });
  assert.deepEqual(loosePieces(new Chess(START), 'w'), []);
});

test('a missed puzzle is practised with a fresh position first, once', () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  store.insertGames([{ id: 'g1', username: 'a', pgn: '1. e4', userColor: 'w', endTime: 1, result: 'loss' }].map((g) => ({
    url: null, white: 'a', black: 'b', whiteElo: null, blackElo: null, userElo: null, resultDetail: null, timeClass: 'blitz',
    timeControl: null, baseSeconds: null, increment: null, rated: 0, eco: null, opening: null, openingFamily: null, ...g,
  })));
  store.saveAnalysis('g1', { userAccuracy: 50, oppAccuracy: 50, moves: [], puzzles: [{
    gameId: 'g1', ply: 0, fen: START, color: 'w', playedSan: 'a3', playedUci: 'a2a3', solutions: ['e2e4'],
    bestLine: { uci: ['e2e4'], san: ['e4'] }, refutation: { uci: [], san: [] }, winBefore: 50, winAfterPlayed: 40,
    winAfterBest: 50, classification: 'mistake', phase: 'opening', clockBucket: null, tags: ['missed-capture'],
  }] });
  const p = store.nextPuzzle('a');
  assert.equal(store.wantsTransfer('a', p), false); // never tried
  store.recordAttempt(p.id, { correct: false, schedule: { dueAt: 0, intervalDays: 0, ease: 2.3, reps: 1, lapses: 1 }, now: 1000 });
  const missed = store.getPuzzle(p.id);
  assert.equal(store.wantsTransfer('a', missed), true);
  store.recordPublicAttempt('a', 'X', { correct: true, schedule: { dueAt: 0, intervalDays: 1, ease: 2.5, reps: 1, lapses: 0 }, forPuzzle: p.id, now: 2000 });
  assert.equal(store.wantsTransfer('a', missed), false);
  // a fresh-only Lichess pick skips due reviews
  const fen = 'r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24';
  store.replacePublicPuzzles([{ id: 'X', fen, moves: 'f2g3 e6e7', rating: 1000, themes: 'hangingPiece', popularity: 90, url: 'u' },
    { id: 'Y', fen, moves: 'f2g3 e6e7', rating: 1000, themes: 'hangingPiece', popularity: 90, url: 'u' }]);
  for (let i = 0; i < 6; i++) store.recordPublicAttempt('a', `Z${i}`, { correct: true, schedule: { dueAt: 9e12, intervalDays: 1, ease: 2.5, reps: 1, lapses: 0 }, now: 3000 + i });
  assert.equal(store.nextPublic('a', { rating: 1000, themes: ['hangingPiece'], strict: true, now: 5000 }).id, 'X'); // due review
  assert.equal(store.nextPublic('a', { rating: 1000, themes: ['hangingPiece'], strict: true, freshOnly: true, now: 5000 }).id, 'Y');
});

test('Today tells beginners to play the principles game', () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  assert.equal(todayReport(store, 'a', { rating: 400 }).level, 'beginner');
  assert.equal(todayReport(store, 'a', { rating: 1500 }).level, 'club');
  store.logActivity('a', 'principles');
  assert.equal(todayReport(store, 'a', { rating: 400 }).done.lessons, 1);
});

test('a quiet threat is described by what it leads to, and vague moves are never wrong answers', () => {
  // White (to move after a pass) plays Qh5, threatening Qxf7#; Black's knight on c6 and bishop on c5 are out
  const fen = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/8/PPPP1PPP/RNBQK1NR b KQkq - 0 3';
  const q = threatQuestion(fen, 'd1h5', { line: ['d1h5', 'a7a6', 'h5f7'], rand: seq([0.2, 0.6]) });
  assert.equal(q.answer, 'Qh5, then a6 Qxf7#: checkmate');
  assert.ok(q.options.every((o) => !/setting something up/.test(o)));
  // a quiet move that wins a piece a move later
  const pass = passFen('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2');
  // Bb5 then Bxc6 dxc6 is only a trade: not described as winning anything
  assert.equal(describeThreat(pass, 'f1b5', ['f1b5', 'a7a6', 'b5c6', 'd7c6']).kind, 'move');
  // a discovered attack: the knight steps away (attacking nothing) and the bishop on b2 wins the rook on h8
  const disc = passFen('4k2r/pp6/8/8/3N4/8/1B3PPP/6K1 b - - 0 1');
  assert.equal(describeThreat(disc, 'd4e2', ['d4e2', 'a7a6', 'b2h8']).text, 'Ne2, then a6 Bxh8: it wins your rook');
  assert.equal(describeThreat(pass, 'd2d3').kind, 'move'); // without a line, still the plain description
});

test('losesPiece plays out legal captures and exchanges', () => {
  // check first: the king can't take the bishop (the knight defends it) and the pawn can't take the knight
  // while in check, so Bxg3+ loses nothing (the old check called the knight on e2 lost)
  const bxg3 = '8/3n3p/7P/8/7k/3p2p1/3PNB2/3K4 w - - 0 46';
  assert.equal(losesPiece(bxg3, 'f2g3'), null);
  assert.ok(hangs(bxg3, 'f2g3'));
  // undefended (the d-pawn blocks the queen), and a pawn takes it
  const nd4 = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
  assert.deepEqual(losesPiece(nd4, 'f3d4'), { square: 'd4', type: 'n', take: { uci: 'e5d4', san: 'exd4' }, gain: 3 });
  // defended, but a pawn takes it: knight for pawn, two points
  assert.deepEqual(losesPiece('4k3/8/8/8/3p4/8/1P6/1N2K3 w - - 0 1', 'b1c3'), { square: 'c3', type: 'n', take: { uci: 'd4c3', san: 'dxc3' }, gain: 2 });
  // a trade is not a loss
  assert.equal(losesPiece('r1bqkbnr/1ppp1ppp/p1n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 0 4', 'b5c6'), null);
  // the only attacker is pinned
  assert.equal(losesPiece('4k3/8/2n5/1B6/8/5N2/8/4K3 w - - 0 1', 'f3d4'), null);
  // still loses an undefended piece
  assert.deepEqual(losesPiece('rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3', 'f3g5')?.take.san, 'Qxg5');
});

test('wrong answers in the threat question are never real threats, and a quiet answer has a quiet twin', () => {
  // a3 would attack the knight on b4: worded as a threat, so never offered as a wrong answer
  const fen = 'r3k3/8/8/8/1n6/8/P4PPP/4K2R b K - 0 1';
  for (let i = 0; i < 30; i++) {
    let x = i / 30;
    const q = threatQuestion(fen, null, { rand: () => { x = (x * 9301 + 0.49297) % 1; return x; } });
    for (const o of q.options) assert.doesNotMatch(o, /attacking your|also attacks/);
  }
  // Bb5 (a quiet move) is the answer: it is described concretely, and so is another quiet option
  const q = threatQuestion('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2', 'f1b5', { rand: () => 0.5 });
  assert.equal(q.answer, 'Bb5, eyeing your knight on c6');
  assert.equal(q.options.filter((o) => /, (eyeing|bringing|pushing|castling)/.test(o)).length, 2);
  assert.ok(q.options.every((o) => !/setting something up/.test(o)));
});

test('"it stops their checkmate threat" without the engine\'s threat', () => {
  assert.deepEqual(whyItWorks(SCHOLAR, ['g7g6']), ['It stops their checkmate threat.']);
  assert.deepEqual(whyItWorks(SCHOLAR, ['a7a6']), []); // doesn't stop Qxf7#
});

test('king moves only cost castling when they really do', () => {
  const bad = (fen, uci) => openingFeedback(fen, uci).bad.filter((t) => /King moves/.test(t));
  // could still castle: warned
  assert.equal(bad('r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', 'e1e2').length, 1);
  // Kh1 after castling
  assert.equal(bad('r1bq1rk1/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQ1RK1 w - - 1 6', 'g1h1').length, 0);
  // out of check (no rights lost by choice), and a king capture
  assert.equal(bad('rnb1kbnr/pppp1ppp/8/4p3/4P2q/5P2/PPPP2PP/RNBQKBNR w KQkq - 1 3', 'e1e2').length, 0);
  assert.equal(bad('rnbqkbnr/pppp1ppp/8/8/8/8/PPPPqPPP/RNB1KBNR w KQkq - 0 4', 'e1e2').length, 0);
});
