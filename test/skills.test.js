import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { openDb } from '../src/db.js';
import { ratingFor, monotone, BANDS } from '../src/baselines.js';
import { skillReport, bandSummary, clockRecord } from '../src/skills.js';
import { buildFacts } from '../src/ask.js';
import { plural, meaningfulChange } from '../public/js/text.js';

const bands = (metric, values) => ({ bands: BANDS.map((b, i) => ({ ...b, [metric]: values[i] })) });

test('band averages are bent into a curve that only improves with rating', () => {
  assert.deepEqual(monotone([3, 2, 2.5, 1], 'lower'), [3, 2.25, 2.25, 1]);
  assert.deepEqual(monotone([0.5, 0.6, 0.55, 0.7], 'higher'), [0.5, 0.575, 0.575, 0.7]);
});

test('a noisy metric never jumps from the bottom of the scale to the top', () => {
  // losses on time from the real baselines: not monotonic at all
  const B = bands('timeoutShare', [0.153, 0.091, 0.091, 0.084, 0.123, 0.066, 0.158, 0.14, 0.129]);
  const at = (v) => ratingFor('timeoutShare', v, 'lower', B);
  // before: 0.13 sat under 800 and 0.12 at 2200+; now a little better is a little higher
  assert.ok(at(0.13).rating <= at(0.12).rating);
  assert.ok(at(0.12).rating < 1000);
  assert.deepEqual(at(0.05), { rating: 900, clamped: 'above' }); // "like players 800–1000, or better": where the curve stops improving
  for (let v = 0.2; v > 0; v -= 0.005) assert.ok(at(v - 0.005).rating >= at(v).rating, `monotonic at ${v}`);
});

test('behind the lowest band, how far behind is kept', () => {
  const B = bands('hungPerGame', [1, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.1]);
  assert.deepEqual(ratingFor('hungPerGame', 3, 'lower', B), { rating: 700, clamped: 'below', gap: 2 });
  assert.equal(ratingFor('hungPerGame', 1.5, 'lower', B).gap, 0.5);
});

// six games, each with one blunder that hangs the knight in the first ten moves
const LINE = ['e4', 'e5', 'Nf3', 'd6', 'Ng5', 'Qxg5', 'd4', 'Qg6', 'Nc3', 'Nf6', 'Bd3', 'Be7', 'O-O', 'O-O'];
function store6() {
  const store = openDb(':memory:');
  store.addProfile('a');
  for (let i = 0; i < 6; i++) {
    store.insertGames([{ id: `g${i}`, username: 'a', url: null, pgn: '', white: 'a', black: 'opp', whiteElo: null, blackElo: null,
      userColor: 'w', userElo: null, result: 'loss', resultDetail: 'resigned', timeClass: 'blitz', timeControl: '180', baseSeconds: 180,
      increment: 0, rated: 1, endTime: 1000 + i, eco: null, opening: null, openingFamily: null }]);
    const chess = new Chess();
    const moves = LINE.map((san, ply) => {
      const fenBefore = chess.fen();
      const m = chess.move(san);
      return { ply, color: m.color, isUser: m.color === 'w', san: m.san, uci: m.from + m.to, fenBefore, evalBefore: 0, evalAfter: 0,
        bestUci: null, bestSan: null, pv: [], winBefore: 50, winAfter: 50, winDrop: 0, accuracy: 80,
        classification: ply === 4 ? 'blunder' : 'good', phase: 'opening', clock: null, clockBucket: null };
    });
    store.saveAnalysis(`g${i}`, { userAccuracy: 60, oppAccuracy: 60, moves, puzzles: [] });
  }
  return store;
}

test('a beginner behind every band trains the biggest gap first, and rare events wait for enough games', () => {
  const store = store6();
  const B = { source: { speed: 'rapid (8-20 minutes)' }, bands: BANDS.map((b, i) => ({ ...b,
    hungPerGame: 0.5 - i * 0.05, blundersPerGame: 0.8 - i * 0.05, openingErrorsPerGame: 0.2 - i * 0.02,
    missedCapturesPerGame: 0.5 - i * 0.05, missedMatesPerGame: 0.1 - i * 0.01, timeoutShare: 0.2 - i * 0.01, convertRate: 0.5 + i * 0.03 })) };
  const r = skillReport(store, 'a', { baselines: B });
  // one hung piece, one blunder, one opening error a game: all "below 800", ordered by how far below
  assert.deepEqual(r.focus, ['opening', 'safety']);
  const byId = Object.fromEntries(r.skills.map((s) => [s.id, s]));
  assert.deepEqual([byId.opening.clamped, byId.opening.band], ['below', 'below 800']);
  assert.ok(byId.opening.gap > byId.safety.gap && byId.safety.gap > byId.blunders.gap);
  // no missed mates in six games proves nothing yet
  assert.deepEqual([byId.mates.enough, byId.mates.level, byId.mates.need], [false, null, { have: 6, of: 20, what: 'analysed games' }]);
  // no missed captures: "this good or better", never a weakness, and not 2200+ from six games
  assert.equal(byId.captures.clamped, 'above');
  assert.ok(byId.captures.level < 2300);
  assert.equal(r.skills.at(-1).level, null);
  // blitz games against rapid baselines: the clock says what it's compared with
  assert.equal(r.timeClass, 'blitz');
  assert.equal(byId.clock.comparedWith, 'rapid players');
});

