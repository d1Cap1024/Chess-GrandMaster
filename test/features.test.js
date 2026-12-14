import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeLichessGame, lichessKey } from '../src/lichess.js';
import { parseRow, toTrainPuzzle } from '../src/publicPuzzles.js';
import { repertoireReport } from '../src/repertoire.js';
import { weekly } from '../src/insights.js';
import { openDb } from '../src/db.js';
import { parseMoves } from '../src/games.js';

const LICHESS = {
  id: 'abcd1234', rated: true, variant: 'standard', speed: 'blitz', createdAt: 1_700_000_000_000, lastMoveAt: 1_700_000_300_000,
  status: 'outoftime', winner: 'black', clock: { initial: 180, increment: 2 },
  players: { white: { user: { name: 'Me', id: 'me' }, rating: 1500 }, black: { user: { name: 'Them', id: 'them' }, rating: 1520 } },
  opening: { eco: 'C50', name: 'Italian Game: Giuoco Piano' },
  pgn: '[Event "x"]\n\n1. e4 { [%clk 0:03:00] } e5 { [%clk 0:03:00] } 2. Nf3 { [%clk 0:02:58] } Nc6 { [%clk 0:02:59] } 0-1',
};

test('Lichess games become the same shape as Chess.com games', () => {
  const g = normalizeLichessGame(LICHESS, 'Me');
  assert.equal(g.username, lichessKey('Me'));
  assert.equal(g.username, 'me@lichess');
  assert.deepEqual([g.userColor, g.result, g.resultDetail, g.timeClass, g.baseSeconds, g.increment, g.openingFamily],
    ['w', 'loss', 'timeout', 'blitz', 180, 2, 'Italian Game']);
  assert.equal(parseMoves(g.pgn)[2].clock, 178);
  assert.equal(normalizeLichessGame({ ...LICHESS, variant: 'chess960' }, 'me'), null);
  assert.equal(normalizeLichessGame(LICHESS, 'someone-else'), null);
});

test('Lichess puzzle rows are filtered and turned into Train puzzles', () => {
  const row = parseRow('00008,r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24,f2g3 e6e7 b2b1 b3c1 b1c1 h6c1,1913,75,95,8000,crushing hangingPiece long middlegame,https://lichess.org/787zsVup/black#47,');
  assert.equal(row.rating, 1913);
  assert.equal(parseRow('PuzzleId,FEN,Moves,Rating,RatingDeviation,Popularity,NbPlays,Themes,GameUrl,OpeningTags'), null);
  assert.equal(parseRow('x,fen,a1a2 a2a3,1500,75,40,8000,t,u,'), null); // unpopular
  const p = toTrainPuzzle({ ...row, reps: 0 });
  assert.equal(p.color, 'w'); // Black's f2g3 is played first; the solver is White
  assert.equal(p.last_move, 'f2g3');
  assert.deepEqual(p.solutions, ['e6e7']);
  assert.equal(p.best_line.san[0], 'Rxe7');
});

const FIELDS = ['whiteElo', 'blackElo', 'userElo', 'resultDetail', 'timeControl', 'baseSeconds', 'increment', 'eco', 'opening', 'openingFamily'];
const game = (id, pgn, extra = {}) => ({
  ...Object.fromEntries(FIELDS.map((f) => [f, null])),
  id, username: 'me', url: id, pgn, white: 'me', black: 'x', userColor: 'w', result: 'loss', timeClass: 'blitz', rated: 1, endTime: 1, ...extra,
});

