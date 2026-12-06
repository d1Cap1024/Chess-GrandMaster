import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeGame, parseMoves, openingFromEcoUrl, uciLineToSan } from '../src/games.js';
import { pgnSans } from '../src/openings.js';
import { foolsMate } from './fixtures.js';

test('normalizeGame picks the user side and outcome', () => {
  const g = normalizeGame(foolsMate, 'tester');
  assert.equal(g.userColor, 'w');
  assert.equal(g.result, 'loss');
  assert.equal(g.resultDetail, 'checkmated');
  assert.equal(g.baseSeconds, 180);
  assert.equal(g.increment, 2);
  assert.equal(g.opening, 'Barnes Opening Fools Mate');
  assert.equal(g.openingFamily, 'Barnes Opening');
  assert.equal(normalizeGame(foolsMate, 'opponent').result, 'win');
  assert.equal(normalizeGame(foolsMate, 'opponent').resultDetail, 'checkmated');
  assert.equal(normalizeGame(foolsMate, 'someone-else'), null);
  assert.equal(normalizeGame({ ...foolsMate, rules: 'chess960' }, 'tester'), null);
});

test('openingFromEcoUrl strips move suffixes and finds the family', () => {
  assert.deepEqual(openingFromEcoUrl('https://www.chess.com/openings/Sicilian-Defense-Najdorf-Variation-6.Be3-e5'),
    { name: 'Sicilian Defense Najdorf Variation', family: 'Sicilian Defense' });
  assert.equal(openingFromEcoUrl('https://www.chess.com/openings/English-Opening-Neo-Catalan-Defense-Declined...7.Bb2-Bb7').name,
    'English Opening Neo Catalan Defense Declined');
  assert.equal(openingFromEcoUrl('https://www.chess.com/openings/French-Defense-Exchange-Variation...6.O-O-O-O').name,
    'French Defense Exchange Variation');
  assert.equal(openingFromEcoUrl(undefined).name, 'Unknown');
});

test('parseMoves gives FENs, UCI and clocks', () => {
  const moves = parseMoves(foolsMate.pgn);
  assert.equal(moves.length, 4);
  assert.equal(moves[2].san, 'g4');
  assert.equal(moves[2].uci, 'g2g4');
  assert.equal(moves[2].clock, 15);
  assert.equal(moves[3].check, true);
});

test('pgnSans and uciLineToSan', () => {
  assert.deepEqual(pgnSans(foolsMate.pgn), ['f3', 'e5', 'g4', 'Qh4#']);
  assert.deepEqual(uciLineToSan('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', ['e2e4', 'e7e5', 'zz']), ['e4', 'e5']);
});
