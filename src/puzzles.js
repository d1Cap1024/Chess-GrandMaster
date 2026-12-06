// Rules about which mistakes become separate puzzles.

/**
 * Beginners often leave the same piece hanging for several moves in a row, and each of those
 * moves would become a puzzle with the same answer. Only the first one is worth drilling.
 */
export const REPEAT_WINDOW = 12; // plies

/** True when `cand` ({ ply, best }) repeats an earlier kept puzzle from the same game. */
export function isRepeat(kept, cand) {
  return kept.some((k) => k.ply < cand.ply && cand.ply - k.ply <= REPEAT_WINDOW && k.best === cand.best);
}
