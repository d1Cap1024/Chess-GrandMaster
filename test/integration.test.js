// Runs the real Stockfish (WASM) on a tiny game, stores it and checks puzzles + insights.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGame } from '../src/games.js';
import { Engine } from '../src/engine.js';
import { analyseGame } from '../src/analysis.js';
import { openDb } from '../src/db.js';
import { computeInsights } from '../src/insights.js';
import { openingNode } from '../src/openings.js';
import { schedule } from '../src/srs.js';
import { foolsMate } from './fixtures.js';

test('analyse → store → puzzle → insights', { timeout: 120_000 }, async () => {
  const game = normalizeGame(foolsMate, 'tester');
  const engine = await new Engine('lite-single').init();
  try {
    const result = await analyseGame(game, engine, { nodes: 30000, puzzleNodes: 60000 });
    const g4 = result.moves[2];
    assert.equal(g4.san, 'g4');
    assert.equal(g4.classification, 'blunder');
    assert.equal(g4.clockBucket, 'time-trouble');
    const puzzle = result.puzzles.find((p) => p.ply === 2);
    assert.ok(puzzle, 'g4 should become a puzzle');
    assert.ok(!puzzle.solutions.includes('g2g4'));
    assert.ok(puzzle.tags.includes('allowed-mate'));
    assert.deepEqual(puzzle.refutation.san.slice(0, 1), ['Qh4#']);

    const store = openDb(':memory:');
    store.setSetting('username', 'tester');
    assert.equal(store.insertGames([game]), 1);
    assert.equal(store.insertGames([game]), 0);
    store.saveAnalysis(game.id, result);

    const next = store.nextPuzzle('tester');
    assert.ok(next);
    assert.ok(Array.isArray(next.solutions) && next.solutions.length > 0);
    const s = schedule(next, true, Date.now());
    store.recordAttempt(next.id, { correct: true, schedule: s });
    assert.equal(store.puzzleCounts('tester').fresh, result.puzzles.length - 1);

    const insights = computeInsights(store, 'tester');
    assert.equal(insights.games.analyzed, 1);
    assert.ok(insights.tags.some((t) => t.tag === 'allowed-mate'));
    assert.equal(insights.byPhase.find((p) => p.key === 'opening').errors >= 1, true);
    // clock: 3:00 after 1.f3, 0:15 after 2.g4, +2s increment -> 167s spent on 2.g4
    assert.equal(Math.round(insights.timeUse.find((t) => t.key === 'opening').seconds), 167);
    assert.deepEqual(insights.endings.map((e) => ({ ...e })), [{ key: 'checkmated', n: 1 }]);

    const node = openingNode(store, 'tester', 'w', ['f3', 'e5']);
    assert.equal(node.reached, 1);
    assert.equal(node.children[0].san, 'g4');
    assert.equal(node.children[0].worstClassification, 'blunder');
  } finally {
    engine.quit();
  }
});
