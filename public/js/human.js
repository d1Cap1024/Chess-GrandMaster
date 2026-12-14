// A sparring partner that plays like people at a rating: book moves people really play, and engine moves
// chosen with human-sized errors instead of random ones. Pure, so it runs in Node tests too.
import { Chess } from 'chess.js';

/** How loose the choice is at a rating: centipawns of loss that cut a move's chance by e (about 2.7×). */
export const temperature = (elo) => Math.max(12, 300 * Math.exp(-elo / 700));

/** Pick one of the engine's top lines ([{ uci, cp }], best first, cp for the side to move). */
export function pickHuman(lines, elo, rand = Math.random) {
  if (!lines.length) return null;
  const t = temperature(elo);
  const best = lines[0].cp;
  const weights = lines.map((l) => Math.exp(-Math.max(0, best - l.cp) / t));
  let r = rand() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < lines.length; i++) { r -= weights[i]; if (r <= 0) return lines[i]; }
  return lines.at(-1);
}

function weighted(xs, weight, rand) {
  const total = xs.reduce((a, x) => a + weight(x), 0);
  let r = rand() * total;
  for (const x of xs) { r -= weight(x); if (r <= 0) return x; }
  return xs.at(-1);
}

/**
 * A book move from { own, band }: usually one your own opponents played (moves that caught you out count
 * three times), otherwise what players at the level play. Returns { san, source: 'own' | 'band', entry } or null.
 */
export function pickBook(book, rand = Math.random, { ownShare = 0.75 } = {}) {
  const own = book?.own ?? [];
  const band = (book?.band ?? []).filter((m) => m.n >= 3);
  if (own.length && (rand() < ownShare || !band.length)) {
    const e = weighted(own, (m) => m.n * (m.traps ? 3 : 1), rand);
    return { san: e.san, source: 'own', entry: e };
  }
  if (band.length) {
    const e = weighted(band, (m) => m.n, rand);
    return { san: e.san, source: 'band', entry: e };
  }
  return null;
}

// ---- beginner slips ----
// Low-rated players don't play random moves: they grab material, move a piece that's attacked, give
// check, develop, castle. They just don't check what the move leaves behind, so many of these hang a piece.

const other = (c) => (c === 'w' ? 'b' : 'w');
const CENTRE = new Set(['d4', 'e4', 'd5', 'e5']);

/** How tempting a legal move (chess.js verbose) looks to a beginner in `chess` (the position before it). */
export function naturalWeight(chess, m) {
  const them = other(m.color);
  let w = 1;
  if (m.captured) w += 3;
  if (m.san.includes('+')) w += 2;
  if (m.piece !== 'p' && m.piece !== 'k' && chess.isAttacked(m.from, them)) w += 2; // running from an attack
  if (m.flags.includes('k') || m.flags.includes('q')) w += 2;
  if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === (m.color === 'w' ? '1' : '8')) w += 2; // developing
  if (m.piece === 'p' && CENTRE.has(m.to)) w += 1;
  if (m.piece === 'k' && !m.flags.includes('k') && !m.flags.includes('q')) w *= 0.2;
  return w;
}

/**
 * A plausible-looking move a beginner might play in `fen`: weighted by naturalWeight, skipping `avoid`
 * (ucis, e.g. the engine's best) when anything else is legal. Returns a uci or null.
 */
export function beginnerMove(fen, { rand = Math.random, avoid = [] } = {}) {
  const chess = new Chess(fen);
  const all = chess.moves({ verbose: true });
  const uci = (m) => m.from + m.to + (m.promotion ?? '');
  const others = all.filter((m) => !avoid.includes(uci(m)) && (!m.promotion || m.promotion === 'q'));
  const moves = others.length ? others : all;
  if (!moves.length) return null;
  return uci(weighted(moves, (m) => naturalWeight(chess, m), rand));
}

/**
 * The sparring partner's move after the book: with chance `random` (the level's slip rate) a beginner
 * slip that isn't the engine's best, otherwise a human-sized choice among the engine's lines.
 * Returns { uci, slip } or null.
 */
export function humanMove(fen, lines, { elo, random = 0 }, rand = Math.random) {
  if (random && rand() < random) {
    const uci = beginnerMove(fen, { rand, avoid: lines[0] ? [lines[0].uci] : [] });
    if (uci) return { uci, slip: true };
  }
  const line = pickHuman(lines, elo, rand);
  return line ? { uci: line.uci, slip: false } : null;
}
