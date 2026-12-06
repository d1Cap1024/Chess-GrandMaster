// Where the time went in a game: per-phase averages, the longest thinks, and what to change.
// Pure, so it runs in the browser (Play) and in Node (tests).

export const fmtClock = (s) => `${Math.floor(Math.max(0, s) / 60)}:${String(Math.floor(Math.max(0, s) % 60)).padStart(2, '0')}`;

/** A sensible average per move for a time control: the base spread over 40 moves, plus the increment. */
export const targetPerMove = (base, inc = 0) => base / 40 + inc;

const GROUPS = [
  { label: 'Moves 1–10', from: 1, to: 10 },
  { label: 'Moves 11–25', from: 11, to: 25 },
  { label: 'Moves 26+', from: 26, to: Infinity },
];

/**
 * `moves`: your moves in order, as [{ moveNo, san, seconds }]. `base`/`inc`: the clock in seconds.
 * `flagged`: you lost on time. Returns { used, moves, perMove, target, groups, longest, advice }.
 */
export function clockSummary(moves, { base, inc = 0, flagged = false } = {}) {
  const used = moves.reduce((a, m) => a + m.seconds, 0);
  const target = targetPerMove(base, inc);
  const groups = GROUPS.map((g) => {
    const ms = moves.filter((m) => m.moveNo >= g.from && m.moveNo <= g.to);
    return { label: g.label, moves: ms.length, avg: ms.length ? ms.reduce((a, m) => a + m.seconds, 0) / ms.length : null };
  }).filter((g) => g.moves);
  const longest = [...moves].sort((a, b) => b.seconds - a.seconds).slice(0, 3).filter((m) => m.seconds >= Math.max(10, target * 2));
  const advice = [];
  const opening = groups.find((g) => g.label === 'Moves 1–10');
  if (opening && opening.avg > Math.max(5, target * 0.6)) {
    advice.push(`Your first ten moves took ${Math.round(opening.avg)}s each. Aim for under ${Math.round(Math.max(5, target * 0.6))}s: centre, develop, castle, and save the time for later.`);
  }
  if (longest.length && longest[0].seconds > target * 4) {
    advice.push(`${longest[0].moveNo}. ${longest[0].san} took ${fmtClock(longest[0].seconds)}. When one move takes that long, pick the safest good move you've found and play it.`);
  }
  if (flagged) advice.push('You lost on time. With under a minute left, play safe, quick moves: protect your pieces and keep your king covered.');
  else if (!advice.length) advice.push('Good pace. Keep checking what they can take before every move; it only takes a couple of seconds.');
  return { used, moves: moves.length, perMove: moves.length ? used / moves.length : null, target, groups, longest, advice };
}
