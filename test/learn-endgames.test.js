import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { ENDGAMES, ENDGAME_IDS, practiceId, findPractice, courseProgress, judgeMine, judgeReply, stalemateMoves, safeQueen } from '../public/js/endgames.js';
import { ALL_LESSON_IDS, OPENINGS, POSITIONS } from '../public/js/curriculum.js';
import { learnTab, nextStep, dueSummary } from '../public/js/learnplan.js';

/** The side NOT to move must not be in check (chess.js accepts such FENs; Stockfish refuses them). */
function otherSideInCheck(fen) {
  const f = fen.split(' ');
  f[1] = f[1] === 'w' ? 'b' : 'w';
  f[3] = '-';
  return new Chess(f.join(' ')).inCheck();
}

/** Can the side to move force mate within `n` of its moves? (small brute force, fine for n <= 2 here) */
function mateIn(chess, n) {
  for (const m of chess.moves({ verbose: true })) {
    chess.move(m);
    let ok = chess.isCheckmate();
    if (!ok && n > 1 && !chess.isGameOver()) {
      ok = chess.moves({ verbose: true }).every((r) => { chess.move(r); const w = mateIn(chess, n - 1); chess.undo(); return w; });
    }
    chess.undo();
    if (ok) return true;
  }
  return false;
}

const pieces = (chess, color) => chess.board().flat().filter((p) => p && p.color === color).map((p) => p.type);

test('every endgame practice position is legal, the learner is to move, and the game is still on', () => {
  for (const lesson of ENDGAMES) {
    assert.ok(lesson.explain.length >= 3 && lesson.tips.length && lesson.practice.length, lesson.id);
    for (const t of lesson.practice) {
      const chess = new Chess(t.fen);
      const where = `${lesson.id}: ${t.fen}`;
      assert.equal(chess.turn(), t.side, where);
      assert.ok(!otherSideInCheck(t.fen), `${where}: the side not to move is in check`);
      assert.ok(!chess.isGameOver(), where);
      assert.ok(['mate', 'promote', 'draw'].includes(t.goal), where);
      assert.ok(Number.isInteger(t.limit) && t.limit > 0, where);
      assert.equal(pieces(chess, 'w').filter((p) => p === 'k').length, 1, where);
      assert.equal(pieces(chess, 'b').filter((p) => p === 'k').length, 1, where);
    }
  }
});

test('each goal is reachable in principle', () => {
  for (const lesson of ENDGAMES) {
    for (const t of lesson.practice) {
      const chess = new Chess(t.fen);
      const mine = pieces(chess, t.side);
      const theirs = pieces(chess, t.side === 'w' ? 'b' : 'w');
      const where = `${lesson.id}: ${t.fen}`;
      if (t.goal === 'mate') {
        assert.ok(mine.some((p) => 'qr'.includes(p)), `${where}: needs a queen or rook to mate`);
        if (t.limit <= 2) assert.ok(mateIn(new Chess(t.fen), t.limit), `${where}: no mate in ${t.limit}`);
      }
      if (t.goal === 'promote') assert.ok(mine.includes('p') && theirs.length === 1, `${where}: a pawn against a bare king`);
      // defending: a bare king against king and pawn, where catching the pawn ends it
      if (t.goal === 'draw') assert.ok(mine.length === 1 && theirs.includes('p'), where);
    }
  }
});

test('the stalemate lesson really has stalemate traps (and the mate positions have a non-stalemating way)', () => {
  const lesson = ENDGAMES.find((l) => l.id === 'e-stalemate');
  for (const t of lesson.practice) {
    const traps = stalemateMoves(t.fen);
    assert.ok(traps.length > 0, `${t.fen} should have a stalemating move`);
    assert.ok(new Chess(t.fen).moves().length > traps.length, t.fen);
  }
  assert.ok(stalemateMoves('7k/8/6K1/8/8/8/8/5Q2 w - - 0 1').includes('f1f7'));
});

test('practice ids are unique, accepted by the lessons API, and found again', () => {
  assert.equal(new Set(ALL_LESSON_IDS).size, ALL_LESSON_IDS.length);
  for (const id of ENDGAME_IDS) assert.ok(ALL_LESSON_IDS.includes(id), id);
  assert.equal(ENDGAME_IDS.length, ENDGAMES.reduce((n, l) => n + l.practice.length, 0));
  const lesson = ENDGAMES[1];
  assert.equal(findPractice(practiceId(lesson, 1)).task, lesson.practice[1]);
  assert.equal(findPractice('p-queen-mate'), null);
  // lessons the course replaces are real key positions
  for (const id of ENDGAMES.flatMap((l) => l.covers ?? [])) assert.ok(POSITIONS.some((p) => p.id === id), id);
});

