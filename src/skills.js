// The coach: a level for each skill, measured from your recent games against how players at each rating
// play (src/baselines.js), and a plan that trains the weakest ones first.
import { sideMetrics, aggregate } from './metrics.js';
import { ratingFor, targetFor, loadBaselines, BANDS, bandOf } from './baselines.js';

const pct = (x) => `${Math.round(x * 100)}%`;
const one = (x) => x.toFixed(1);

/**
 * Each skill: the metric that measures it, which way is better, how to say it, and what trains it.
 * `minEvents`: how many games (or losses, or won positions) are needed before the number means anything.
 */
export const SKILLS = [
  {
    id: 'safety', name: 'Keeping your pieces safe', metric: 'hungPerGame', better: 'lower', fmt: one,
    unit: 'pieces left hanging per game', count: 'games', minEvents: 5,
    advice: 'Before every move, ask: after it, what can they take?',
    train: [{ label: 'Is it safe? (20 quick positions)', href: '#/safe', kind: 'safe', goal: 20 }],
  },
  {
    id: 'captures', name: 'Spotting free material', metric: 'missedCapturesPerGame', better: 'lower', fmt: one,
    unit: 'free captures missed per game', count: 'games', minEvents: 5,
    advice: 'Every move, look at every capture you have. Is anything of theirs undefended?',
    train: [{ label: 'Your missed-capture puzzles', href: '#/train?tag=missed-capture', kind: 'puzzles', goal: 5 }],
  },
  {
    id: 'mates', name: 'Finishing with mate', metric: 'missedMatesPerGame', better: 'lower', fmt: (x) => x.toFixed(2),
    unit: 'mates missed per game', count: 'games', minEvents: 5,
    advice: 'When their king is short of squares, check every check.',
    train: [{ label: 'Mate puzzles', href: '#/train?theme=mateIn1', kind: 'puzzles', goal: 5 }],
  },
  {
    id: 'blunders', name: 'Avoiding blunders', metric: 'blundersPerGame', better: 'lower', fmt: one,
    unit: 'blunders per game', count: 'games', minEvents: 5,
    advice: 'Blunders come from not checking what changed after their last move.',
    train: [{ label: 'Puzzles from your games', href: '#/train', kind: 'puzzles', goal: 10 }],
  },
  {
    id: 'opening', name: 'The opening', metric: 'openingErrorsPerGame', better: 'lower', fmt: one,
    unit: 'mistakes in your first ten moves per game', count: 'games', minEvents: 5,
    advice: 'Centre, develop, castle; and know what players at your level play against you.',
    train: [{ label: 'Opening principles game', href: '#/learn/principles', kind: 'lesson', goal: 1 },
      { label: 'Your opening prep', href: '#/learn/prep', kind: 'lesson', goal: 1 }],
  },
  {
    id: 'clock', name: 'Using your clock', metric: 'timeoutShare', better: 'lower', fmt: pct,
    unit: 'of your losses on time', count: 'losses', minEvents: 3,
    advice: 'Quick opening moves, a real think only when something changed.',
    train: [{ label: 'A game with your clock', href: '#/play?clock=usual', kind: 'play', goal: 1 },
      { label: 'Time-trouble drill', href: '#/train?drill=clock', kind: 'timed', goal: 5 }],
  },
  {
    id: 'converting', name: 'Winning won games', metric: 'convertRate', better: 'higher', fmt: pct,
    unit: 'of winning positions you went on to win', count: 'winningGames', minEvents: 3,
    advice: 'When ahead: protect everything, trade pieces, then finish.',
    train: [{ label: 'Win a won position', href: '#/play?convert=1', kind: 'convert', goal: 1 }],
  },
];

/** Your habits in recent analysed games (the newest `limit`), measured like the baselines. */
export function recentMetrics(store, username, { limit = 20, offset = 0 } = {}) {
  const games = store.all(`SELECT id, user_color, result, result_detail, base_seconds, increment FROM games
    WHERE username = ? AND analyzed_at IS NOT NULL ORDER BY end_time DESC LIMIT ? OFFSET ?`, username, limit, offset);
  if (!games.length) return aggregate([]);
  const rows = store.all(`SELECT game_id, ply, color, san, uci, fen_before, eval_before, best_uci, win_before, accuracy,
      classification, clock FROM moves WHERE game_id IN (${games.map(() => '?').join(',')})`, ...games.map((g) => g.id));
  const byGame = new Map(games.map((g) => [g.id, []]));
  for (const r of rows) byGame.get(r.game_id).push(r);
  return aggregate(games.map((g) => sideMetrics({
    moves: byGame.get(g.id), color: g.user_color, result: g.result, lostOnTime: g.result_detail === 'timeout',
    baseSeconds: g.base_seconds, increment: g.increment,
  })));
}

/**
 * Every skill with your number, the rating it matches, the next target and a trend (your last ten games
 * against the ten before), weakest first. `baselines` defaults to the shipped file.
 */
export function skillReport(store, username, { baselines = loadBaselines() } = {}) {
  const now = recentMetrics(store, username, { limit: 20 });
  const recent = recentMetrics(store, username, { limit: 10 });
  const before = recentMetrics(store, username, { limit: 10, offset: 10 });
  const skills = SKILLS.map((s) => {
    const value = now[s.metric];
    const events = now[s.count];
    const enough = value != null && events >= s.minEvents;
    const level = enough ? ratingFor(s.metric, value, s.better, baselines) : null;
    const target = level ? targetFor(s.metric, level.clamped === 'below' ? 0 : level.rating, baselines, { value, better: s.better }) : null;
    const r = recent[s.metric];
    const b = before.games >= 5 ? before[s.metric] : null;
    const trend = r == null || b == null || r === b ? null : (s.better === 'lower') === (r < b) ? 'better' : 'worse';
    return {
      id: s.id, name: s.name, unit: s.unit, advice: s.advice, train: s.train, better: s.better,
      value, display: value == null ? null : s.fmt(value), events, enough,
      level: level?.rating ?? null, clamped: level?.clamped ?? null,
      band: level ? BANDS[Math.max(0, bandOf(level.rating))]?.label : null,
      target: target ? { value: target.value, display: s.fmt(target.value), band: target.band, rating: target.rating } : null,
      trend,
    };
  });
  const measured = skills.filter((s) => s.level != null);
  const order = [...measured].sort((a, b) => a.level - b.level);
  const levels = measured.map((s) => s.level).sort((a, b) => a - b);
  return {
    games: now.games,
    baselines: baselines ? { source: baselines.source, generatedAt: baselines.generatedAt } : null,
    // your habits overall, as a rating band: the median skill
    overall: levels.length ? levels[Math.floor((levels.length - 1) / 2)] : null,
    skills: [...order, ...skills.filter((s) => s.level == null)],
    focus: order.slice(0, 2).map((s) => s.id),
  };
}

/** The band index your habits match overall (for opening stats and the sparring partner), default the lowest. */
export function habitBand(report) {
  return report?.overall != null ? Math.max(0, bandOf(report.overall)) : 0;
}
