// Reasons, not just answers: what the opponent is threatening, and why the best move works.
// Pure chess.js, so it runs in the browser and in Node (tests, the server).
import { Chess } from 'chess.js';

export const PIECE = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
export const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const other = (c) => (c === 'w' ? 'b' : 'w');
const uciOf = (m) => m.from + m.to + (m.promotion ?? '');

function play(chess, uci) {
  try { return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); } catch { return null; }
}

/** Pieces of `color` on the board: [{ square, type }]. */
function piecesOf(chess, color) {
  return chess.board().flat().filter((s) => s && s.color === color).map((s) => ({ square: s.square, type: s.type }));
}

/** Total material of `color` (pawn 1, knight/bishop 3, rook 5, queen 9). */
export function material(chess, color) {
  return piecesOf(chess, color).reduce((sum, p) => sum + VALUE[p.type], 0);
}

/** Cheapest attacker of `square` by `color`, as a piece value (Infinity when none). */
function cheapestAttacker(chess, square, color) {
  return Math.min(Infinity, ...chess.attackers(square, color).map((s) => VALUE[chess.get(s).type] || 100));
}

/** Pieces of `color` that can be won: attacked and undefended, or attacked by something cheaper. */
export function loosePieces(chess, color) {
  const them = other(color);
  return piecesOf(chess, color).filter((p) => p.type !== 'k' && chess.isAttacked(p.square, them)
    && (!chess.isAttacked(p.square, color) || cheapestAttacker(chess, p.square, them) < VALUE[p.type]))
    .sort((a, b) => VALUE[b.type] - VALUE[a.type]);
}

/** The same position with the other side to move (as if you passed), or null if you're in check. */
export function passFen(fen) {
  const chess = new Chess(fen);
  if (chess.inCheck()) return null;
  const parts = fen.split(' ');
  parts[1] = other(parts[1]);
  parts[3] = '-';
  try { return new Chess(parts.join(' ')).fen(); } catch { return null; }
}

/** Enemy pieces the piece on `square` attacks that it could win (or the king, if it gives check). */
function targetsFrom(chess, square) {
  const mover = chess.get(square);
  if (!mover) return [];
  const victim = other(mover.color);
  return piecesOf(chess, victim).filter((p) => chess.attackers(p.square, mover.color).includes(square)
    && (p.type === 'k' || VALUE[p.type] > VALUE[mover.type] || !chess.isAttacked(p.square, victim)))
    .sort((a, b) => (b.type === 'k' ? 100 : VALUE[b.type]) - (a.type === 'k' ? 100 : VALUE[a.type]));
}

const list = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);

/**
 * What a quiet threat leads to, from the engine's line: mate, or the first thing it wins.
 * `chess` is the position after the threat move; the line's first move is that move.
 */
function followUp(chess, line, me) {
  const balance = () => material(chess, me) - material(chess, other(me));
  const start = balance();
  const sans = [];
  let best = null; // the biggest piece they take on the way
  for (const uci of line.slice(1, 5)) {
    const m = play(chess, uci);
    if (!m) break;
    sans.push(m.san);
    if (chess.isCheckmate()) return m.color === me ? { kind: 'mating', text: `then ${sans.join(' ')}: checkmate` } : null;
    if (m.color === me && m.captured && (!best || VALUE[m.captured] > VALUE[best.captured])) best = { captured: m.captured, upTo: sans.length };
  }
  // only a real win counts: a trade (Bxc6 dxc6) is not a threat
  if (!best || balance() - start < 2) return null;
  return { kind: 'wins', text: `then ${sans.slice(0, best.upTo).join(' ')}: it wins your ${PIECE[best.captured]}` };
}

/**
 * Describe a move by the side to move in `fen` as a threat against the other side.
 * With the engine's `line` (starting with this move), a quiet move is described by what it leads to.
 */
