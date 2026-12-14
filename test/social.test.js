import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { normalizeGame } from '../src/games.js';
import { friends, sendShare, shareFor, answerShare, createRace, openRace, raceFor, startRace, answerRace, racesFor, inbox, standings, judge, pickRacePuzzles } from '../src/social.js';
import { foolsMate } from './fixtures.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

/** Three players (c hides their numbers); `a` owns one puzzle from Fool's mate; 12 Lichess puzzles installed. */
function world({ lichess = 12 } = {}) {
  const store = openDb(':memory:');
  for (const u of ['a', 'b', 'c']) store.addProfile(u);
  store.setShareStats('c', false);
  const game = { ...normalizeGame(foolsMate, 'tester'), username: 'a' }; // the fixture's player, here 'a'
  store.insertGames([game]);
  store.saveAnalysis(game.id, {
    userAccuracy: 40, oppAccuracy: 95, moves: [],
    puzzles: [{
      gameId: game.id, ply: 2, fen: 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2', color: 'w',
      playedSan: 'g4', playedUci: 'g2g4', solutions: ['e2e4'], bestLine: { uci: ['e2e4'], san: ['e4'] },
      refutation: { uci: ['d8h4'], san: ['Qh4#'] }, winBefore: 45, winAfterPlayed: 0, winAfterBest: 45,
      classification: 'blunder', phase: 'opening', clockBucket: null, tags: ['allowed-mate'],
    }],
  });
  // after 1.e4 (their move), the answer is 1…e5
  store.replacePublicPuzzles(Array.from({ length: lichess }, (_, i) => ({
    id: `P${String(i).padStart(2, '0')}`, fen: START, moves: 'e2e4 e7e5', rating: 900 + i * 10, themes: 'opening', popularity: 90, url: null,
  })));
  const puzzleId = store.all('SELECT id FROM puzzles')[0].id;
  return { store, puzzleId };
}

