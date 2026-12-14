// Opening principles as feedback on each move: centre, development, castling, king safety, not wasting
// time, and never leaving pieces to be taken. For the opening game in Learn, and for accepting good
// alternatives to a memorised line. Pure chess.js, so it is testable in Node.
import { Chess } from 'chess.js';
import { PIECE, VALUE, loosePieces } from './why.js';

const other = (c) => (c === 'w' ? 'b' : 'w');
const HOME = { w: '1', b: '8' };
const CENTRE = ['d4', 'e4', 'd5', 'e5'];

/** Captures for the side to move that win material: undefended targets, or targets worth more than the capturer. */
export function freeCaptures(chess) {
  const them = other(chess.turn());
  return chess.moves({ verbose: true })
    .filter((m) => m.captured && (!chess.isAttacked(m.to, them) || VALUE[m.captured] > VALUE[m.piece]))
    .sort((a, b) => VALUE[b.captured] - VALUE[a.captured]);
}

/**
 * Feedback on one opening move.
 * `fen`: the position before it; `uci`: the move; `earlier`: your previous moves this game, as [{ from, to, castled }].
 * Returns { good: [text], bad: [text], hung: boolean, san } or null for an illegal move.
 */
export function openingFeedback(fen, uci, earlier = []) {
  const chess = new Chess(fen);
  const me = chess.turn();
  const fullmove = Number(fen.split(' ')[5]);
  const free = freeCaptures(chess);
  const threatened = new Set(loosePieces(chess, me).map((p) => p.square));
  const inCheck = chess.inCheck();
  const rights = (fen.split(' ')[2] ?? '-').split('').filter((c) => (me === 'w' ? 'KQ' : 'kq').includes(c)).length > 0;
  let m;
  try { m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? 'q' }); } catch { return null; }
  const good = [];
  const bad = [];
  const castled = m.flags.includes('k') || m.flags.includes('q');
  const movedBefore = earlier.some((e) => e.to === m.from);

  if (chess.isCheckmate()) good.push('Checkmate!');
  if (m.captured && free.some((f) => f.to === m.to && f.from === m.from)) good.push(`Took a ${PIECE[m.captured]} for free. Always take free material.`);
  else if (free.length && !castled && !threatened.size) {
    const f = free[0];
    bad.push(`You could have taken the ${PIECE[f.captured]} on ${f.to} for free (${f.san}).`);
  }

  if (castled) good.push('Castled: your king is safe and a rook joins the game.');
  else if (m.piece === 'k') {
    // only a real loss: you could still castle, and the king wasn't capturing or getting out of check
    if (rights && !m.captured && !inCheck && !earlier.some((e) => e.castled)) bad.push('King moves lose the right to castle. Keep the king at home until you castle.');
  }
  else if ((m.piece === 'n' || m.piece === 'b') && m.from[1] === HOME[me]) {
    good.push(`Developed your ${PIECE[m.piece]}.`);
    if (m.piece === 'n' && 'ah'.includes(m.to[0])) bad.push('A knight on the edge controls few squares; towards the centre (c3/f3, or c6/f6 for Black) is usually better.');
  } else if (m.piece === 'q' && fullmove <= 7 && !m.captured) {
    bad.push('Queen out early: she can be chased around, and every chase costs you a move.');
  } else if (m.piece === 'r' && !m.captured && !earlier.some((e) => e.castled)) {
    bad.push('Rooks join the game after you castle. Bring out knights and bishops first.');
  } else if (m.piece === 'p' && !m.captured) {
    if ('de'.includes(m.to[0])) good.push(CENTRE.includes(m.to) ? 'Took space in the centre.' : 'Opens a way out for your bishop.');
    else if (m.to[0] === 'c') good.push('Fights for the centre from the side.');
    else if (m.to[0] === 'f') bad.push('Moving the f-pawn early weakens your king.');
    else if (fullmove <= 8) bad.push('A side pawn move doesn\'t develop anything. Centre pawns and pieces first.');
  }
  if (movedBefore && !m.captured && !castled && !inCheck && !threatened.has(m.from) && m.piece !== 'p' && fullmove <= 10) {
    bad.push('Same piece twice: in the opening, bring out a new piece instead.');
  }
  if (threatened.has(m.from) && !m.captured && good.length === 0) good.push(`Moved your ${PIECE[m.piece]} out of danger.`);

  // the most important check of all: can they now take something for free?
  const loose = loosePieces(chess, me).filter((p) => !(p.square === m.to && m.captured && VALUE[m.captured] >= VALUE[m.piece]));
  if (loose.length) bad.unshift(`Careful: your ${PIECE[loose[0].type]} on ${loose[0].square} can be taken.`);
  return { san: m.san, good, bad, hung: loose.length > 0, castled };
}

/** End-of-game summary for one side: development, castling, centre and the habits counted along the way. */
export function openingSummary(fen, color) {
  const chess = new Chess(fen);
  const homes = color === 'w' ? ['b1', 'g1', 'c1', 'f1'] : ['b8', 'g8', 'c8', 'f8'];
  const types = { b1: 'n', g1: 'n', c1: 'b', f1: 'b', b8: 'n', g8: 'n', c8: 'b', f8: 'b' };
  const undeveloped = homes.filter((s) => chess.get(s)?.type === types[s] && chess.get(s)?.color === color).length;
  const king = chess.board().flat().find((s) => s && s.type === 'k' && s.color === color)?.square;
  const castled = color === 'w' ? ['g1', 'c1', 'b1', 'h1'].includes(king) : ['g8', 'c8', 'b8', 'h8'].includes(king);
  const centre = CENTRE.filter((s) => chess.get(s)?.type === 'p' && chess.get(s)?.color === color).length;
  return { developed: 4 - undeveloped, castled, centre };
}
