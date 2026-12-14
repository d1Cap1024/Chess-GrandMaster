// The habit that decides most games below 1500: not leaving pieces where they can be taken.
// Counted from your analysed games, so you can see whether training reaches your real games.
import { hangs, PIECE } from '../public/js/why.js';
import { meaningfulChange, plural } from '../public/js/text.js';

const WEEK = 7 * 86_400; // seconds, like games.end_time

/**
 * Pieces you left hanging in each analysed game since `since` (seconds): the moves the engine called a
 * mistake or blunder that left a knight, bishop, rook or queen to be taken.
 */
export function hungPieces(store, username, since = 0) {
  const games = store.all(`SELECT id, end_time FROM games WHERE username = ? AND analyzed_at IS NOT NULL AND end_time >= ?
    ORDER BY end_time`, username, since);
  const moves = store.all(`SELECT m.game_id, m.ply, m.san, m.uci, m.fen_before, m.classification FROM moves m JOIN games g ON g.id = m.game_id
    WHERE g.username = ? AND g.analyzed_at IS NOT NULL AND g.end_time >= ? AND m.is_user = 1
      AND m.classification IN ('mistake', 'blunder') ORDER BY m.game_id, m.ply`, username, since);
  const byGame = new Map(games.map((g) => [g.id, { id: g.id, end_time: g.end_time, moves: [] }]));
  for (const m of moves) byGame.get(m.game_id)?.moves.push(m);
  return [...byGame.values()].map((g) => ({ id: g.id, end_time: g.end_time, hung: hungMoves(g.moves) }));
}

/**
 * The hung pieces among one player's moves in one game, in ply order: mistakes and blunders that left a
 * knight or more to be taken. Moves: { ply, san, uci, fen_before | fenBefore, classification }.
 * The same piece left hanging two moves running counts once.
 */
export function hungMoves(moves) {
  const hung = [];
  for (const m of moves) {
    if (m.classification !== 'mistake' && m.classification !== 'blunder') continue;
    const fen = m.fen_before ?? m.fenBefore;
    const piece = fen && m.uci ? hangs(fen, m.uci) : null;
    if (piece && !(hung.at(-1)?.square === piece.square && hung.at(-1).ply === m.ply - 2)) {
      hung.push({ ply: m.ply, san: m.san, piece: PIECE[piece.type], square: piece.square });
    }
  }
  return hung;
}

const perGame = (gs) => (gs.length ? gs.reduce((a, g) => a + g.hung.length, 0) / gs.length : null);

/** This week, last week, a weekly trend (oldest first) and the latest examples. */
export function hungReport(store, username, { now = Math.floor(Date.now() / 1000), weeks = 8 } = {}) {
  const games = hungPieces(store, username, now - weeks * WEEK);
  const inWeek = (k) => games.filter((g) => g.end_time >= now - (k + 1) * WEEK && g.end_time < now - k * WEEK);
  const trend = [];
  for (let k = weeks - 1; k >= 0; k--) {
    const gs = inWeek(k);
    trend.push({ end: now - k * WEEK, games: gs.length, hung: gs.reduce((a, g) => a + g.hung.length, 0), perGame: perGame(gs) });
  }
  const latest = games.flatMap((g) => g.hung.map((x) => ({ ...x, gameId: g.id, end_time: g.end_time }))).reverse().slice(0, 5);
  return { thisWeek: trend.at(-1), lastWeek: trend.at(-2), trend, latest, games: games.length };
}

const ERRORS = ['mistake', 'blunder'];

/**
 * Compare the moves you flagged in your own game with the engine's mistakes and blunders (your moves only).
 * A flag one move away (the move before or after) counts as found, as "near".
 * `moves`: rows of the game's moves; `picks`: plies you flagged.
 */
