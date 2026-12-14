// Plain-language feedback on a wrong move, and clues toward the right one.
import { Chess } from 'chess.js';
import { pct } from './dom.js';
import { PIECE, VALUE, material, loosePieces, targetsFrom, passFen, describeThreat, losesPiece } from './why.js';

export { PIECE };
const other = (c) => (c === 'w' ? 'b' : 'w');

/** Play `uci` in `fen` and describe it: { fen, uci, san, piece, from, to, captured, check, mate } (null if illegal). */
export function describe(fen, uci) {
  if (!uci) return null;
  try {
    const chess = new Chess(fen);
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return { fen, uci, san: m.san, piece: m.piece, from: m.from, to: m.to, captured: m.captured ?? null, check: chess.inCheck(), mate: chess.isCheckmate() };
  } catch { return null; }
}

/**
 * What goes wrong after the player's move.
 * `r`: { san, captured, reply: {san, captured, check, mate}, matedIn, winAfter }, `winBest`: win% the best move keeps
 * (unknown for Lichess puzzles). `fen` and `uci` (the position before the move, and the move; also read from
 * `r.fen`/`r.uci`, as `describe` gives them) let a capture in reply be told apart from a plain trade.
 */
export function consequence(r, winBest, { fen = r.fen, uci = r.uci } = {}) {
  const { san, reply: rep } = r;
  // does their capture really win something, or is it a trade? (unknown without the position)
  const lost = fen && uci ? losesPiece(fen, uci) : undefined;
  const trade = !!rep?.captured && lost === null && (VALUE[rep.captured] >= 3 || canTakeBack(fen, uci, rep.uci));
  let text;
  if (r.matedIn || rep?.mate) {
    const n = r.matedIn ?? 1;
    text = `After ${san}, they have checkmate${n > 1 ? ` in ${n}` : ''}${rep ? ` starting with ${rep.san}` : ''}. Always ask what checks they have.`;
  } else if (r.winAfter != null && winBest != null && r.winAfter >= winBest - 12) {
    text = `${san} isn't bad, but there's something stronger.`;
  } else if (r.winAfter != null && winBest == null && r.winAfter >= 80) {
    // a Lichess puzzle: only its own move counts, even when yours wins too
    text = `${san} also wins, but this puzzle wants one specific move. Look for the most forcing one: checks, captures, threats.`;
  } else if (r.winAfter != null && winBest == null && r.winAfter >= 60) {
    text = `${san} keeps an edge, but there's something much stronger.`;
  } else if (rep?.captured && r.captured) {
    text = VALUE[rep.captured] > VALUE[r.captured] && !trade
      ? `${san} takes a ${PIECE[r.captured]}, but ${rep.san} wins your ${PIECE[rep.captured]}, which is worth more.`
      : `${san} takes a ${PIECE[r.captured]}, but after ${rep.san} you don't come out ahead.`;
  } else if (trade) {
    text = `After ${san}, ${rep.san} is only a trade, but ${san} misses something better.`;
  } else if (rep?.captured) {
    text = `After ${san}, they play ${rep.san} and win your ${PIECE[rep.captured]}.`;
  } else if (rep?.check) {
    text = `After ${san}, ${rep.san} is check and their attack gets going.`;
  } else if (rep && r.winAfter != null && r.winAfter >= 40) {
    text = `After ${san}, they answer ${rep.san} and your advantage is gone.`;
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

/** After `uci` and their reply `replyUci`, can you take back on the square they captured on? */
function canTakeBack(fen, uci, replyUci) {
  if (!replyUci) return false;
  const chess = new Chess(fen);
  if (!playUci(chess, uci) || !playUci(chess, replyUci)) return false;
  return chess.moves({ verbose: true }).some((m) => m.to === replyUci.slice(2, 4) && m.captured);
}

/** Lichess puzzle themes, as a first clue in plain words. Most specific first. */
const THEME_CLUE = [
  ['smotheredMate', 'Their king is boxed in by its own pieces. A knight check could be deadly.'],
  ['backRankMate', 'Their king is stuck behind its own pawns on the back rank. Can a rook or queen get there?'],
  ['doubleCheck', 'You can give check with two pieces at once. The king has to move, and can\'t take either.'],
  ['discoveredAttack', 'Move one piece out of the way to uncover an attack by the piece behind it.'],
  ['fork', 'Look for a move that attacks two of their pieces at once.'],
  ['skewer', 'Attack a valuable piece in a line: when it steps aside, you win the piece behind it.'],
  ['pin', 'Look for a pin: a piece that can\'t move without exposing something more valuable behind it.'],
  ['capturingDefender', 'Take the piece that guards something, then win what it was guarding.'],
  ['deflection', 'One of their pieces has an important job. Can you pull it away from it?'],
  ['attraction', 'Can you lure their king or a piece onto a bad square?'],
  ['trappedPiece', 'One of their pieces has nowhere safe to go. Attack it.'],
  ['hangingPiece', 'Something of theirs is unprotected. Can you take it?'],
  ['intermezzo', 'Before the obvious move, is there an in-between check or threat?'],
  ['interference', 'Put a piece between two of theirs to cut the line that connects them.'],
  ['clearance', 'One of your pieces is in the way of another. Move it with a threat.'],
  ['xRayAttack', 'Look through a piece: your attack along a line still works behind it.'],
  ['promotion', 'One of your pawns can become a queen. What stands in the way?'],
  ['advancedPawn', 'Your far-advanced pawn is the star here. How can you push it through?'],
  ['sacrifice', 'The answer gives something up on purpose. Look at moves that seem to lose material.'],
  ['zugzwang', 'They\'d love to pass. Find a move that leaves them only bad moves.'],
  ['defensiveMove', 'Defence first: what are they threatening, and what is the calmest way to stop it?'],
  ['quietMove', 'No check or capture this time: a quiet move sets up a threat they can\'t meet.'],
  ['exposedKing', 'Their king is out in the open. Go after it.'],
  ['kingsideAttack', 'Attack their king on the kingside.'],
  ['queensideAttack', 'The action is on the queenside.'],
];

function playUci(chess, uci) {
  try { return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return null; }
}

/** Play the solution line and read off what it does: mate in n (your moves), material won, promotion. */
function readLine(fen, line) {
  const chess = new Chess(fen);
  const me = chess.turn();
  const start = material(chess, me) - material(chess, other(me));
  let mateIn = null;
  let promotes = false;
  let mine = 0;
  for (const uci of line.slice(0, 12)) {
    const m = playUci(chess, uci);
    if (!m) break;
    if (m.color === me) { mine++; if (m.promotion) promotes = true; }
    if (chess.isCheckmate()) { if (m.color === me) mateIn = mine; break; }
  }
  return { mateIn, promotes, gain: material(chess, me) - material(chess, other(me)) - start };
}

const DIRECTION = (sq) => (sq[0] <= 'c' ? 'queenside' : sq[0] >= 'f' ? 'kingside' : 'centre');

/**
 * A clue toward the solution `line` (UCI moves, the solver's first) in `fen`, more specific with `level`:
 * 1: what kind of move to look for, 2: which piece, 3+: where it goes.
 * opts: tags (from your game), themes (Lichess), lastMove (their move, UCI), threatUci (what they threaten).
 * Returns { text, squares } — `squares` are highlighted on the board.
 */
export function clue(fen, line, { tags = [], themes = [], lastMove = null, threatUci = null, level = 1 } = {}) {
  line = Array.isArray(line) ? line : [line].filter(Boolean);
  const best = describe(fen, line[0]);
  if (!best) return { text: 'Look at every check, capture and threat.', squares: [] };
  const chess = new Chess(fen);
  const me = chess.turn();
  const them = other(me);
  const piece = PIECE[best.piece];
  const after = new Chess(fen);
  playUci(after, line[0]);
  const targets = targetsFrom(after, best.to).filter((t) => t.type !== 'k');
  const fork = (best.check && targets.length >= 1) || targets.length >= 2;
  const myLoose = loosePieces(chess, me);
  const saves = !best.captured && myLoose.length && (myLoose.some((p) => p.square === best.from)
    || myLoose.length > loosePieces(after, me).length);
  const { mateIn, promotes, gain } = readLine(fen, line);
  const castles = best.piece === 'k' && Math.abs(best.from.charCodeAt(0) - best.to.charCodeAt(0)) === 2;
  const threat = threatUci && passFen(fen) ? describeThreat(passFen(fen), threatUci) : null;

  if (level >= 3) {
    const where = castles ? 'Castle.' : `Your ${piece} goes to the highlighted square.`;
    return { text: `Last clue: ${where} Can you see why? If not, tap Show answer; the puzzle comes back soon.`, squares: [best.from, best.to] };
  }

  if (level === 2) {
    const sq = [best.from];
    if (mateIn === 1) return { text: `Your ${piece} (highlighted) gives checkmate.`, squares: sq };
    if (mateIn) return { text: `The checkmate starts with your ${piece} (highlighted)${best.check ? ', with a check' : ''}.`, squares: sq };
    if (castles) return { text: 'Your king (highlighted) wants to castle.', squares: sq };
    if (fork) return { text: `Your ${piece} (highlighted) can attack two things at once.`, squares: sq };
    if (best.captured) return { text: `Your ${piece} (highlighted) can take something.`, squares: sq };
    if (best.check) return { text: `Your ${piece} (highlighted) gives a check that matters.`, squares: sq };
    if (saves && myLoose.some((p) => p.square === best.from)) return { text: `Your ${piece} on ${best.from} is under attack. Where can it go safely, and do something useful?`, squares: sq };
    if (saves) return { text: `Use your ${piece} (highlighted) to protect what they're attacking.`, squares: sq };
    if (targets.length) return { text: `Your ${piece} (highlighted) can attack their ${PIECE[targets[0].type]}.`, squares: sq };
    return { text: `The move is with your ${piece} (highlighted), towards the ${DIRECTION(best.to)}.`, squares: sq };
  }

  // level 1: what kind of move, without giving the piece away
  const say = (text) => ({ text, squares: [] });
  if (mateIn === 1) return say('There is checkmate in one. Look at every check you have.');
  if (mateIn) return say(`There is a forced checkmate in ${mateIn}. ${best.check ? 'Start with a check, and keep their king boxed in.' : 'The first move isn\'t even a check: take away their king\'s escape squares.'}`);
  const themed = THEME_CLUE.find(([t]) => themes.includes(t));
  if (themed) return say(themed[1]);
  if (promotes) return say('One of your pawns can become a queen. What stands in the way?');
  if (best.captured && !chess.isAttacked(best.to, them)) return say('One of their pieces is unprotected. Can you take it?');
  if (best.captured && VALUE[best.captured] > VALUE[best.piece]) return say('You can take something worth more than the piece that takes it.');
  if (fork) return say('Look for a move that attacks two things at once.');
  if (best.captured) return say(gain >= 2 ? 'A capture starts a sequence that wins material. Count what is attacking and defending.' : 'There is a capture here that works. Look at every capture you have.');
  if (best.check) return say(gain >= 2 ? 'A check forces their reply, and then you win something.' : 'Look at your checks.');
  if (saves) return say(myLoose.length === 1 && myLoose[0].square !== best.from
    ? `Your ${PIECE[myLoose[0].type]} on ${myLoose[0].square} is in danger. Look after it.`
    : 'One of your pieces is in danger. Find it and keep it safe.');
  if (threat && threat.kind !== 'move') return say(`They threaten ${threat.text.replace(/^./, (c) => c.toLowerCase())}. Your move has to stop that.`);
  if (tags.includes('allowed-mate')) return say('Your king is in danger. What checks could they give next move?');
  if (castles) return say('Your king is still in the middle. Time to make it safe.');
  if (lastMove) {
    const was = new Chess(fen);
    const hit = targetsFrom(was, lastMove.slice(2, 4)).filter((t) => t.type !== 'k');
    if (hit.length) return say(`Their last move attacks your ${PIECE[hit[0].type]} on ${hit[0].square}. Deal with that first.`);
  }
  if (targets.length && gain >= 2) return say('A quiet move wins material: attack something they can\'t easily save.');
  if (gain >= 2) return say('You can win material in a few moves. Which of their pieces is short of defenders?');
  if (best.piece === 'p') return say('A pawn move is best here. Which pawn move gains space or makes a threat?');
  const fullmove = Number(fen.split(' ')[5]) || 1;
  const backRank = me === 'w' ? '1' : '8';
  if (fullmove <= 12 && 'nb'.includes(best.piece) && best.from[1] === backRank) return say('Get another piece into the game.');
  if (targets.length) return say('Find a move that attacks one of their pieces.');
  return say(`No check or capture is best here. Which of your pieces is doing the least? Look ${DIRECTION(best.to) === 'centre' ? 'in the centre' : `on the ${DIRECTION(best.to)}`}.`);
}