export function describeThreat(fen, uci, line = null) {
  const chess = new Chess(fen);
  const m = play(chess, uci);
  if (!m) return null;
  if (chess.isCheckmate()) return { kind: 'mate', text: `Checkmate with ${m.san}` };
  if (m.captured) return { kind: 'capture', text: `Take your ${PIECE[m.captured]} on ${m.to} (${m.san})`, square: m.to };
  const targets = targetsFrom(chess, m.to).filter((t) => t.type !== 'k');
  if (chess.inCheck() && targets.length) return { kind: 'fork', text: `${m.san}: check, and it also attacks your ${PIECE[targets[0].type]}` };
  if (targets.length >= 2) return { kind: 'fork', text: `${m.san}, attacking your ${list(targets.slice(0, 2).map((t) => PIECE[t.type]))} at once` };
  if (targets.length === 1) return { kind: 'attack', text: `${m.san}, attacking your ${PIECE[targets[0].type]} on ${targets[0].square}` };
  const next = line?.length > 1 ? followUp(new Chess(chess.fen()), line, m.color) : null;
  if (next) return { kind: next.kind, text: `${m.san}, ${next.text}` };
  if (chess.inCheck()) return { kind: 'check', text: `Check with ${m.san}` };
  return { kind: 'move', text: `${m.san}, setting something up` };
}

export const NO_THREAT = 'Nothing serious: you can look for your own best move';

/** Would this opponent move clearly win something? Used to keep real threats out of the wrong answers. */
function looksDangerous(fen, m) {
  if (m.captured && (VALUE[m.captured] > VALUE[m.piece] || !new Chess(fen).isAttacked(m.to, other(m.color)))) return true;
  const chess = new Chess(fen);
  play(chess, uciOf(m));
  return chess.isCheckmate() || targetsFrom(chess, m.to).filter((t) => t.type !== 'k').length >= 2;
}

