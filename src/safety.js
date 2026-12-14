// "Is it safe?": positions from your own games with a move on the board. Some of those moves left a piece to
// be taken (yours or your opponents'), some were safe. Answering fast trains the check that stops hung pieces.
import { Chess } from 'chess.js';
import { losesPiece, PIECE, VALUE } from '../public/js/why.js';

const other = (c) => (c === 'w' ? 'b' : 'w');

/**
 * How the piece gets won after the move, or null when nothing can be: the capture, and why it works, so the
 * drill can teach the check (the piece that's lost often isn't the one that moved, and often is defended).
 */
export function takerOf(fenBefore, uci) {
  const lost = losesPiece(fenBefore, uci);
  if (!lost) return null;
  const chess = new Chess(fenBefore);
  const me = chess.turn();
  chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  const by = chess.get(lost.take.uci.slice(0, 2)).type;
  return {
    uci: lost.take.uci, san: lost.take.san, piece: PIECE[lost.type], square: lost.square, by: PIECE[by],
    moved: lost.square === uci.slice(2, 4),
    defended: chess.isAttacked(lost.square, me),
    cheaper: VALUE[by] < VALUE[lost.type],
  };
}

/**
 * A safe move that looks risky: the piece that moved can legally be taken, but nothing is won.
 * { piece, took } (took: what it had just captured, when taking it back is only a trade), or null.
 */
function looksRisky(fenBefore, uci) {
  const chess = new Chess(fenBefore);
  const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] ?? 'q' });
  if (m.piece === 'p' || m.piece === 'k' || !chess.moves({ verbose: true }).some((t) => t.to === m.to && t.captured)) return null;
  return { piece: PIECE[m.piece], took: m.captured && VALUE[m.captured] >= 3 ? PIECE[m.captured] : null };
}

const shuffle = (xs, rand) => {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

/**
 * A set of `n` positions, about half unsafe. Unsafe: mistakes and blunders after which a knight or more can
 * be won (by you or your opponents), with legal captures and the exchanges that follow played out. Safe: good
 * moves, preferring ones that look risky. Each: { fen, uci, san, color, side, safe, taker, risky, gameId, ply }.
 */
export function safetySet(store, username, { n = 20, rand = Math.random } = {}) {
  // a sample of good moves in an order drawn from `rand` (not SQLite's RANDOM()), so a seeded set is repeatable
  const seed = Math.floor(rand() * 1_000_000_007);
  const bad = store.all(`SELECT m.game_id, m.ply, m.san, m.uci, m.fen_before, m.color, g.user_color FROM moves m JOIN games g ON g.id = m.game_id
    WHERE g.username = ? AND m.classification IN ('mistake', 'blunder') AND m.fen_before IS NOT NULL`, username);
  const good = store.all(`SELECT m.game_id, m.ply, m.san, m.uci, m.fen_before, m.color, g.user_color FROM moves m JOIN games g ON g.id = m.game_id
    WHERE g.username = ? AND m.classification = 'good' AND m.ply >= 6 AND m.fen_before IS NOT NULL
    ORDER BY (m.rowid * 2654435761 + ?) % 4294967291, m.rowid LIMIT 600`, username, seed);
  const item = (m, safe) => ({
    fen: m.fen_before, uci: m.uci, san: m.san, color: m.color, safe, gameId: m.game_id, ply: m.ply,
    side: m.user_color ?? m.color, // the board is shown from your side in that game, whoever moved
    taker: safe ? null : takerOf(m.fen_before, m.uci),
    risky: safe ? looksRisky(m.fen_before, m.uci) : null,
  });
  const unsafe = shuffle(bad.filter((m) => losesPiece(m.fen_before, m.uci)), rand).slice(0, Math.ceil(n / 2)).map((m) => item(m, false));
  const safeMoves = good.filter((m) => !losesPiece(m.fen_before, m.uci));
  const risky = safeMoves.filter((m) => looksRisky(m.fen_before, m.uci));
  const safe = [...shuffle(risky, rand), ...shuffle(safeMoves.filter((m) => !risky.includes(m)), rand)]
    .slice(0, n - unsafe.length).map((m) => item(m, true));
  return shuffle([...unsafe, ...safe], rand);
}
