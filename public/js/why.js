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
export function targetsFrom(chess, square) {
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
  return { kind: 'move', text: quietText(chess, m) };
}

const near = (sq) => {
  const out = [];
  for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
    const f = sq.charCodeAt(0) + df;
    const r = Number(sq[1]) + dr;
    if ((df || dr) && f >= 97 && f <= 104 && r >= 1 && r <= 8) out.push(String.fromCharCode(f) + r);
  }
  return out;
};

/**
 * A quiet move in concrete words (what it eyes, or where it goes), so a real quiet threat and a harmless
 * quiet move read alike in the threat question. `chess` is the position after the move `m`.
 */
function quietText(chess, m) {
  const victim = other(m.color);
  const eyed = piecesOf(chess, victim).filter((p) => p.type !== 'k' && p.type !== 'p'
    && chess.attackers(p.square, m.color).includes(m.to)).sort((a, b) => VALUE[b.type] - VALUE[a.type]);
  if (eyed.length) return `${m.san}, eyeing your ${PIECE[eyed[0].type]} on ${eyed[0].square}`;
  const king = piecesOf(chess, victim).find((p) => p.type === 'k')?.square;
  if (king && near(king).some((sq) => chess.attackers(sq, m.color).includes(m.to))) return `${m.san}, eyeing the squares next to your king`;
  if (m.flags.includes('k') || m.flags.includes('q')) return `${m.san}, castling`;
  if (m.piece === 'p') return `${m.san}, pushing the ${m.to[0]}-pawn to ${m.to}`;
  return `${m.san}, bringing the ${PIECE[m.piece]} to ${m.to}`;
}

export const NO_THREAT = 'Nothing serious: you can look for your own best move';

/**
 * Is this opponent move a real threat in itself? Mate, a capture that wins material once the exchanges are
 * played out, or a move after which something of yours can be won (the moved piece attacks it, or it was
 * uncovered). Used to keep real threats out of the wrong answers.
 */
function looksDangerous(fen, m) {
  const chess = new Chess(fen);
  const victim = other(m.color);
  const looseBefore = new Set(loosePieces(chess, victim).map((p) => p.square));
  play(chess, uciOf(m));
  if (chess.isCheckmate()) return true;
  if (m.captured && VALUE[m.captured] - exchange(chess, m.to) > 0) return true;
  // a piece that can simply be taken back threatens nothing (you take it first)
  if (m.piece !== 'k' && exchange(chess, m.to) >= VALUE[m.piece] && !chess.inCheck()) return false;
  if (targetsFrom(chess, m.to).some((t) => t.type !== 'k')) return true;
  return loosePieces(chess, victim).some((p) => !looseBefore.has(p.square));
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
  // harmless moves only (no capture that wins, no attack on something they could win, no mate), and none
  // that even reads like one (an attack on a piece that can just take the attacker is still worded as an attack):
  // plausible-looking captures and checks first, then quiet moves, phrased as concretely as a quiet threat
  const moves = chess.moves({ verbose: true }).filter((m) => uciOf(m) !== threatUci && !looksDangerous(pass, m));
  const loud = moves.filter((m) => m.captured || m.san.includes('+')).sort((a, b) => (VALUE[b.captured] ?? 0) - (VALUE[a.captured] ?? 0));
  const describeAll = (ms) => ms.map((m) => describeThreat(pass, uciOf(m))).filter((d) => d && !['mate', 'attack', 'fork'].includes(d.kind) && !seen.has(d.text) && seen.add(d.text));
  const loudD = describeAll(loud).map((d) => d.text);
  const quietD = describeAll(shuffle(moves.filter((m) => !loud.includes(m)), rand)).map((d) => d.text);
  // a quiet answer gets a quiet wrong answer beside it, so the phrasing alone doesn't give it away
  const wrong = answer.kind === 'move' || answer.kind === 'wins' || answer.kind === 'mating'
    ? [...quietD.slice(0, 1), ...loudD, ...quietD.slice(1)].slice(0, 2)
    : [...loudD, ...quietD].slice(0, 2);
  if (threatUci) wrong.push(NO_THREAT);
  return { options: shuffle([answer.text, ...wrong], rand), answer: answer.text, threat: answer };
}

/** Does the side to move have a checkmate in one? */
function mateInOne(chess) {
  return chess.moves({ verbose: true }).some((m) => {
    chess.move(m);
    const mate = chess.isCheckmate();
    chess.undo();
    return mate;
  });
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
  const pass = passFen(fen);
  if (threatUci) {
    const threat = pass && describeThreat(pass, threatUci);
    const still = new Chess(afterFirst.fen());
    const replay = play(still, threatUci);
    if (threat?.kind === 'mate' && !(replay && still.isCheckmate())) reasons.push('It stops their checkmate threat.');
  } else if (pass && mateInOne(new Chess(pass)) && !mateInOne(new Chess(afterFirst.fen()))) {
    // no engine threat given (think-first was off): if you passed, would they mate at once?
    reasons.push('It stops their checkmate threat.');
  }
  if (!reasons.length && afterFirst.inCheck()) reasons.push(`${first.san} is check, so they have to deal with it first.`);

  const gain = material(chess, me) - material(chess, them) - startDiff;
  if (gain >= 1 && sans.length > 1) reasons.push(`After ${sans.join(' ')}, you've won ${amount(gain)}.`);
  return reasons;
}

const captureRank = (m) => (m.piece === 'k' ? 100 : VALUE[m.piece]);

/**
 * What the side to move wins by capturing on `square`, with both sides then trading off there with their
 * cheapest legal capture and free to stop at any point (a static exchange). Legal moves only, so a pinned
 * piece or a side in check can't take.
 */
function exchange(chess, square) {
  const caps = chess.moves({ verbose: true }).filter((m) => m.to === square && m.captured);
  if (!caps.length) return 0;
  const m = caps.reduce((a, b) => (captureRank(b) < captureRank(a) ? b : a));
  chess.move(m);
  const gain = VALUE[m.captured] - exchange(chess, square);
  chess.undo();
  return Math.max(0, gain);
}

/**
 * Can the opponent win a knight or more right after this move? Their legal captures are played out as
 * exchanges on that square; one that comes out at least two points ahead counts (a minor piece for a pawn,
 * a rook for a minor piece, anything undefended). Taking back what the move itself just captured is a
 * trade, not a loss. Returns { square, type, take: { uci, san }, gain } (the best such capture) or null.
 */
export function losesPiece(fenBefore, uci) {
  const chess = new Chess(fenBefore);
  const m = play(chess, uci);
  if (!m || chess.isGameOver()) return null;
  let best = null;
  for (const t of chess.moves({ verbose: true })) {
    if (!t.captured || VALUE[t.captured] < 3) continue;
    chess.move(t);
    let gain = VALUE[t.captured] - exchange(chess, t.to);
    chess.undo();
    if (t.to === m.to && m.captured) gain -= VALUE[m.captured];
    if (gain < 2) continue;
    if (!best || gain > best.gain || (gain === best.gain && captureRank(t) < captureRank(best.t))) best = { t, gain };
  }
  return best && { square: best.t.to, type: best.t.captured, take: { uci: best.t.from + best.t.to, san: best.t.san }, gain: best.gain };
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