function shuffle(xs, rand) {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

/**
 * "What are they threatening?" as a multiple-choice question for the side to move in `fen`.
 * `threatUci` is the opponent's move if you could pass (from the engine), or null when there's no real threat;
 * `line` is the engine's line from that move, used to say what a quiet threat leads to.
 * Returns { options, answer, threat } or null (you're in check: deal with that first).
 */
export function threatQuestion(fen, threatUci, { rand = Math.random, line = null } = {}) {
  const pass = passFen(fen);
  if (!pass) return null;
  const answer = threatUci ? describeThreat(pass, threatUci, line) : { kind: 'none', text: NO_THREAT };
  if (!answer) return null;
  const chess = new Chess(pass);
  const seen = new Set([answer.text]);
  const wrong = [];
  // plausible-looking but harmless captures and checks first, then other moves
  const moves = chess.moves({ verbose: true }).filter((m) => uciOf(m) !== threatUci && !looksDangerous(pass, m));
  const loud = moves.filter((m) => m.captured || m.san.includes('+')).sort((a, b) => (VALUE[b.captured] ?? 0) - (VALUE[a.captured] ?? 0));
  for (const m of [...loud, ...shuffle(moves.filter((m) => !loud.includes(m)), rand)]) {
    if (wrong.length >= 2) break;
    const d = describeThreat(pass, uciOf(m));
    // vague quiet moves ("setting something up") make poor wrong answers: they teach nothing
    if (d && !seen.has(d.text) && d.kind !== 'mate' && d.kind !== 'move') { seen.add(d.text); wrong.push(d.text); }
  }
  if (threatUci) wrong.push(NO_THREAT);
  return { options: shuffle([answer.text, ...wrong], rand), answer: answer.text, threat: answer };
}

function amount(points) {
  if (points >= 8) return 'about a queen';
  if (points >= 5) return 'a rook';
  if (points >= 3) return 'a piece';
  if (points === 2) return 'two pawns';
  return 'a pawn';
}

/**
 * Why the best move works, in a few plain sentences, from the position and the engine's line.
 * opts: maxPlies (how much of the line to trust), threatUci (what the opponent threatened).
 */
export function whyItWorks(fen, line, { maxPlies = 8, threatUci = null } = {}) {
  if (!line?.length) return [];
  const chess = new Chess(fen);
  const me = chess.turn();
  const them = other(me);
  const startDiff = material(chess, me) - material(chess, them);
  const looseBefore = loosePieces(chess, me);
  const freeBefore = (sq) => !chess.isAttacked(sq, them);
  const target = chess.get(line[0].slice(2, 4));
  const wasFree = target ? freeBefore(line[0].slice(2, 4)) : false;
  const first = play(chess, line[0]);
  if (!first) return [];
  const reasons = [];
  const afterFirst = new Chess(chess.fen());

  // the rest of the line: does it end in mate, and who is ahead at the end?
  const sans = [first.san];
  let mated = chess.isCheckmate();
  for (const uci of line.slice(1, maxPlies)) {
    if (mated) break;
    const m = play(chess, uci);
    if (!m) break;
    sans.push(m.san);
    if (chess.isCheckmate()) mated = chess.turn() === them;
  }
  if (mated) {
    return [sans.length === 1 ? `${first.san} is checkmate.` : `It forces checkmate: ${sans.join(' ')}.`];
  }

  if (first.captured && wasFree) reasons.push(`${first.san} takes a ${PIECE[first.captured]} that nothing defends.`);
  else if (first.captured && VALUE[first.captured] > VALUE[first.piece]) {
    reasons.push(`${first.san} wins material: your ${PIECE[first.piece]} takes their ${PIECE[first.captured]}, which is worth more.`);
  }
  const targets = targetsFrom(afterFirst, first.to);
  const pieces = targets.filter((t) => t.type !== 'k');
  if (afterFirst.inCheck() && pieces.length) {
    reasons.push(`${first.san} is check and also attacks their ${PIECE[pieces[0].type]}, so they can't save it.`);
  } else if (pieces.length >= 2) {
    reasons.push(`${first.san} attacks their ${list(pieces.slice(0, 2).map((t) => PIECE[t.type]))} at once (a fork), and they can only save one.`);
  }
  const looseAfter = new Set(loosePieces(afterFirst, me).map((p) => p.square));
  const saved = looseBefore.find((p) => p.square === first.from) ?? looseBefore.find((p) => !looseAfter.has(p.square));
  if (saved && !first.captured) {
    reasons.push(saved.square === first.from
      ? `It moves your ${PIECE[saved.type]} out of danger.`
      : `It protects your ${PIECE[saved.type]} on ${saved.square}, which they were about to win.`);
  }
  if (threatUci) {
    const pass = passFen(fen);
    const threat = pass && describeThreat(pass, threatUci);
    const still = new Chess(afterFirst.fen());
    const replay = play(still, threatUci);
    if (threat?.kind === 'mate' && !(replay && still.isCheckmate())) reasons.push('It stops their checkmate threat.');
  }
  if (!reasons.length && afterFirst.inCheck()) reasons.push(`${first.san} is check, so they have to deal with it first.`);

  const gain = material(chess, me) - material(chess, them) - startDiff;
  if (gain >= 1 && sans.length > 1) reasons.push(`After ${sans.join(' ')}, you've won ${amount(gain)}.`);
  return reasons;
}

/**
 * Did this move leave a piece (knight or more) where it can be taken? Returns { square, type } or null.
 * A piece that just captured something worth as much is not counted: that is a trade, not a hung piece.
 */
export function hangs(fenBefore, uci) {
  const chess = new Chess(fenBefore);
  const me = chess.turn();
  const m = play(chess, uci);
  if (!m || chess.isCheckmate()) return null;
  return loosePieces(chess, me).find((p) => VALUE[p.type] >= 3
    && !(p.square === m.to && m.captured && VALUE[m.captured] >= VALUE[m.piece])) ?? null;
}

/** A word of encouragement for good technique when you're ahead: trading pieces. Or null. */
export function aheadNote(fenBefore, uci) {
  const chess = new Chess(fenBefore);
  const me = chess.turn();
  const lead = material(chess, me) - material(chess, other(me));
  const m = play(chess, uci);
  if (!m || lead < 2 || !m.captured) return null;
  if (VALUE[m.captured] >= 3 && VALUE[m.captured] === VALUE[m.piece]) return `Good: you traded ${PIECE[m.piece]}s while ahead. Fewer pieces left means fewer tricks for them.`;
  return null;
}