test('trend arrows need enough games and a real change', () => {
  assert.equal(meaningfulChange(1.0, 0.9, { floor: 0.2 }), false); // 0.1 is noise
  assert.equal(meaningfulChange(1.4, 1.0, { floor: 0.2 }), true);
  assert.equal(meaningfulChange(0.3, 0.25, { floor: 0.01 }), false); // 20% at least
  assert.equal(meaningfulChange(1.4, 1.0, { floor: 0.2, nNow: 2, nBefore: 10 }), false); // two games aren't a trend
  assert.equal(meaningfulChange(null, 1), false);
});

test('plural', () => {
  assert.equal(plural(1, 'game'), '1 game');
  assert.equal(plural(0, 'game'), '0 games');
  assert.equal(plural(2, 'loss', 'losses'), '2 losses');
});

test('Ask GM says nothing about threats when the threat check failed', () => {
  const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  assert.ok(buildFacts(fen, {}).facts.includes('The opponent has no serious threat right now.'));
  assert.ok(!buildFacts(fen, { threatChecked: false }).facts.some((f) => /threat/.test(f)));
});

test('coach mode counts "last trained" in calendar days', async () => {
  const { ago } = await import('../public/js/views/coach.js');
  const now = new Date(2026, 11, 13, 8, 0).getTime();
  assert.equal(ago(new Date(2026, 11, 12, 21, 0).getTime(), now), 'yesterday'); // 11 hours ago, but yesterday
  assert.equal(ago(new Date(2026, 11, 13, 1, 0).getTime(), now), 'today');
  assert.equal(ago(new Date(2026, 11, 10, 23, 0).getTime(), now), '3 days ago');
});

test('the band most skills share is said once; rows only name a different one', () => {
  const k = (level, clamped, band) => ({ level, clamped, band });
  const all = bandSummary([k(700, 'below', 'below 800'), k(700, 'below', 'below 800'), k(null, null, null)]);
  assert.equal(all.key, 'below:below 800');
  assert.equal(all.text, 'All 2 measured skills are still behind players under 800. Each line shows your number and the first target.');
  const most = bandSummary([k(1100, null, '1000–1200'), k(1100, null, '1000–1200'), k(1900, null, '1800–2000')]);
  assert.equal(most.text, '2 of your 3 measured skills are like players at 1000–1200.');
  assert.equal(bandSummary([k(1100, null, '1000–1200'), k(1900, null, '1800–2000')]), null); // nothing in common
  assert.equal(bandSummary([]), null);
});

test('losses on time: one count over your last 20 games, analysed or not', () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  const g = (i, result, detail) => ({ id: `g${i}`, username: 'a', url: null, pgn: '', white: 'a', black: 'o', whiteElo: null, blackElo: null,
    userColor: 'w', userElo: null, result, resultDetail: detail, timeClass: 'blitz', timeControl: '180', baseSeconds: 180,
    increment: 0, rated: 1, endTime: 1000 + i, eco: null, opening: null, openingFamily: null });
  // 25 games: the 5 oldest are losses on time and fall outside the window
  store.insertGames(Array.from({ length: 25 }, (_, i) => (i < 5 ? g(i, 'loss', 'timeout')
    : i % 3 === 0 ? g(i, 'loss', 'timeout') : i % 3 === 1 ? g(i, 'loss', 'resigned') : g(i, 'win', 'resigned'))));
  const c = clockRecord(store, 'a');
  assert.deepEqual([c.games, c.losses, c.timeouts, c.window], [20, 13, 7, 'your last 20 games']);
  assert.equal(c.share, 7 / 13);
  assert.deepEqual([clockRecord(store, 'a', 10, 20).games, clockRecord(store, 'a', 10, 20).timeouts], [5, 5]);
});
