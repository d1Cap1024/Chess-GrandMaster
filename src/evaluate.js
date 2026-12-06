// Pure scoring helpers. Evaluations are always from White's point of view.
// A score is { cp } or { mate } (mate in N plies-to-move; negative = Black mates).

const MATE_CP = 10000;

/** Collapse a score into a single centipawn number (mates become ±10000-ish). */
export function scoreToCp(score) {
  if (score == null) return null;
  if (score.mate != null) {
    if (score.mate === 0) return 0;
    const sign = score.mate > 0 ? 1 : -1;
    return sign * (MATE_CP - Math.min(Math.abs(score.mate), 100));
  }
  return score.cp;
}

/** White's winning chances, 0..100 (Lichess model). */
export function winPercent(cp) {
  if (cp == null) return null;
  if (Math.abs(cp) >= MATE_CP - 100) return cp > 0 ? 100 : 0;
  const clamped = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * clamped)) - 1);
}

/** Win% from the mover's perspective. */
export function moverWin(cp, color) {
  const w = winPercent(cp);
  return color === 'w' ? w : 100 - w;
}

/** Accuracy of a single move from the mover's win% before/after (Lichess formula). */
export function moveAccuracy(winBefore, winAfter) {
  const drop = Math.max(0, winBefore - winAfter);
  const acc = 103.1668 * Math.exp(-0.04354 * drop) - 3.1669;
  return Math.max(0, Math.min(100, acc));
}

/** Game accuracy: blend of arithmetic and harmonic means so blunders weigh more. */
export function gameAccuracy(moveAccuracies) {
  if (moveAccuracies.length === 0) return null;
  const mean = moveAccuracies.reduce((a, b) => a + b, 0) / moveAccuracies.length;
  const harmonic =
    moveAccuracies.length / moveAccuracies.reduce((a, b) => a + 1 / Math.max(b, 1), 0);
  return (mean + harmonic) / 2;
}

/** Classify a move by how much winning chance (0..100 scale) the mover gave away. */
export function classify(winDrop) {
  if (winDrop >= 15) return 'blunder';
  if (winDrop >= 10) return 'mistake';
  if (winDrop >= 5) return 'inaccuracy';
  return 'good';
}

const PIECE_VALUES = { q: 9, r: 5, b: 3, n: 3 };

/** Count non-pawn, non-king pieces on the board from a FEN. */
export function majorMinorCount(fen) {
  const board = fen.split(' ')[0];
  let n = 0;
  for (const ch of board) if (PIECE_VALUES[ch.toLowerCase()]) n++;
  return n;
}

/** Rough game phase of the position a move is played from. */
export function phaseOf(fen, ply) {
  if (majorMinorCount(fen) <= 6) return 'endgame';
  if (ply < 20) return 'opening';
  return 'middlegame';
}

/** Bucket a player's remaining clock into a pressure label. */
export function clockBucket(secondsLeft, baseSeconds) {
  if (secondsLeft == null || !baseSeconds) return null;
  const frac = secondsLeft / baseSeconds;
  if (secondsLeft < 20 || frac < 0.1) return 'time-trouble';
  if (frac < 0.33) return 'low';
  return 'comfortable';
}
