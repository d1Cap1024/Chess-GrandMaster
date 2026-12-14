// Pure helpers for Play with a coach: remembered settings, take-backs, the post-game review and positions
// you've blundered in before. No DOM, so they run in Node tests too.

export const MISTAKES = ['mistake', 'blunder'];

/** A position without its move counters or en passant square: piece placement, side to move, castling. */
export const positionKey = (fen) => fen.split(' ').slice(0, 3).join(' ');

/**
 * Index positions you blundered in before ([{ fenKey, played_san, puzzle_id }], as /api/play/known-positions
 * gives them) by key. With several puzzles from one position, the newest (highest id) wins.
 */
export function knownIndex(rows) {
  const index = new Map();
  for (const r of rows ?? []) {
    if (!r?.fenKey || !r.played_san) continue;
    const had = index.get(r.fenKey);
    if (!had || r.puzzle_id > had.puzzle_id) index.set(r.fenKey, r);
  }
  return index;
}

/**
 * How many plies to take back so the user is to move again with their last move undone: their move plus the
 * opponent's reply (2), just their move while the opponent is still thinking (1), or 0 when they have no
 * move to take back. `colors`: the colour of each move played so far, in order.
 */
export function takebackPlies(colors, userColor) {
  let i = colors.length - 1;
  let n = 0;
  if (i >= 0 && colors[i] !== userColor) { n++; i--; }
  return i >= 0 && colors[i] === userColor ? n + 1 : 0;
}

/**
 * Settings saved last time ({ level: elo, color, clock: { base, inc }, style, coach }) matched against what's on
 * offer now. Anything missing or no longer offered comes back null (use the default).
 */
export function restoreSettings(saved, { levels, clocks, coachCount }) {
  const out = { level: null, color: null, clock: null, style: null, coach: null };
  if (!saved || typeof saved !== 'object') return out;
  const level = levels.findIndex((l) => l.elo === saved.level);
  if (level >= 0) out.level = level;
  if (['w', 'b', 'r'].includes(saved.color)) out.color = saved.color;
  const clock = saved.clock ? clocks.findIndex((c) => c.base === saved.clock.base && c.inc === saved.clock.inc) : -1;
  if (clock >= 0) out.clock = clock;
  if (['human', 'engine'].includes(saved.style)) out.style = saved.style;
  if (Number.isInteger(saved.coach) && saved.coach >= 0 && saved.coach < coachCount) out.coach = saved.coach;
  return out;
}

/** The user's moves worth reviewing: indexes into `record` ({ color, cls, hung }) of mistakes, blunders and hung pieces. */
export function reviewTargets(record, userColor) {
  return record.flatMap((r, i) => (r.color === userColor && (MISTAKES.includes(r.cls) || r.hung) ? [i] : []));
}

/**
 * Score "find your mistakes first": `flags` (record indexes the user suspected) against the real ones.
 * Returns { found, missed, near (flagged an inaccuracy: close), extra (flagged a fine move) }, each sorted.
 */
export function scoreGuesses(flags, record, userColor) {
  const targets = reviewTargets(record, userColor);
  const flagged = [...flags].filter((i) => record[i]?.color === userColor).sort((a, b) => a - b);
  const isTarget = new Set(targets);
  return {
    found: targets.filter((i) => flagged.includes(i)),
    missed: targets.filter((i) => !flagged.includes(i)),
    near: flagged.filter((i) => !isTarget.has(i) && record[i].cls === 'inaccuracy'),
    extra: flagged.filter((i) => !isTarget.has(i) && record[i].cls !== 'inaccuracy'),
  };
}

/** "12." or "12…" for the move at `index` in a game whose first move is ply `startPly` (0 = White's first). */
export function moveLabel(index, startPly = 0) {
  const ply = startPly + index;
  return `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'}`;
}
