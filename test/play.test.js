import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chess } from 'chess.js';
import { beginnerMove, humanMove, naturalWeight } from '../public/js/human.js';
import { hangs } from '../public/js/why.js';

/** A small seeded generator, so the rates below are the same on every run. */
function seeded(seed = 1) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

// Italian-ish middlegame: plenty of captures, checks and pieces to hang.
const MIDDLE = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/2NP1N2/PPP2PPP/R1BQK2R w KQkq - 0 5';

test('beginnerMove always returns a legal move and skips the avoided one', () => {
  const rand = seeded(7);
  const legal = new Set(new Chess(MIDDLE).moves({ verbose: true }).map((m) => m.from + m.to));
  for (let i = 0; i < 200; i++) {
    const uci = beginnerMove(MIDDLE, { rand, avoid: ['e1g1'] });
    assert.ok(legal.has(uci), uci);
    assert.notEqual(uci, 'e1g1');
  }
});

test('beginnerMove still plays the avoided move when it is the only one', () => {
  const fen = '7k/8/8/8/8/8/6q1/7K w - - 0 1'; // only Kxg2
  assert.equal(beginnerMove(fen, { avoid: ['h1g2'] }), 'h1g2');
});

test('beginner moves look natural: captures, checks and developing beat quiet king walks', () => {
  const chess = new Chess('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3');
  const w = (san) => naturalWeight(chess, chess.moves({ verbose: true }).find((m) => m.san === san));
  assert.ok(w('Nxe5') > w('a3'));
  assert.ok(w('Bc4') > w('a3'));
  assert.ok(w('Ke2') < w('a3'));
});

test('a 200-level opponent slips at about its rate, and often hangs a piece doing it', () => {
  const rand = seeded(42);
  const lines = [{ uci: 'e1g1', cp: 30 }, { uci: 'c1g5', cp: 20 }, { uci: 'a2a3', cp: 10 }];
  let slips = 0;
  let hung = 0;
  const N = 400;
  for (let i = 0; i < N; i++) {
    const m = humanMove(MIDDLE, lines, { elo: 200, random: 0.6 }, rand);
    if (m.slip) { slips++; if (hangs(MIDDLE, m.uci)) hung++; }
  }
  assert.ok(Math.abs(slips / N - 0.6) < 0.07, `slip rate ${slips / N}`);
  assert.ok(hung / slips > 0.1, `hung ${hung} of ${slips}`);
});

test('levels without a slip rate always choose among the engine lines', () => {
  const rand = seeded(3);
  const lines = [{ uci: 'e1g1', cp: 30 }, { uci: 'c1g5', cp: 20 }];
  for (let i = 0; i < 200; i++) {
    const m = humanMove(MIDDLE, lines, { elo: 1400 }, rand);
    assert.equal(m.slip, false);
    assert.ok(lines.some((l) => l.uci === m.uci));
  }
});
