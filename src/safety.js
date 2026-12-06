// "Is it safe?": positions from your own games with a move on the board. Some of those moves left a piece to
// be taken (yours or your opponents'), some were safe. Answering fast trains the check that stops hung pieces.
import { Chess } from 'chess.js';
import { hangs, loosePieces, PIECE, VALUE } from '../public/js/why.js';

const other = (c) => (c === 'w' ? 'b' : 'w');

/** How the hung piece gets taken: the cheapest capture of it after the move. */
export function takerOf(fenBefore, uci) {
  const chess = new Chess(fenBefore);
  const piece = hangs(fenBefore, uci);
  if (!piece) return null;
  chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? 'q' });
  const takes = chess.moves({ verbose: true }).filter((m) => m.to === piece.square && m.captured)
    .sort((a, b) => VALUE[a.piece] - VALUE[b.piece]);
  return takes[0] ? { uci: takes[0].from + takes[0].to, san: takes[0].san, piece: PIECE[piece.type], square: piece.square } : null;
}

/** A safe move that looks risky: it goes where the opponent attacks, but nothing can be won. */
function looksRisky(fenBefore, uci) {
  const chess = new Chess(fenBefore);
  const me = chess.turn();
  const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? 'q' });
  return m.piece !== 'p' && m.piece !== 'k' && chess.isAttacked(m.to, other(me)) && !loosePieces(chess, me).length;
}

const shuffle = (xs, rand) => {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

/**
 * A set of `n` positions, about half unsafe. Unsafe: mistakes and blunders that hung a piece (by you or your
 * opponents). Safe: good moves, preferring ones that look risky. Each: { fen, uci, san, color, safe, taker, gameId, ply }.
 */
export function safetySet(store, username, { n = 20, rand = Math.random } = {}) {
  const bad = store.all(`SELECT m.game_id, m.ply, m.san, m.uci, m.fen_before, m.color FROM moves m JOIN games g ON g.id = m.game_id
    WHERE g.username = ? AND m.classification IN ('mistake', 'blunder') AND m.fen_before IS NOT NULL`, username);
  const good = store.all(`SELECT m.game_id, m.ply, m.san, m.uci, m.fen_before, m.color FROM moves m JOIN games g ON g.id = m.game_id
    WHERE g.username = ? AND m.classification = 'good' AND m.ply >= 6 AND m.fen_before IS NOT NULL
    ORDER BY RANDOM() LIMIT 600`, username);
  const item = (m, safe) => ({
    fen: m.fen_before, uci: m.uci, san: m.san, color: m.color, safe, gameId: m.game_id, ply: m.ply,
    taker: safe ? null : takerOf(m.fen_before, m.uci),
  });
  const unsafe = shuffle(bad.filter((m) => hangs(m.fen_before, m.uci)), rand).slice(0, Math.ceil(n / 2)).map((m) => item(m, false));
  const safeMoves = good.filter((m) => !hangs(m.fen_before, m.uci));
  const risky = safeMoves.filter((m) => looksRisky(m.fen_before, m.uci));
  const safe = [...shuffle(risky, rand), ...shuffle(safeMoves.filter((m) => !risky.includes(m)), rand)]
    .slice(0, n - unsafe.length).map((m) => item(m, true));
  return shuffle([...unsafe, ...safe], rand);
}
