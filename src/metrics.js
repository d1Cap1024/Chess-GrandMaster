// One player's habits in one game, measured the same way for your games and for the rating baselines
// built from the Lichess open database: hung pieces, missed captures and mates, the clock, converting wins.
import { Chess } from 'chess.js';
import { gameAccuracy } from './evaluate.js';
import { hungMoves } from './habits.js';
import { freeCaptures } from '../public/js/principles.js';

const MATE_NEAR = 9900; // evaluations this big mean a forced mate (see scoreToCp)
const ERRORS = new Set(['mistake', 'blunder']);
export const WINNING = 85; // win% from which a position counts as won

/** Moves table rows (snake_case) or analysis moves (camelCase) → one shape. */
export function normalizeMove(m) {
  return {
    ply: m.ply, color: m.color, san: m.san, uci: m.uci,
    fenBefore: m.fenBefore ?? m.fen_before,
    classification: m.classification,
    evalBefore: m.evalBefore ?? m.eval_before,
    bestUci: m.bestUci ?? m.best_uci,
    winBefore: m.winBefore ?? m.win_before,
    accuracy: m.accuracy,
    clock: m.clock,
  };
}

/**
 * Habits of `color` in one analysed game.
 * game: { moves (all plies), result ('win' | 'draw' | 'loss' for this player), lostOnTime, baseSeconds, increment }.
 */
export function sideMetrics({ moves: all, color, result, lostOnTime = false, baseSeconds = null, increment = 0 }) {
  const moves = all.map(normalizeMove).filter((m) => m.color === color).sort((a, b) => a.ply - b.ply);
  const errors = moves.filter((m) => ERRORS.has(m.classification));
  const mine = (cp) => (color === 'w' ? cp : -cp);
  const missedCaptures = errors.filter((m) => m.bestUci && m.fenBefore
    && freeCaptures(new Chess(m.fenBefore)).some((c) => c.from + c.to === m.bestUci.slice(0, 4))).length;
  const missedMates = errors.filter((m) => m.evalBefore != null && mine(m.evalBefore) >= MATE_NEAR).length;

  // seconds per move over your first ten moves, from the clock after each move
  let openingSeconds = null;
  if (baseSeconds) {
    const spent = [];
    let prev = baseSeconds;
    for (const m of moves) {
      if (m.clock == null) { spent.length = 0; break; }
      if (Math.floor(m.ply / 2) + 1 <= 10) spent.push(Math.max(0, prev - m.clock + (increment ?? 0)));
      prev = m.clock;
    }
    if (spent.length) openingSeconds = spent.reduce((a, b) => a + b, 0) / spent.length;
  }
  return {
    moves: moves.length,
    hung: hungMoves(moves).length,
    hungPieces: hungMoves(moves).map((x) => x.piece), // 'queen', 'rook'… for the weekly story
    blunders: moves.filter((m) => m.classification === 'blunder').length,
    mistakes: moves.filter((m) => m.classification === 'mistake').length,
    openingErrors: errors.filter((m) => m.ply < 20).length, // mistakes and blunders in your first ten moves
    missedCaptures,
    missedMates,
    accuracy: moves.some((m) => m.accuracy != null) ? gameAccuracy(moves.map((m) => m.accuracy).filter((a) => a != null)) : null,
    openingSeconds,
    hadWin: moves.some((m) => m.winBefore >= WINNING),
    won: result === 'win',
    lost: result === 'loss',
    lostOnTime: result === 'loss' && lostOnTime,
  };
}

const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Averages over many player-games: the numbers a band of players (or you) can be compared on. */
export function aggregate(list) {
  const games = list.filter((g) => g.moves >= 5);
  const losses = games.filter((g) => g.lost);
  const winning = games.filter((g) => g.hadWin);
  return {
    games: games.length,
    hungPerGame: mean(games.map((g) => g.hung)),
    blundersPerGame: mean(games.map((g) => g.blunders)),
    mistakesPerGame: mean(games.map((g) => g.mistakes)),
    openingErrorsPerGame: mean(games.map((g) => g.openingErrors)),
    missedCapturesPerGame: mean(games.map((g) => g.missedCaptures)),
    missedMatesPerGame: mean(games.map((g) => g.missedMates)),
    accuracy: mean(games.map((g) => g.accuracy).filter((a) => a != null)),
    openingSeconds: mean(games.map((g) => g.openingSeconds).filter((s) => s != null)),
    timeoutShare: losses.length ? losses.filter((g) => g.lostOnTime).length / losses.length : null,
    convertRate: winning.length ? winning.filter((g) => g.won).length / winning.length : null,
    losses: losses.length,
    winningGames: winning.length,
  };
}
