// Browser copy of the server's scoring model (src/evaluate.js).
export function winPercent(cp) {
  if (cp == null) return null;
  if (Math.abs(cp) >= 9900) return cp > 0 ? 100 : 0;
  const c = Math.max(-1000, Math.min(1000, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

export function classify(drop) {
  if (drop >= 15) return 'blunder';
  if (drop >= 10) return 'mistake';
  if (drop >= 5) return 'inaccuracy';
  return 'good';
}

/** Score {cp}|{mate} from side-to-move POV -> White-POV centipawns. */
export function whiteCp(score, sideToMove) {
  const sign = sideToMove === 'w' ? 1 : -1;
  if (score.mate != null) {
    if (score.mate === 0) return sideToMove === 'w' ? -10000 : 10000;
    return sign * Math.sign(score.mate) * (10000 - Math.min(Math.abs(score.mate), 100));
  }
  return sign * score.cp;
}
