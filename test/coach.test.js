import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { Chess } from 'chess.js';
import { openDb } from '../src/db.js';
import { ratingFor, targetFor, setBaselines, setRatingOpenings, BANDS } from '../src/baselines.js';
import { skillReport, habitBand } from '../src/skills.js';
import { safetySet, takerOf } from '../src/safety.js';
import { ownBook, bookMoves } from '../src/sparring.js';
import { prepReport } from '../src/prep.js';
import { withProgress, students, coachOverview, studentHomework } from '../src/coach.js';
import { movesIn, buildFacts, unverifiedMoves, llmStatus, askModel, prompt, numbered } from '../src/ask.js';
import { pickHuman, pickBook, temperature } from '../public/js/human.js';
import { sideMetrics, aggregate } from '../src/metrics.js';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const fen4 = (fen) => fen.split(' ').slice(0, 4).join(' ');
const after = (...sans) => { const c = new Chess(); for (const s of sans) c.move(s); return c.fen(); };

// hung pieces fall and converting rises with rating, like real players
const BASE = {
  source: { month: '2026-11' }, generatedAt: '2026-12-06',
  bands: BANDS.map((b, i) => ({ ...b, hungPerGame: [2.4, 1.8, 1.4, 1.0, 0.8, 0.6, 0.5, 0.4, 0.3][i], convertRate: 0.5 + i * 0.05,
    missedCapturesPerGame: 2 - i * 0.2, missedMatesPerGame: 0.3 - i * 0.03, blundersPerGame: 3 - i * 0.3, openingErrorsPerGame: 1 - i * 0.1,
    timeoutShare: 0.3 - i * 0.02 })),
};

function movesOf(sans, cls = {}) {
  const chess = new Chess();
  return sans.map((san, ply) => {
    const fenBefore = chess.fen();
    const m = chess.move(san);
    return { ply, color: m.color, isUser: m.color === 'w', san: m.san, uci: m.from + m.to, fenBefore, evalBefore: 0, evalAfter: 0,
      bestUci: null, bestSan: null, pv: [], winBefore: 50, winAfter: 50, winDrop: 0, accuracy: 80, classification: cls[ply] ?? 'good',
      phase: 'opening', clock: null, clockBucket: null };
  });
}
const LINE = ['e4', 'e5', 'Nf3', 'd6', 'Ng5', 'Qxg5', 'd4', 'Qg6', 'Nc3', 'Nf6', 'Bd3', 'Be7', 'O-O', 'O-O'];
function addGame(store, id, endTime, cls = { 4: 'blunder' }, user = 'a') {
  store.insertGames([{ id, username: user, url: null, pgn: '1. e4 e5 2. Nf3 d6 3. Ng5 Qxg5 4. d4 Qg6 5. Nc3 Nf6 6. Bd3 Be7 7. O-O O-O', white: user, black: 'opp',
    whiteElo: null, blackElo: null, userColor: 'w', userElo: null, result: 'loss', resultDetail: 'resigned', timeClass: 'rapid',
    timeControl: '600', baseSeconds: 600, increment: 0, rated: 1, endTime, eco: null, opening: null, openingFamily: null }]);
  store.saveAnalysis(id, { userAccuracy: 60, oppAccuracy: 60, moves: movesOf(LINE, cls), puzzles: [] });
}

test('your number sits on the rating scale, with the next band as the target', () => {
  assert.deepEqual(ratingFor('hungPerGame', 2.0, 'lower', BASE), { rating: 833 });
  assert.equal(ratingFor('hungPerGame', 3.0, 'lower', BASE).clamped, 'below');
  assert.equal(ratingFor('hungPerGame', 0.1, 'lower', BASE).clamped, 'above');
  assert.equal(ratingFor('convertRate', 0.6, 'higher', BASE).rating, 1100);
  assert.deepEqual(targetFor('hungPerGame', 700, BASE), { value: 1.8, band: '800–1000', rating: 900 });
  assert.equal(targetFor('hungPerGame', 833, BASE).band, '1000–1200'); // already in 800–1000: the band above
  assert.equal(ratingFor('hungPerGame', 2, 'lower', null), null);
});