test('course progress counts solved practice positions per lesson', () => {
  const [first, second] = ENDGAMES;
  const progress = Object.fromEntries(first.practice.map((_, i) => [practiceId(first, i), { completed_at: 1 }]));
  progress[practiceId(second, 0)] = { last_result: 'failed', completed_at: null };
  const c = courseProgress(progress);
  assert.deepEqual([c.lessons[0].done, c.lessons[0].total], [first.practice.length, first.practice.length]);
  assert.equal(c.lessons[1].done, 0);
  assert.equal(c.next.lesson, second);
  assert.equal(c.finished, false);
  assert.equal(courseProgress(Object.fromEntries(ENDGAME_IDS.map((id) => [id, { completed_at: 1 }]))).finished, true);
});

const play = (fen, san) => { const c = new Chess(fen); const m = c.move(san); return [c, m]; };

test('judging: mate wins, stalemate fails with an explanation, running out of moves fails', () => {
  const task = { goal: 'mate', limit: 1, side: 'w' };
  const fen = '7k/8/6K1/8/8/8/8/5Q2 w - - 0 1';
  assert.deepEqual(judgeMine(play(fen, 'Qf8#')[0], task, null, 1), { won: true, why: 'Checkmate!' });
  const stale = judgeMine(play(fen, 'Qf7')[0], task, null, 1);
  assert.equal(stale.won, false);
  assert.match(stale.why, /Stalemate/);
  const slow = judgeMine(play(fen, 'Qa1')[0], task, null, 1);
  assert.equal(slow.won, false);
  assert.match(slow.why, /within 1/);
  assert.equal(judgeMine(play(fen, 'Qa1')[0], { ...task, limit: 5 }, null, 1), null);
});

test('judging: a piece taken in reply fails; a promotion counts only if the queen survives', () => {
  const [c, reply] = play('8/8/8/8/8/2k5/1Q6/4K3 b - - 0 1', 'Kxb2');
  assert.match(judgeReply(c, { goal: 'mate', limit: 10, side: 'w' }, reply, 3).why, /took your queen/);
  const task = { goal: 'promote', limit: 8, side: 'w' };
  const [safe, m1] = play('8/P7/8/8/8/8/8/k6K w - - 0 1', 'a8=Q');
  assert.equal(judgeMine(safe, task, m1, 1).won, true);
  const [taken, m2] = play('1k6/P7/8/8/8/8/8/7K w - - 0 1', 'a8=Q+');
  assert.equal(judgeMine(taken, task, m2, 1), null); // the king takes it: not done yet
  // Stockfish says the win is gone (a drawn king-and-pawn ending)
  const [c3, r3] = play('8/8/3k4/8/8/3K4/3P4/8 b - - 0 1', 'Kd5');
  assert.match(judgeReply(c3, task, r3, 1, 0).why, /draw/);
  assert.equal(judgeReply(c3, task, r3, 1, 900), null);
});

test('judging a defence: catching the pawn or lasting the moves wins; a won score for them loses', () => {
  const task = { goal: 'draw', limit: 3, side: 'b' };
  const [caught, m] = play('8/8/8/8/8/8/Pk6/7K b - - 0 1', 'Kxa2');
  assert.equal(judgeMine(caught, task, m, 2).won, true);
  const [c, r] = play('8/8/4k3/8/4K3/4P3/8/8 w - - 0 1', 'Kf4');
  assert.equal(judgeReply(c, task, r, 1, 0), null);
  assert.equal(judgeReply(c, task, r, 3, 0).won, true);
  assert.equal(judgeReply(c, task, r, 1, -5000).won, false);
});

test('Learn tabs: deep link first, then the last tab used, then Today', () => {
  assert.equal(learnTab('endgames', 'openings'), 'endgames');
  assert.equal(learnTab(null, 'openings'), 'openings');
  assert.equal(learnTab('nonsense', 'bad'), 'today');
  assert.equal(learnTab(undefined, undefined), 'today');
});

