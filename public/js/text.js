// Wording and number helpers shared by the pages and the server (no DOM here).

/** "1 game", "3 games"; `pluralForm` for irregular words ("1 loss", "2 losses"). */
export const plural = (n, word, pluralForm = `${word}s`) => `${n} ${n === 1 ? word : pluralForm}`;

/**
 * Is the change from `before` to `now` worth an arrow? Both samples need at least `min` items (games,
 * losses…), and the change must be at least `floor` and `rel` (20%) of the old value. Anything less is noise.
 */
export function meaningfulChange(now, before, { floor = 0, rel = 0.2, nNow = Infinity, nBefore = Infinity, min = 3 } = {}) {
  if (now == null || before == null || nNow < min || nBefore < min) return false;
  const d = Math.abs(now - before);
  return d > 0 && d >= floor && d >= rel * Math.abs(before);
}