test('metrics: a hung knight, a missed free capture, and won positions thrown away', () => {
  const moves = movesOf(LINE, { 4: 'blunder' });
  moves[4].bestUci = 'd2d4';
  const m = sideMetrics({ moves, color: 'w', result: 'loss', lostOnTime: true });
  assert.deepEqual([m.hung, m.blunders, m.openingErrors, m.lostOnTime, m.won], [1, 1, 1, true, false]);
  const agg = aggregate([m, { ...m, lostOnTime: false }, { ...m, hadWin: true, won: true, lost: false }]);
  assert.equal(agg.timeoutShare, 0.5);
  assert.equal(agg.convertRate, 1);
});

test('the skill report puts the weakest skill first and plans around it', () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  for (let i = 0; i < 6; i++) addGame(store, `g${i}`, 1000 + i);
  const r = skillReport(store, 'a', { baselines: BASE });
  const safety = r.skills.find((s) => s.id === 'safety');
  assert.deepEqual([safety.value, safety.enough, safety.display], [1, true, '1.0']);
  assert.equal(safety.level, 1300); // 1.0 hung pieces a game: like Lichess 1200–1400
  const clock = r.skills.find((s) => s.id === 'clock'); // six losses, none on time: too few to judge
  assert.deepEqual([clock.enough, clock.level, clock.need], [false, null, { have: 6, of: 8, what: 'losses' }]);
  assert.equal(r.skills.find((s) => s.id === 'converting').level, null); // never had a won position to judge by
  assert.ok(r.focus.length === 2 && r.skills[0].id === r.focus[0]);
  assert.equal(habitBand(r), Math.max(0, BANDS.findIndex((b) => r.overall >= b.from && r.overall < b.to)));
  assert.equal(skillReport(store, 'a', { baselines: null }).focus.length, 0); // no baselines: no levels
});

test('"Is it safe?" mixes hung pieces (with who takes them) and safe moves', () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  for (let i = 0; i < 3; i++) addGame(store, `g${i}`, 1000 + i);
  const items = safetySet(store, 'a', { n: 6, rand: () => 0.3 });
  const unsafe = items.filter((x) => !x.safe);
  assert.ok(unsafe.length >= 1 && items.some((x) => x.safe));
  assert.deepEqual([unsafe[0].san, unsafe[0].taker.san, unsafe[0].taker.piece], ['Ng5', 'Qxg5', 'knight']);
  assert.ok(items.every((x) => x.safe || x.taker));
  // the board is shown from your side, also for your opponent's moves
  assert.ok(items.some((x) => x.color === 'b') && items.every((x) => x.side === 'w'));  // the same seed gives the same set (no hidden randomness in the database query)
  for (let i = 0; i < 5; i++) assert.deepEqual(safetySet(store, 'a', { n: 6, rand: () => 0.3 }), items);
});

test('the sparring partner plays your opponents\' moves, especially the ones that caught you out', () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  addGame(store, 'g1', 1000);
  const book = ownBook(store, 'a');
  // after 1.e4 e5 2.Nf3, Black played ...d6 and your next move (Ng5) was a blunder
  const d6 = book.get(fen4(after('e4', 'e5', 'Nf3'))).get('d6');
  assert.deepEqual([d6.n, d6.traps, d6.last.opponent], [1, 1, 'opp']);
  setRatingOpenings({ positions: { [fen4(after('e4'))]: { 0: { e5: [60, 25, 5, 30], c5: [40, 15, 5, 20] } } } });
  const b = bookMoves(store, 'a', after('e4'), 0);
  assert.deepEqual(b.band.map((m) => [m.san, m.share]), [['e5', 0.6], ['c5', 0.4]]);
  assert.equal(b.own[0].san, 'e5');
  assert.deepEqual(pickBook({ own: [{ san: 'd6', n: 1, traps: 1 }], band: [] }, () => 0.5), { san: 'd6', source: 'own', entry: { san: 'd6', n: 1, traps: 1 } });
  assert.equal(pickBook({ own: [], band: [{ san: 'e5', n: 10 }] }, () => 0.1).source, 'band');
  assert.equal(pickBook({ own: [], band: [] }), null);
  setRatingOpenings(null);
});

test('human-like choices: low ratings take bigger risks than high ratings', () => {
  assert.ok(temperature(200) > temperature(1000) && temperature(1000) > temperature(2500));
  const lines = [{ uci: 'a', cp: 50 }, { uci: 'b', cp: -250 }];
  const share = (elo) => { let n = 0; for (let i = 0; i < 1000; i++) if (pickHuman(lines, elo, () => i / 1000).uci === 'b') n++; return n / 1000; };
  assert.ok(share(200) > 0.15 && share(2000) < 0.01);
  assert.equal(pickHuman([], 1000), null);
});