test('only players who share their numbers can be sent puzzles or challenged', () => {
  const { store, puzzleId } = world();
  assert.deepEqual(friends(store, 'a'), [{ username: 'b' }]);
  assert.throws(() => sendShare(store, 'a', 'c', { kind: 'own', id: puzzleId }), /doesn't share/);
  assert.throws(() => sendShare(store, 'a', 'a', { kind: 'own', id: puzzleId }), /doesn't share/);
  assert.throws(() => createRace(store, 'a', 'c'), /doesn't share/);
  // nobody shares someone else's puzzle
  assert.throws(() => sendShare(store, 'b', 'a', { kind: 'own', id: puzzleId }), /not found/);
});

test('a shared puzzle hides its answer until tried, counts the first try only, and shows up in both inboxes', () => {
  const { store, puzzleId } = world();
  const s = sendShare(store, 'a', 'b', { kind: 'own', id: puzzleId }, { note: 'Find it!', now: 1000 });
  assert.equal(sendShare(store, 'a', 'b', { kind: 'own', id: puzzleId }).id, s.id); // not sent twice
  const seen = shareFor(store, s.id, 'b');
  assert.equal(seen.puzzle.solutions, undefined);
  assert.equal(seen.note, 'Find it!');
  assert.throws(() => shareFor(store, s.id, 'c'), /not found/);
  assert.deepEqual(inbox(store, 'b', 2000).puzzles.map((p) => [p.sender, p.note]), [['a', 'Find it!']]);

  const wrong = answerShare(store, s.id, 'b', 'a2a3', 4200, 3000);
  assert.deepEqual([wrong.correct, wrong.first, wrong.solutions], [false, true, ['e2e4']]);
  assert.equal(answerShare(store, s.id, 'b', 'e2e4', 100, 3100).first, false); // a retry is judged, not saved
  const after = shareFor(store, s.id, 'b');
  assert.deepEqual([after.answered, after.correct, after.ms, after.puzzle.solutions], [true, false, 4200, ['e2e4']]);
  assert.equal(inbox(store, 'b', 4000).puzzles.length, 0);
  assert.deepEqual(inbox(store, 'a', 4000).solved.map((x) => [x.recipient, x.correct]), [['b', 0]]);
  assert.throws(() => answerShare(store, s.id, 'a', 'e2e4'), /not found/); // the sender can't answer
});

test('a Lichess puzzle and a move from a game can be shared too', () => {
  const { store } = world();
  const pub = sendShare(store, 'a', 'b', { kind: 'public', id: 'L-P03' });
  assert.match(pub.puzzle.about, /Lichess puzzle · rating 930/);
  assert.equal(answerShare(store, pub.id, 'b', 'e7e5').correct, true);
  assert.throws(() => sendShare(store, 'a', 'b', { kind: 'game', gameId: 'nope', ply: 1 }), /Game not found/);
  assert.throws(() => sendShare(store, 'a', 'b', { kind: 'magic' }), /Unknown/);
});

test('judging: the solution or any mate in one', () => {
  const p = { fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', solutions: ['d8e7'] };
  assert.equal(judge(p, 'd8e7'), true);
  assert.equal(judge(p, 'd8h4'), true); // mate
  assert.equal(judge(p, 'a7a6'), false);
  assert.throws(() => judge(p, 'a7a4'), /Illegal/);
  assert.throws(() => judge(p, 'zz'), /Bad move/);
});

test('standings: most solved, then fastest; unfinished players have no place yet', () => {
  const ans = (solved, ms, n = 3) => Array.from({ length: n }, (_, i) => ({ correct: i < solved, ms }));
  const t = standings([{ username: 'a', answers: ans(2, 1000) }, { username: 'b', answers: ans(2, 900) }, { username: 'c', answers: ans(3, 5000, 2) }], 3);
  assert.deepEqual(t.map((r) => [r.username, r.solved, r.ms, r.place]), [['b', 2, 2700, 1], ['a', 2, 3000, 2], ['c', 2, 10000, null]]);
  const tie = standings([{ username: 'a', answers: ans(1, 10) }, { username: 'b', answers: ans(1, 10) }], 3);
  assert.deepEqual(tie.map((r) => r.place), [1, 1]);
});

test('a puzzle race: ten puzzles near your level, answered in order, results hidden until you finish', () => {
  const { store } = world();
  const ids = pickRacePuzzles(store, 950);
  assert.equal(ids.length, 10);
  assert.deepEqual([...ids].sort(), ids); // easiest first (ratings rise with the id here)
  const id = createRace(store, 'a', 'b', { rating: 950, now: 1000 });
  assert.equal(inbox(store, 'b', 2000).races[0].opponent, 'a');
  const r = raceFor(store, id, 'b');
  assert.equal(r.puzzles.length, 10);
  assert.equal(r.puzzles[0].best_line, undefined); // no answers before you answer
  assert.equal(r.puzzles[0].fen, undefined); // nor the position before it is shown
  assert.throws(() => answerRace(store, id, 'b', 0, 'e7e5'), /Open the puzzle first/);
  assert.throws(() => answerRace(store, id, 'b', 1, 'e7e5'), /in order/);
  for (let i = 0; i < 10; i++) {
    startRace(store, id, 'b', 3000 + i * 10_000);
    answerRace(store, id, 'b', i, i < 7 ? 'e7e5' : 'a7a6', 3000 + i * 10_000 + 2000);
  }
  // answering the same puzzle again (its reply was lost) gives back the answer that counted, not a second try
  assert.deepEqual(answerRace(store, id, 'b', 9, 'e7e5', 999_999), { correct: false, ms: 2000, best_line: raceFor(store, id, 'b').puzzles[9].best_line, finished: true, already: true });
  assert.equal(raceFor(store, id, 'b').answers.length, 10);
  // b has finished, a hasn't started: a can't see b's score yet
  assert.equal(raceFor(store, id, 'a').them.solved, undefined);
  assert.equal(raceFor(store, id, 'b').done, true);
  for (let i = 0; i < 10; i++) {
    startRace(store, id, 'a', 200_000 + i * 10_000);
    answerRace(store, id, 'a', i, i < 7 ? 'e7e5' : 'a7a6', 200_000 + i * 10_000 + 1000);
  }
  const [mine] = racesFor(store, 'a');
  assert.deepEqual([mine.finished, mine.won, mine.you.solved, mine.them.solved], [true, true, 7, 7]); // same score, a was faster
  assert.equal(inbox(store, 'b', 6000).results[0].won, false);
  // race puzzles count as training: today's puzzles and the streak
  assert.equal(store.get("SELECT COUNT(*) AS n FROM public_attempts WHERE username = 'a' AND mode = 'race'").n, 10);
  assert.equal(store.get("SELECT COUNT(*) AS n FROM activity WHERE username = 'a' AND kind = 'race'").n, 1);
});

test('a lost answer reply: re-answering the same puzzle returns the recorded result and leaves the race going', () => {
  const { store } = world();
  const id = createRace(store, 'a', 'b', { rating: 950, now: 0 });
  startRace(store, id, 'b', 1000);
  const first = answerRace(store, id, 'b', 0, 'e7e5', 4000); // the server records it; say the reply never arrives
  const again = answerRace(store, id, 'b', 0, 'a7a6', 9000); // the player moves again on the restored board
  assert.deepEqual([again.correct, again.ms, again.already, again.finished], [true, 3000, true, false]);
  assert.deepEqual(again.best_line, first.best_line);
  const r = raceFor(store, id, 'b');
  assert.deepEqual([r.answers.length, r.current, r.answers[0].correct], [1, 1, true]);
  assert.equal(store.get("SELECT COUNT(*) AS n FROM public_attempts WHERE username = 'b' AND mode = 'race'").n, 1); // counted once
  // and the race carries on from the next puzzle
  startRace(store, id, 'b', 10_000);
  assert.equal(answerRace(store, id, 'b', 1, 'e7e5', 11_000).already, undefined);
  assert.throws(() => answerRace(store, id, 'b', 5, 'e7e5'), /in order/);
});

test('one open race per pair: challenging again returns the race they already have', () => {
  const { store } = world();
  const id = createRace(store, 'a', 'b', { rating: 950, now: 0 });
  assert.equal(openRace(store, 'a', 'b', 1000), id);
  assert.equal(openRace(store, 'b', 'A ', 1000), id); // either way round
  assert.equal(createRace(store, 'a', 'b', { rating: 950, now: 1000 }), id);
  assert.equal(createRace(store, 'b', 'a', { rating: 950, now: 1000 }), id);
  assert.equal(store.get('SELECT COUNT(*) AS n FROM races').n, 1);
  // once both have finished, a new race can start
  for (const u of ['a', 'b']) for (let i = 0; i < 10; i++) { startRace(store, id, u, 2000 + i); answerRace(store, id, u, i, 'e7e5', 2000 + i); }
  assert.equal(openRace(store, 'a', 'b', 5000), null);
  const next = createRace(store, 'a', 'b', { rating: 950, now: 5000 });
  assert.notEqual(next, id);
  // an unplayed race stops blocking after two weeks
  assert.equal(openRace(store, 'a', 'b', 5000 + 15 * 86_400_000), null);
});

test('races need the Lichess puzzle set installed', () => {
  const { store } = world({ lichess: 3 });
  assert.throws(() => createRace(store, 'a', 'b'), /Install it in Setup/);
});

test('a third player can neither see nor answer someone else\'s race', () => {
  const { store } = world();
  const id = createRace(store, 'a', 'b', { rating: 950 });
  assert.throws(() => raceFor(store, id, 'c'), /Race not found/);
  assert.throws(() => startRace(store, id, 'c'), /Race not found/);
  assert.throws(() => answerRace(store, id, 'c', 0, 'e7e5'), /Race not found/);
});

test('race time is measured on the server: from when the puzzle is shown, and a reload does not restart it', () => {
  const { store } = world();
  const id = createRace(store, 'a', 'b', { rating: 950, now: 0 });
  assert.equal(answerRace.length, 5); // (store, id, me, index, uci, now): no client time to trust
  startRace(store, id, 'b', 10_000);
  const again = startRace(store, id, 'b', 50_000); // a reload: same clock
  assert.equal(again.puzzles[0].fen, START.replace('8/8/8/8/PPPPPPPP', '8/8/4P3/8/PPPP1PPP').replace(' w KQkq - 0 1', ' b KQkq - 0 1'));
  const res = answerRace(store, id, 'b', 0, 'e7e5', 60_000);
  assert.equal(res.ms, 50_000);
  assert.equal(raceFor(store, id, 'b').answers[0].ms, 50_000);
  // capped at ten minutes
  startRace(store, id, 'b', 100_000);
  assert.equal(answerRace(store, id, 'b', 1, 'e7e5', 100_000 + 3_600_000).ms, 600_000);
});

test('a race survives the Lichess set being replaced: its puzzles were frozen when it was made', () => {
  const { store } = world();
  const id = createRace(store, 'a', 'b', { rating: 950, now: 0 });
  // Setup → Update puzzle set: every race puzzle id is gone
  store.replacePublicPuzzles(Array.from({ length: 12 }, (_, i) => ({
    id: `Q${i}`, fen: START, moves: 'd2d4 d7d5', rating: 1000, themes: 'opening', popularity: 90, url: null,
  })));
  const shown = startRace(store, id, 'b', 1000);
  assert.equal(shown.puzzles[0].missing, undefined);
  assert.equal(shown.puzzles[0].color, 'b');
  for (let i = 0; i < 10; i++) {
    startRace(store, id, 'b', 1000 + i * 100);
    assert.equal(answerRace(store, id, 'b', i, 'e7e5', 1050 + i * 100).correct, true);
  }
  const r = raceFor(store, id, 'b');
  assert.deepEqual([r.done, r.you.solved], [true, 10]);
  assert.ok(r.puzzles.every((p) => p.correct === true));
  // the replaced puzzles are not recorded as attempts (they no longer exist)
  assert.equal(store.get("SELECT COUNT(*) AS n FROM public_attempts WHERE username = 'b'").n, 0);
});

test('an old race without snapshots freezes what is still installed and skips the rest', () => {
  const { store } = world();
  const id = createRace(store, 'a', 'b', { rating: 950, now: 0 });
  const ids = JSON.parse(store.get('SELECT puzzles FROM races WHERE id = ?', id).puzzles);
  store.db.prepare('UPDATE races SET snapshots = NULL WHERE id = ?').run(id); // as before snapshots existed
  // the last three puzzles of the race are gone
  store.db.prepare(`DELETE FROM public_puzzles WHERE id IN (?, ?, ?)`).run(...ids.slice(7));
  for (let i = 0; i < 7; i++) {
    startRace(store, id, 'b', 1000 * i);
    answerRace(store, id, 'b', i, 'e7e5', 1000 * i + 500);
  }
  const r = raceFor(store, id, 'b');
  assert.equal(r.done, true); // the missing three were skipped: the race finished
  assert.deepEqual([r.you.solved, r.answers.filter((a) => a.skipped).length], [7, 3]);
  assert.ok(r.puzzles.slice(7).every((p) => p.missing && p.skipped && p.correct === false));
  // the opponent, who opens it only now, skips straight past them too
  for (let i = 0; i < 7; i++) {
    startRace(store, id, 'a', 1000 * i);
    answerRace(store, id, 'a', i, i < 6 ? 'e7e5' : 'a7a6', 1000 * i + 400);
  }
  const [mine] = racesFor(store, 'b');
  assert.deepEqual([mine.finished, mine.won], [true, true]);
});

test('a move from a game can be sent to a friend and solved', () => {
  const { store } = world();
  const gameId = store.all("SELECT id FROM games WHERE username = 'a'")[0].id;
  // 2.g4?? (ply 2, the move a played) where 2.e4 was better
  const fen = 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2';
  store.db.prepare(`INSERT OR REPLACE INTO moves (game_id, ply, color, is_user, san, uci, fen_before, best_uci, best_san, pv, classification)
    VALUES (?, 2, 'w', 1, 'g4', 'g2g4', ?, 'e2e4', 'e4', 'e2e4 d8h4', 'blunder'), (?, 1, 'b', 0, 'e5', 'e7e5', NULL, NULL, NULL, '', 'good')`)
    .run(gameId, fen, gameId);
  const s = sendShare(store, 'a', 'b', { kind: 'game', gameId, ply: 2 }, { note: 'What would you play?' });
  assert.equal(s.created, true);
  assert.equal(sendShare(store, 'a', 'b', { kind: 'game', gameId, ply: 2 }).created, false); // already open: no second nudge
  const seen = shareFor(store, s.id, 'b');
  assert.deepEqual([seen.puzzle.fen, seen.puzzle.color, seen.puzzle.last_move, seen.puzzle.solutions], [fen, 'w', 'e7e5', undefined]);
  assert.match(seen.puzzle.about, /A position from a blitz game/);
  const res = answerShare(store, s.id, 'b', 'e2e4', 3000);
  assert.deepEqual([res.correct, res.best_line.san], [true, ['e4', 'Qh4+']]);
  assert.throws(() => sendShare(store, 'b', 'a', { kind: 'game', gameId, ply: 2 }), /Game not found/); // only your own games
  assert.throws(() => sendShare(store, 'a', 'b', { kind: 'game', gameId, ply: 1 }), /no analysis/);
});
