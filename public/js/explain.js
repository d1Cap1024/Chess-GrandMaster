// Plain-language feedback on a wrong move, and clues toward the right one.
import { Chess } from './board.js';
import { pct } from './dom.js';

export const PIECE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** Play `uci` in `fen` and describe it: { san, piece, from, to, captured, check, mate } (null if illegal). */
export function describe(fen, uci) {
  if (!uci) return null;
  try {
    const chess = new Chess(fen);
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return { uci, san: m.san, piece: m.piece, from: m.from, to: m.to, captured: m.captured ?? null, check: chess.inCheck(), mate: chess.isCheckmate() };
  } catch { return null; }
}

/**
 * What goes wrong after the player's move.
 * `r`: { san, captured, reply: {san, captured, check, mate}, matedIn, winAfter }, `winBest`: win% the best move keeps.
 */
export function consequence(r, winBest) {
  const { san, reply: rep } = r;
  let text;
  if (r.matedIn || rep?.mate) {
    const n = r.matedIn ?? 1;
    text = `After ${san}, they have checkmate${n > 1 ? ` in ${n}` : ''}${rep ? ` starting with ${rep.san}` : ''}. Always ask what checks they have.`;
  } else if (r.winAfter != null && winBest != null && r.winAfter >= winBest - 12) {
    text = `${san} isn't bad, but there's something stronger.`;
  } else if (rep?.captured && r.captured) {
    text = VALUE[rep.captured] > VALUE[r.captured]
      ? `${san} takes a ${PIECE[r.captured]}, but ${rep.san} wins your ${PIECE[rep.captured]}, which is worth more.`
      : `${san} takes a ${PIECE[r.captured]}, but after ${rep.san} you don't come out ahead.`;
  } else if (rep?.captured) {
    text = `After ${san}, they play ${rep.san} and win your ${PIECE[rep.captured]}.`;
  } else if (rep?.check) {
    text = `After ${san}, ${rep.san} is check and their attack gets going.`;
  } else if (rep) {
    text = `After ${san}, they answer ${rep.san} and you're worse off.`;
  } else {
    text = `${san} lets your advantage slip.`;
  }
  if (r.winAfter != null && winBest != null && r.winAfter < winBest - 3) {
    text += ` (Your winning chances: ${pct(r.winAfter)} instead of ${pct(winBest)}.)`;
  }
  return text;
}

/** Pieces of `color` that are attacked and not defended. */
function loosePieces(chess, color) {
  const them = color === 'w' ? 'b' : 'w';
  return chess.board().flat().filter((sq) => sq && sq.color === color && sq.type !== 'k'
    && chess.isAttacked(sq.square, them) && !chess.isAttacked(sq.square, color));
}

/**
 * A clue toward `bestUci` in `fen` that gets more specific with `level`
 * (1: what kind of move to look for, 2: which piece, 3+: it's fine to look at the answer).
 * Returns { text, square } — `square` is set when the clue points at a piece.
 */
export function clue(fen, bestUci, tags = [], level = 1) {
  const chess = new Chess(fen);
  const me = chess.turn();
  const them = me === 'w' ? 'b' : 'w';
  const best = describe(fen, bestUci);
  if (!best) return { text: 'Look at every check, capture and threat.' };
  if (level >= 3) return { text: 'Still stuck? Tap Show answer. The puzzle comes back soon, so you\'ll get another go at it.', square: best.from };
  const piece = PIECE[best.piece];
  const threatened = chess.isAttacked(best.from, them);
  if (level === 2) {
    if (best.mate) return { text: `Checkmate starts with your ${piece} (highlighted).`, square: best.from };
    if (best.captured) return { text: `Your ${piece} (highlighted) can take something.`, square: best.from };
    if (threatened) return { text: `Your ${piece} on ${best.from} is under attack. Where can it go safely?`, square: best.from };
    return { text: `The move is with your ${piece} (highlighted).`, square: best.from };
  }
  if (best.mate) return { text: 'There is a checkmate in one move. Look at every check you have.' };
  if (best.captured) {
    const theirLoose = loosePieces(chess, them).some((s) => s.square === best.to);
    return { text: theirLoose ? 'One of their pieces is unprotected. Can you take it?' : 'There is a capture that wins material. Look at every capture you have.' };
  }
  if (best.check) return { text: 'Look at your checks.' };
  if (threatened || loosePieces(chess, me).length) return { text: 'One of your pieces is in danger. Find it and keep it safe.' };
  if (tags.includes('allowed-mate')) return { text: 'Your king is in danger. What are they threatening?' };
  return { text: 'What does their last move threaten? Deal with that first, then look for checks, captures and threats.' };
}