test('opening prep: replies at your level, punishing mistakes, and the traps most players fall into', async () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  addGame(store, 'g1', 1000);
  setRatingOpenings({ positions: {
    [fen4(after('e4'))]: { 0: { e5: [60, 25, 5, 30], f6: [20, 15, 0, 5] } },
    [fen4(after('e4', 'e5'))]: { 0: { Qh5: [50, 20, 5, 25], Nf3: [40, 20, 5, 15] } },
  } });
  const evals = { [after('e4', 'e5')]: { cp: 30, best: 'g1f3' }, [after('e4', 'f6')]: { cp: 250, best: 'd2d4' }, [after('e4', 'e5', 'Qh5')]: { cp: -300, best: 'b8c6' } };
  const r = await prepReport(store, 'a', { color: 'w', band: 0, analyse: async (fen) => evals[fen] ?? { cp: 0, best: null }, maxNodes: 1 });
  const [node] = r.nodes;
  assert.deepEqual(node.line, ['e4']);
  const e5 = node.replies.find((x) => x.san === 'e5');
  assert.deepEqual([e5.share, e5.best, e5.yourAnswer, e5.faced], [0.75, 'Nf3', 'Nf3', 1]);
  assert.deepEqual([e5.trap.san, e5.trap.refute], ['Qh5', 'Nc6']);
  assert.ok(node.replies.find((x) => x.san === 'f6').punish);
  setRatingOpenings(null);
});

test('coach mode: students who share, homework checked off from what they do', () => {
  const store = openDb(':memory:');
  for (const u of ['coach', 'kid', 'private']) store.addProfile(u);
  store.setCoach('coach', true);
  store.setShareCoach('private', false);
  assert.deepEqual(students(store, 'coach').map((p) => p.username), ['kid']);
  const id = store.addHomework('coach', 'kid', { kind: 'safe', goal: 3, note: 'every day' }, 1000);
  store.recordDrill('kid', 'safe', { correct: true }, 500); // before it was set: doesn't count
  for (let i = 0; i < 2; i++) store.recordDrill('kid', 'safe', { correct: i === 0 }, 2000 + i);
  assert.deepEqual((({ progress, done, label }) => ({ progress, done, label }))(withProgress(store, store.homework(id))), { progress: 2, done: false, label: '3 "Is it safe?" positions' });
  store.recordDrill('kid', 'safe', { correct: true }, 3000);
  assert.equal(withProgress(store, store.homework(id)).done, true);
  assert.ok(store.homework(id).done_at);
  assert.equal(studentHomework(store, 'kid')[0].href, '#/safe');
  const line = store.addHomework('coach', 'kid', { kind: 'line', ref: 'w-italian' }, 1000);
  store.logActivity('kid', 'lesson', 2000, 'w-italian');
  assert.equal(withProgress(store, store.homework(line)).done, true);
  const [row] = coachOverview(store, 'coach');
  assert.deepEqual([row.username, row.homework.done, row.lastTrained], ['kid', 2, 3000]);
});