export function gradeSelfReview(moves, picks) {
  const mine = new Map(moves.filter((m) => m.is_user).map((m) => [m.ply, m]));
  const flagged = [...new Set(picks.map(Number))].filter((p) => mine.has(p)).sort((a, b) => a - b);
  const errors = [...mine.values()].filter((m) => ERRORS.includes(m.classification)).map((m) => m.ply);
  const found = errors.filter((e) => flagged.includes(e));
  const near = errors.filter((e) => !found.includes(e) && flagged.some((p) => Math.abs(p - e) === 2 && !errors.includes(p)));
  const used = new Set([...found, ...near.flatMap((e) => flagged.filter((p) => Math.abs(p - e) === 2))]);
  const extra = flagged.filter((p) => !used.has(p)).map((p) => ({ ply: p, san: mine.get(p).san, classification: mine.get(p).classification }));
  return {
    picks: flagged,
    errors,
    found,
    near,
    missed: errors.filter((e) => !found.includes(e) && !near.includes(e)),
    extra,
    score: { found: found.length + near.length, total: errors.length },
  };
}

/**
 * The week's story in a few lines: what changed in your games this week against last week, from each
 * game's habits (metrics.js sideMetrics: hungPieces, missedCaptures, blunders, missedMates, lost, lostOnTime).
 * Only real changes are told: three games (or losses) a week at least, and a change of 20% or more
 * (meaningfulChange). Biggest change first, at most `max`. Each: { id, text, better }.
 */
export function weeklyStory(now, before, { max = 3, by = 'week' } = {}) {
  const items = [];
  const n = now.length;
  const m = before.length;
  // by 'week': this week against last; by 'games': your last n games against the m before them
  const weekly = by === 'week';
  const inNow = weekly ? ` this week${n !== m ? ` (${plural(n, 'game')})` : ''}` : ` in your last ${plural(n, 'game')}`;
  const inBefore = weekly ? (n !== m ? ` in ${plural(m, 'game')}` : '') : ` in the ${m} before`;
  const count = (gs, f) => gs.reduce((a, g) => a + f(g), 0);
  const add = (id, a, b, opts, text) => {
    if (!meaningfulChange(a, b, { nNow: n, nBefore: m, ...opts })) return;
    items.push({ id, text: text(a < b), better: a < b, size: Math.abs(a - b) / Math.max(a, b) });
  };
  // pieces left hanging, by piece: counted in games, compared per game (weeks have different numbers of games)
  for (const [id, label, pieces] of [['queen', 'your queen', ['queen']], ['rook', 'a rook', ['rook']], ['minor', 'a knight or bishop', ['knight', 'bishop']]]) {
    const c = (gs) => count(gs, (g) => (g.hungPieces ?? []).filter((p) => pieces.includes(p)).length);
    const a = c(now);
    const b = c(before);
    add(`hung-${id}`, a / Math.max(n, 1), b / Math.max(m, 1), { floor: 0.15 },
      (down) => `You left ${label} hanging ${a}×${inNow}, ${down ? 'down' : 'up'} from ${b}×${inBefore}`);
  }
  const per = (gs, k) => (gs.length ? count(gs, (g) => g[k] ?? 0) / gs.length : null);
  const one = (x) => x.toFixed(1);
  for (const [k, label, floor] of [['missedCaptures', 'Free captures missed', 0.2], ['blunders', 'Blunders', 0.3], ['missedMates', 'Mates missed', 0.1]]) {
    const a = per(now, k);
    const b = per(before, k);
    add(k, a, b, { floor }, () => `${label}: ${one(b)} → ${one(a)} per game`);
  }
  const losses = (gs) => gs.filter((g) => g.lost);
  const ln = losses(now);
  const lb = losses(before);
  const share = (ls) => (ls.length ? ls.filter((g) => g.lostOnTime).length / ls.length : null);
  if (meaningfulChange(share(ln), share(lb), { floor: 0.15, nNow: ln.length, nBefore: lb.length })) {
    const a = share(ln);
    const b = share(lb);
    items.push({ id: 'timeouts', better: a < b, size: Math.abs(a - b) / Math.max(a, b),
      text: `Losses on time: ${ln.filter((g) => g.lostOnTime).length} of ${plural(ln.length, 'loss', 'losses')}${weekly ? ' this week' : inNow}, against ${lb.filter((g) => g.lostOnTime).length} of ${lb.length}${weekly ? ' last week' : inBefore}` });
  }
  return items.sort((x, y) => y.size - x.size).slice(0, max).map(({ id, text, better }) => ({ id, text, better }));
}
