// The sparring partner's opening book: what your own opponents played against you (and which of those moves
// you then answered with a mistake), plus what players at a rating band play (from the Lichess open database).
import { Chess } from 'chess.js';
import { loadRatingOpenings } from './baselines.js';

const fen4 = (fen) => fen.split(' ').slice(0, 4).join(' ');
const PLIES = 30;
const cache = new Map(); // username -> { key, index }

/**
 * Positions from your games where your opponent was to move: fen4 -> Map(san -> { n, traps, last }).
 * `traps`: times you answered that move with a mistake or blunder. Rebuilt when your games change.
 */
export function ownBook(store, username) {
  const key = store.get('SELECT COUNT(*) AS n, MAX(analyzed_at) AS a FROM games WHERE username = ?', username);
  const cacheKey = `${key.n}:${key.a}`;
  const hit = cache.get(username);
  if (hit?.key === cacheKey) return hit.index;
  const games = store.all('SELECT id, pgn, user_color, white, black, end_time FROM games WHERE username = ?', username);
  const bad = new Set(store.all(`SELECT m.game_id || ':' || m.ply AS k FROM moves m JOIN games g ON g.id = m.game_id
    WHERE g.username = ? AND m.is_user = 1 AND m.classification IN ('mistake', 'blunder')`, username).map((r) => r.k));
  const index = new Map();
  for (const g of games) {
    const chess = new Chess();
    try { chess.loadPgn(g.pgn); } catch { continue; }
    const history = chess.history({ verbose: true }).slice(0, PLIES);
    history.forEach((m, ply) => {
      if (m.color === g.user_color) return;
      const at = index.get(fen4(m.before)) ?? new Map();
      const e = at.get(m.san) ?? { n: 0, traps: 0, last: null };
      e.n++;
      if (bad.has(`${g.id}:${ply + 1}`)) e.traps++;
      if (!e.last || g.end_time > e.last.end_time) e.last = { gameId: g.id, ply, opponent: g.user_color === 'w' ? g.black : g.white, end_time: g.end_time };
      at.set(m.san, e);
      index.set(fen4(m.before), at);
    });
  }
  cache.set(username, { key: cacheKey, index });
  return index;
}

/** Book moves for the side to move in `fen`: { own: [...], band: [...] } (either may be empty). */
export function bookMoves(store, username, fen, band = 0) {
  const k = fen4(fen);
  const own = [...(ownBook(store, username).get(k) ?? new Map())]
    .map(([san, e]) => ({ san, n: e.n, traps: e.traps, last: e.last }))
    .sort((a, b) => b.traps - a.traps || b.n - a.n);
  const tree = loadRatingOpenings()?.positions?.[k]?.[band] ?? {};
  const total = Object.values(tree).reduce((a, s) => a + s[0], 0);
  const turn = fen.split(' ')[1];
  const bandMoves = Object.entries(tree).map(([san, [n, w, d, b]]) => ({
    san, n, share: n / total, score: (turn === 'w' ? w + d / 2 : b + d / 2) / n, // how it scores for the side playing it
  }));
  return { own, band: bandMoves };
}

/** A position without move counters or en passant square (as public/js/playlog.js positionKey). */
export const positionKey = (fen) => fen.split(' ').slice(0, 3).join(' ');

/**
 * Positions from your games where you blundered (your puzzles), so the coach can warn you when one comes
 * up again in Play: [{ fenKey, played_san, puzzle_id }], newest first.
 */
export function knownPositions(store, username) {
  return store.all(`SELECT p.id, p.fen, p.played_san FROM puzzles p JOIN games g ON g.id = p.game_id
    WHERE g.username = ? AND p.played_san IS NOT NULL ORDER BY p.id DESC`, username)
    .map((r) => ({ fenKey: positionKey(r.fen), played_san: r.played_san, puzzle_id: r.id }));
}