test('Ask GM: moves in the question, facts from the engine, and made-up moves flagged', () => {
  assert.deepEqual(movesIn(START, 'Why not Nf3, or e2e4? And Qh5?').map((m) => m.san).sort(), ['Nf3', 'e4']);
  const { facts, sans } = buildFacts(START, {
    lines: [{ cp: 30, pv: ['e2e4', 'e7e5', 'g1f3'] }],
    asked: [{ uci: 'g1h3', san: 'Nh3', cp: -20, pv: ['d7d5'] }],
  });
  assert.match(facts[0], /White is to move/);
  assert.ok(facts.some((f) => /^Best move: e4 \(White's winning chances 5\d%\)/.test(f)));
  assert.ok(facts.some((f) => /^Nh3: White's winning chances after it are 48%\. That is \d+ points worse/.test(f) || /^Nh3: .* about as good/.test(f)));
  assert.ok(sans.includes('Nf3') && sans.includes('d5'));
  assert.ok(facts.some((f) => f.includes('Likely continuation: 1.e4 e5 2.Nf3.')));
  assert.ok(facts.some((f) => f.includes('Best reply: 1...d5.')));
  assert.equal(numbered('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', ['Bb5', 'a6', 'Ba4']), '3.Bb5 a6 4.Ba4');
  assert.deepEqual(unverifiedMoves('After 2.Nf3 and 3.Bb5, fine.', sans), ['Bb5']);
  assert.deepEqual(unverifiedMoves('Play Nf3, then Bb5; the pawn on e4 is fine. Nh3 is slower.', sans), ['Bb5']);
  assert.match(prompt({ facts, question: 'Why?', level: 'beginner' })[1].content, /FACTS \(from Stockfish\)/);
});

test('Ask GM talks to a local model server (Ollama-style) and reports when there is none', async () => {
  let asked = null;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'tiny:1b' }] }));
      if (req.url === '/v1/models') return res.end(JSON.stringify({ data: [{ id: 'qwen-moe' }] }));
      asked = JSON.parse(body);
      if (req.url === '/v1/chat/completions') return res.end(JSON.stringify({ choices: [{ message: { content: '<think>hmm</think> Take with Bxc6. ' } }] }));
      res.end(JSON.stringify({ message: { content: ' Develop with Nf3. ' } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const cfg = { url: `http://127.0.0.1:${server.address().port}`, model: 'tiny', api: 'ollama' };
  try {
    assert.deepEqual(await llmStatus(cfg), { available: true, model: 'tiny' });
    assert.equal((await llmStatus({ ...cfg, model: 'big' })).available, false);
    assert.equal(await askModel([{ role: 'user', content: 'hi' }], cfg), 'Develop with Nf3.');
    assert.deepEqual([asked.model, asked.stream], ['tiny', false]);
    // an OpenAI-compatible server (llama.cpp, llama-swap, vLLM, LM Studio): thinking off, and any left over removed
    const oa = { ...cfg, model: 'qwen-moe', api: 'openai' };
    assert.equal((await llmStatus(oa)).available, true);
    assert.equal(await askModel([{ role: 'user', content: 'hi' }], oa), 'Take with Bxc6.');
    assert.deepEqual(asked.chat_template_kwargs, { enable_thinking: false });
  } finally { server.close(); }
  assert.equal((await llmStatus({ url: 'http://127.0.0.1:9', model: 'x', api: 'ollama' })).available, false);
});

test('baselines can be missing: no levels, no crash', () => {
  setBaselines(null);
  assert.equal(ratingFor('hungPerGame', 1), null);
  setBaselines(undefined);
});

test('a target is never a step back', async () => {
  const { targetFor } = await import('../src/baselines.js');
  const B = { bands: [
    { from: 400, to: 800, label: 'under 800', convertRate: 0.5 },
    { from: 800, to: 1000, label: '800–1000', convertRate: 0.6 },
    { from: 1000, to: 1200, label: '1000–1200', convertRate: 0.58 },
    { from: 1200, to: 1400, label: '1200–1400', convertRate: 0.7 },
  ] };
  assert.equal(targetFor('convertRate', 900, B, { value: 0.65, better: 'higher' }).band, '1200–1400');
  assert.equal(targetFor('convertRate', 900, B, { value: 0.9, better: 'higher' }), null);
});

test('below the lowest band, the first target is that band', async () => {
  const { targetFor } = await import('../src/baselines.js');
  const B = { bands: [
    { from: 400, to: 800, label: 'under 800', hungPerGame: 1.15 },
    { from: 800, to: 1000, label: '800–1000', hungPerGame: 0.8 },
  ] };
  assert.equal(targetFor('hungPerGame', 0, B, { value: 2 }).band, 'under 800');
  assert.equal(targetFor('hungPerGame', 700, B, { value: 1 }).band, '800–1000');
});

test('"Is it safe?" says why a piece is lost', () => {
  // the knight is defended by the b-pawn, but a pawn takes it: knight for pawn
  const t = takerOf('4k3/8/8/8/3p4/8/1P6/1N2K3 w - - 0 1', 'b1c3');
  assert.deepEqual(t, { uci: 'd4c3', san: 'dxc3', piece: 'knight', square: 'c3', by: 'pawn', moved: true, defended: true, cheaper: true });
  assert.equal(takerOf('8/3n3p/7P/8/7k/3p2p1/3PNB2/3K4 w - - 0 46', 'f2g3'), null);
});
