// Compare the player's real games with the opening lines in Learn: where do they leave the line they learned?
import { OPENINGS } from '../public/js/curriculum.js';
import { pgnSans } from './openings.js';

/** How far `sans` follows `line` (number of matching plies). */
const matchLength = (sans, line) => {
  let i = 0;
  while (i < line.length && sans[i] === line[i]) i++;
  return i;
};

/**
 * For every Learn line: how many of the player's games reached it, how many followed it to the end, and
 * where the player (not the opponent) left it. Each game counts toward the line it follows longest.
 * Leaving a line you've learned only counts in games played after you first studied it: before that you
 * couldn't know it. (Without a record of when, as for lessons from before GM kept one, every game counts.)
 */
export function repertoireReport(store, username, { limit = 300 } = {}) {
  const progress = store.lessonProgress(username);
  const games = store.all(`SELECT id, pgn, user_color, end_time FROM games WHERE username = ? ORDER BY end_time DESC LIMIT ?`, username, limit);
  // when each line was first studied (ms)
  const studied = Object.fromEntries(store.all(`SELECT ref, MIN(at) AS at FROM activity
      WHERE username = ? AND kind = 'lesson' AND ref IS NOT NULL GROUP BY ref`, username).map((r) => [r.ref, r.at]));
  const stats = new Map(OPENINGS.map((l) => [l.id, { reached: 0, completed: 0, opponentLeft: 0, deviations: [] }]));
  for (const g of games) {
    const sans = pgnSans(g.pgn).slice(0, 40);
    let best = null;
    for (const line of OPENINGS) {
      if (line.side !== g.user_color) continue;
      const n = matchLength(sans, line.moves);
      if (!best || n > best.n) best = { line, n };
    }
    // the game must really enter the line: White's first move matched, or Black has answered once
    if (!best || best.n < (best.line.side === 'w' ? 2 : 1)) continue;
    const s = stats.get(best.line.id);
    s.reached++;
    const { line, n } = best;
    if (n >= line.moves.length) s.completed++;
    else if (n >= sans.length) continue; // the game ended inside the line
    else if ((n % 2 === 0) === (line.side === 'w')) {
      if (studied[line.id] != null && g.end_time * 1000 < studied[line.id]) continue; // played before you studied it
      s.deviations.push({ gameId: g.id, ply: n, played: sans[n], expected: line.moves[n] });
    } else s.opponentLeft++;
  }
  return OPENINGS.map((line) => {
    const s = stats.get(line.id);
    // the most common way the player leaves this line
    const groups = new Map();
    for (const d of s.deviations) {
      const k = `${d.ply}|${d.played}`;
      groups.set(k, { ...d, count: (groups.get(k)?.count ?? 0) + 1 });
    }
    const top = [...groups.values()].sort((a, b) => b.count - a.count)[0] ?? null;
    return {
      id: line.id, title: line.title, side: line.side, level: line.level,
      learned: !!progress[line.id]?.last_result,
      studiedAt: studied[line.id] ?? null, // ms: deviations only count from here
      reached: s.reached, completed: s.completed, opponentLeft: s.opponentLeft,
      deviated: s.deviations.length, top,
      lastDeviation: s.deviations[0] ?? null,
    };
  });
}

/** "move 3" / "move 3..." for a ply index. */
export const moveLabel = (ply) => `${Math.floor(ply / 2) + 1}${ply % 2 ? '...' : '.'}`;
