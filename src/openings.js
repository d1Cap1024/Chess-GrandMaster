// An opening tree built from the player's own games: what they play, how it scores, where they go wrong.

const OPENING_PLIES = 20;
const sanCache = new Map();

/** Extract the SAN move list from a PGN without replaying it. */
export function pgnSans(pgn) {
  const body = pgn
    .replace(/\[[^\]]*\]\s*/g, '') // headers
    .replace(/\{[^}]*\}/g, ' ') // comments
    .replace(/\([^)]*\)/g, ' ') // variations
    .replace(/\$\d+/g, ' ');
  return body
    .split(/\s+/)
    .filter((t) => t && !/^\d+\.+$/.test(t) && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t))
    .map((t) => t.replace(/^\d+\.+/, ''))
    .filter(Boolean);
}

function sansFor(game) {
  let s = sanCache.get(game.id);
  if (!s) { s = pgnSans(game.pgn).slice(0, OPENING_PLIES); sanCache.set(game.id, s); }
  return s;
}

/**
 * Children of the position reached by `line` (array of SAN) in games where the player had `color`.
 * Each child: { san, games, wins, draws, losses, score, errors (= blunders + mistakes), blunders, mistakes, errorGames: [{id, ply, played, best}] }.
 */
export function openingNode(store, username, color, line) {
  const games = store.all(`SELECT id, pgn, result, end_time FROM games WHERE username = ? AND user_color = ?`,
    username, color);
  const ply = line.length;
  const children = new Map();
  let reached = 0;
  for (const g of games) {
    const sans = sansFor(g);
    if (sans.length <= ply || line.some((m, i) => sans[i] !== m)) continue;
    reached++;
    const san = sans[ply];
    let c = children.get(san);
    if (!c) { c = { san, games: 0, wins: 0, draws: 0, losses: 0, gameIds: [] }; children.set(san, c); }
    c.games++;
    c[g.result === 'win' ? 'wins' : g.result === 'draw' ? 'draws' : 'losses']++;
    c.gameIds.push(g.id);
  }

  // Mistakes and blunders the player made at this exact node (inaccuracies here are mostly engine noise).
  const userToMove = (ply % 2 === 0) === (color === 'w');
  const errorRows = userToMove && reached
    ? store.all(`SELECT m.game_id, m.san, m.best_san, m.classification, m.win_drop FROM moves m
        JOIN games g ON g.id = m.game_id
        WHERE g.username = ? AND g.user_color = ? AND m.ply = ? AND m.classification IN ('mistake','blunder')`,
        username, color, ply)
    : [];
  const errorsByGame = new Map(errorRows.map((r) => [r.game_id, r]));

  const out = [...children.values()].map((c) => {
    const errs = c.gameIds.map((id) => errorsByGame.get(id)).filter(Boolean);
    return {
      san: c.san, games: c.games, wins: c.wins, draws: c.draws, losses: c.losses,
      score: (c.wins + c.draws / 2) / c.games,
      errors: errs.length,
      blunders: errs.filter((e) => e.classification === 'blunder').length,
      mistakes: errs.filter((e) => e.classification === 'mistake').length,
      betterMoves: [...new Set(errs.map((e) => e.best_san).filter(Boolean))],
      worstClassification: errs.some((e) => e.classification === 'blunder') ? 'blunder'
        : errs.length ? 'mistake' : null,
    };
  });
  out.sort((a, b) => b.games - a.games);
  return { reached, userToMove, children: out };
}