test('the one next thing: due reviews, then beginners alternate endgames and new lines', () => {
  const now = 1_000_000;
  const course = (p) => courseProgress(p);
  const first = OPENINGS.find((o) => o.level === 'beginner');
  // nothing done: a beginner starts with the first endgame lesson
  assert.equal(nextStep({ progress: {}, level: 'beginner', openings: OPENINGS, course: course({}), now }).href, `#/learn/end/${ENDGAMES[0].id}`);
  // a club player starts on a new line
  assert.match(nextStep({ progress: {}, level: 'club', openings: OPENINGS, course: course({}), now }).href, /#\/learn\/line\//);
  // a review that is due comes first
  const progress = { [first.id]: { last_result: 'pass', due_at: now - 1 } };
  assert.equal(dueSummary(OPENINGS, progress, now).length, 1);
  const step = nextStep({ progress, level: 'beginner', openings: OPENINGS, course: course(progress), now });
  assert.equal(step.href, `#/learn/line/${first.id}`);
  // one lesson finished and one line learned (not due): the course goes on
  const lesson = ENDGAMES[0];
  const p2 = { [first.id]: { last_result: 'pass', due_at: now + 1e9 } };
  for (const [i] of lesson.practice.entries()) p2[practiceId(lesson, i)] = { completed_at: 1 };
  assert.equal(nextStep({ progress: p2, level: 'beginner', openings: OPENINGS, course: course(p2), now }).href, `#/learn/end/${ENDGAMES[1].id}`);
  // two lessons finished, one line: a new line next
  for (const [i] of ENDGAMES[1].practice.entries()) p2[practiceId(ENDGAMES[1], i)] = { completed_at: 1 };
  assert.match(nextStep({ progress: p2, level: 'beginner', openings: OPENINGS, course: course(p2), now }).href, /#\/learn\/line\//);
});

test('a promotion only wins as a queen, and never when it ends the game in a draw', () => {
  const task = { goal: 'promote', limit: 4 };
  const knight = play('7k/5P2/6K1/8/8/8/8/8 w - - 0 1', 'f8=N');
  assert.notEqual(judgeMine(knight[0], task, knight[1], 1)?.won, true); // a knight: not enough to mate
  const stale = play('8/5P1k/5K2/8/8/8/8/8 w - - 0 1', 'f8=Q');
  assert.deepEqual(judgeMine(stale[0], task, stale[1], 1)?.won, false); // stalemate
  const queen = play('8/5P2/8/8/8/8/k7/6K1 w - - 0 1', 'f8=Q');
  assert.equal(judgeMine(queen[0], task, queen[1], 1)?.won, true);
});

test('practice "promote" goal: only a queen that survives counts, and a stalemating queen is a draw', () => {
  const after = (fen, uci) => { const c = new Chess(fen); const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); return [c, m]; };
  const free = '8/P7/8/8/8/4k3/8/4K3 w - - 0 1';
  assert.equal(safeQueen(...after(free, 'a7a8q')), true);
  assert.equal(safeQueen(...after(free, 'a7a8n')), false); // a knight is not the goal
  assert.equal(safeQueen(...after(free, 'a7a8r')), false);
  assert.equal(safeQueen(...after('8/Pk6/8/8/8/8/8/4K3 w - - 0 1', 'a7a8q')), false); // the king takes it
  const [c, m] = after('8/6P1/8/8/8/8/8/k1K5 w - - 0 1', 'g7g8q');
  assert.ok(c.isStalemate());
  assert.equal(safeQueen(c, m), false); // stalemate, not a win
  assert.equal(safeQueen(c, null), false);
});

test('a promotion that gives checkmate wins, even as a rook', () => {
  const task = { goal: 'promote', limit: 4 };
  const [chess, move] = play('k7/2P5/1K6/8/8/8/8/8 w - - 0 1', 'c8=R#');
  assert.deepEqual(judgeMine(chess, task, move, 1), { won: true, why: 'Checkmate!' });
});

test('being mated by the reply ends any task as a loss', () => {
  // White's king is boxed in by its own pawns: Ra1 is mate on the back rank
  const mate = new Chess('r5k1/8/8/8/8/8/5PPP/6K1 b - - 0 1');
  const reply = mate.move('Ra1#');
  assert.ok(mate.isCheckmate());
  assert.equal(judgeReply(mate, { goal: 'promote', limit: 8 }, reply, 1).won, false);
  assert.match(judgeReply(mate, { goal: 'mate', limit: 8 }, reply, 1).why, /checkmate/);
});