test('repertoire report finds where you leave a learned line, not where the opponent does', () => {
  const store = openDb(':memory:');
  store.addProfile('me');
  store.saveLesson('me', 'w-italian', { result: 'learned', schedule: { dueAt: 0, intervalDays: 0, ease: 2.5, reps: 0, lapses: 0 } });
  store.insertGames([
    game('g1', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. Nc3 Nf6'), // you: 4.Nc3 instead of 4.c3
    game('g2', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. Nc3 d6'),
    game('g3', '1. e4 e5 2. Nf3 d6 3. d4'), // opponent left the line
    game('g4', '1. d4 d5'), // never entered an e4 line
  ]);
  const italian = repertoireReport(store, 'me').find((l) => l.id === 'w-italian');
  assert.equal(italian.learned, true);
  assert.equal(italian.reached, 3);
  assert.equal(italian.deviated, 2);
  assert.equal(italian.opponentLeft, 1);
  assert.deepEqual([italian.top.ply, italian.top.played, italian.top.expected, italian.top.count], [6, 'Nc3', 'c3', 2]);
});

test('leaving a line only counts in games played after you first studied it', () => {
  const store = openDb(':memory:');
  store.addProfile('me');
  store.saveLesson('me', 'w-italian', { result: 'learned', schedule: { dueAt: 0, intervalDays: 0, ease: 2.5, reps: 0, lapses: 0 } });
  store.logActivity('me', 'lesson', 5_000_000 * 1000, 'w-italian'); // studied at t = 5,000,000 s
  store.insertGames([
    game('old1', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. Nc3 Nf6', { endTime: 4_000_000 }), // before: didn't know the line yet
    game('old2', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. Nc3 d6', { endTime: 4_500_000 }),
    game('new1', '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. Nc3 Nf6', { endTime: 6_000_000 }),
  ]);
  const italian = repertoireReport(store, 'me').find((l) => l.id === 'w-italian');
  assert.equal(italian.reached, 3);
  assert.equal(italian.deviated, 1);
  assert.equal(italian.top.count, 1); // too few for "you leave the Italian line early" (needs two)
});

test('weekly summary compares this week with last week', () => {
  const store = openDb(':memory:');
  store.addProfile('me');
  const now = 2_000_000_000;
  store.insertGames([
    game('a', '1. e4', { endTime: now - 3600, result: 'loss', resultDetail: 'timeout', userElo: 410 }),
    game('b', '1. e4', { endTime: now - 7200, result: 'win', userElo: 420 }),
    game('c', '1. e4', { endTime: now - 8 * 86400, result: 'loss', resultDetail: 'checkmated', userElo: 400 }),
  ]);
  const w = weekly(store, 'me', now);
  assert.deepEqual([w.thisWeek.games, w.thisWeek.wins, w.thisWeek.timeouts, w.thisWeek.rating], [2, 1, 1, 410]);
  assert.deepEqual([w.lastWeek.games, w.lastWeek.timeouts, w.lastWeek.rating], [1, 0, 400]);
});

test('Lichess puzzles are served near your rating, preferring the themes you need, and never repeat a fresh one', () => {
  const store = openDb(':memory:');
  store.replacePublicPuzzles([
    { id: 'p1', fen: 'f', moves: 'a', rating: 800, themes: 'mateIn1 short', popularity: 90, url: '' },
    { id: 'p2', fen: 'f', moves: 'a', rating: 820, themes: 'hangingPiece short', popularity: 90, url: '' },
    { id: 'p3', fen: 'f', moves: 'a', rating: 2400, themes: 'hangingPiece', popularity: 90, url: '' },
  ]);
  assert.equal(store.nextPublic('me', { rating: 800, themes: ['hangingPiece'] }).id, 'p2');
  store.recordPublicAttempt('me', 'p2', { correct: true, schedule: { dueAt: Date.now() + 1e9, intervalDays: 2, ease: 2.5, reps: 1, lapses: 0 } });
  assert.equal(store.nextPublic('me', { rating: 800, themes: ['hangingPiece'] }).id, 'p1'); // falls back to any theme nearby
});

test('the games list: day headings, filters and time controls', async () => {
  const { dayLabel, groupByDay, filterGames, timeClasses } = await import('../public/js/gamelist.js');
  const now = new Date(2026, 11, 13, 9, 0).getTime();
  const at = (d, hour = 20) => Math.floor(new Date(2026, 11, d, hour).getTime() / 1000);
  assert.equal(dayLabel(at(13, 1), now), 'Today');
  assert.equal(dayLabel(at(12, 23), now), 'Yesterday'); // ten hours ago, but yesterday
  assert.equal(dayLabel(at(9), now), new Date(2026, 11, 9).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
  assert.match(dayLabel(Math.floor(new Date(2025, 5, 1).getTime() / 1000), now), /2025/);
  const games = [
    { id: 1, end_time: at(13, 2), result: 'win', time_class: 'rapid' },
    { id: 2, end_time: at(13, 1), result: 'loss', time_class: 'blitz' },
    { id: 3, end_time: at(9), result: 'loss', time_class: 'rapid' },
  ];
  assert.deepEqual(groupByDay(games, now).map((d) => [d.label, d.games.map((g) => g.id)]), [['Today', [1, 2]], [dayLabel(at(9), now), [3]]]);
  assert.deepEqual(filterGames(games, { result: 'loss' }).map((g) => g.id), [2, 3]);
  assert.deepEqual(filterGames(games, { result: 'loss', tc: 'rapid' }).map((g) => g.id), [3]);
  assert.deepEqual(timeClasses(games), ['rapid', 'blitz']);
});
