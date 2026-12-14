// The games list, without the DOM: day headings ("Today", "Yesterday", "Dec 9"), filters by result and
// time control. Shared by the Games page and its tests.

const midnight = (ms) => { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** "Today", "Yesterday", "Dec 9" (this year) or "Dec 9, 2025", by the calendar. `unix` in seconds. */
export function dayLabel(unix, now = Date.now()) {
  const day = midnight(unix * 1000);
  const days = Math.round((midnight(now) - day) / 86_400_000); // rounded: a DST day is 23 or 25 hours
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  const d = new Date(day);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** Games (newest first) in runs of the same day: [{ label, games }]. */
export function groupByDay(games, now = Date.now()) {
  const out = [];
  for (const g of games) {
    const label = dayLabel(g.end_time, now);
    if (out.at(-1)?.label === label) out.at(-1).games.push(g);
    else out.push({ label, games: [g] });
  }
  return out;
}

export const RESULTS = { all: 'All', win: 'Wins', loss: 'Losses', draw: 'Draws' };

/** Only the games matching `result` ('all' | 'win' | 'loss' | 'draw') and time control `tc` ('all' or e.g. 'rapid'). */
export function filterGames(games, { result = 'all', tc = 'all' } = {}) {
  return games.filter((g) => (result === 'all' || g.result === result) && (tc === 'all' || g.time_class === tc));
}

/** The time controls you play, most played first. */
export function timeClasses(games) {
  const n = new Map();
  for (const g of games) if (g.time_class) n.set(g.time_class, (n.get(g.time_class) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1]).map(([k]) => k);
}
