// The coach: a level for each skill, measured from your recent games against how players at each rating
// play (src/baselines.js), and a plan that trains the weakest ones first.
import { sideMetrics, aggregate } from './metrics.js';
import { weeklyStory } from './habits.js';
import { ratingFor, targetFor, loadBaselines, BANDS, bandOf } from './baselines.js';
import { meaningfulChange, plural } from '../public/js/text.js';

const pct = (x) => `${Math.round(x * 100)}%`;
const one = (x) => x.toFixed(1);

/**
 * Each skill: the metric that measures it, which way is better, how to say it, and what trains it.
 * `minEvents`: how many games (or losses, or won positions) are needed before the number means anything;
 * rare events (mates, losses on time, won positions) need more. `trendFloor`: the smallest change between
 * your last ten games and the ten before that is worth an arrow. Each training says what counts toward it
 * today: `tag` (puzzles with that tag), `theme` (Lichess puzzles with that theme), or its `kind`.
 */
export const SKILLS = [
  {
    id: 'safety', name: 'Keeping your pieces safe', metric: 'hungPerGame', better: 'lower', fmt: one,
    unit: 'pieces left hanging per game', count: 'games', minEvents: 5, trendFloor: 0.2,
    advice: 'Before every move, ask: after it, what can they take?',
    train: [{ label: 'Is it safe? (20 quick positions)', href: '#/safe', kind: 'safe', goal: 20 }],
  },
  {
    id: 'captures', name: 'Spotting free material', metric: 'missedCapturesPerGame', better: 'lower', fmt: one,
    unit: 'free captures missed per game', count: 'games', minEvents: 5, trendFloor: 0.15,
    advice: 'Every move, look at every capture you have. Is anything of theirs undefended?',
    train: [{ label: 'Your missed-capture puzzles', href: '#/train?tag=missed-capture', kind: 'puzzles', tag: 'missed-capture', goal: 5 }],
  },
  {
    id: 'mates', name: 'Finishing with mate', metric: 'missedMatesPerGame', better: 'lower', fmt: (x) => x.toFixed(2),
    unit: 'mates missed per game', count: 'games', minEvents: 20, trendFloor: 0.1,
    advice: 'When their king is short of squares, check every check.',
    train: [{ label: 'Mate puzzles', href: '#/train?theme=mateIn1', kind: 'puzzles', theme: 'mateIn1', goal: 5 }],
  },
  {
    id: 'blunders', name: 'Avoiding blunders', metric: 'blundersPerGame', better: 'lower', fmt: one,
    unit: 'blunders per game', count: 'games', minEvents: 5, trendFloor: 0.3,
    advice: 'Blunders come from not checking what changed after their last move.',
    train: [{ label: 'Puzzles from your games', href: '#/train', kind: 'puzzles', goal: 10 }],
  },
  {
    id: 'opening', name: 'The opening', metric: 'openingErrorsPerGame', better: 'lower', fmt: one,
    unit: 'mistakes in your first ten moves per game', count: 'games', minEvents: 5, trendFloor: 0.2,
    advice: 'Centre, develop, castle; and know what players at your level play against you.',
    train: [{ label: 'Opening principles game', href: '#/learn/principles', kind: 'principles', goal: 1 },
      { label: 'Your opening prep', href: '#/learn/prep', kind: 'prep', goal: 1 }],
  },
  {
    id: 'clock', name: 'Using your clock', metric: 'timeoutShare', better: 'lower', fmt: pct,
    unit: 'of your losses on time', count: 'losses', minEvents: 8, trendFloor: 0.1, timed: true,
    advice: 'Quick opening moves, a real think only when something changed.',
    train: [{ label: 'A game with your clock', href: '#/play?clock=usual', kind: 'play', goal: 1 },
      { label: 'Time-trouble drill', href: '#/train?drill=clock', kind: 'timed', goal: 5 }],
  },
  {
    id: 'converting', name: 'Winning won games', metric: 'convertRate', better: 'higher', fmt: pct,
    unit: 'of winning positions you went on to win', count: 'winningGames', minEvents: 8, trendFloor: 0.1,
    advice: 'When ahead: protect everything, trade pieces, then finish.',
    train: [{ label: 'Win a won position', href: '#/play?convert=1', kind: 'convert', goal: 1 }],
  },
];

/** Your habits in recent analysed games (the newest `limit`), measured like the baselines. */
export function recentMetrics(store, username, { limit = 20, offset = 0 } = {}) {
  const games = store.all(`SELECT id, user_color, result, result_detail, base_seconds, increment FROM games
    WHERE username = ? AND analyzed_at IS NOT NULL ORDER BY end_time DESC LIMIT ? OFFSET ?`, username, limit, offset);
  return aggregate(perGame(store, games));
}

/** Habits of each game in `games` (rows with id, user_color, result, result_detail, base_seconds, increment). */
function perGame(store, games) {
  if (!games.length) return [];
  const rows = store.all(`SELECT game_id, ply, color, san, uci, fen_before, eval_before, best_uci, win_before, accuracy,
      classification, clock FROM moves WHERE game_id IN (${games.map(() => '?').join(',')})`, ...games.map((g) => g.id));
  const byGame = new Map(games.map((g) => [g.id, []]));
  for (const r of rows) byGame.get(r.game_id).push(r);
  return games.map((g) => sideMetrics({
    moves: byGame.get(g.id), color: g.user_color, result: g.result, lostOnTime: g.result_detail === 'timeout',
    baseSeconds: g.base_seconds, increment: g.increment,
  })).filter((m) => m.moves >= 5); // like aggregate(): a game of a few moves says nothing
}

const WEEK = 7 * 86_400;
/** This week's analysed games against last week's, told as a few sentences (habits.js weeklyStory). */
export function mistakeStory(store, username, now = Math.floor(Date.now() / 1000)) {
  const week = (from, to) => perGame(store, store.all(`SELECT id, user_color, result, result_detail, base_seconds, increment FROM games
    WHERE username = ? AND analyzed_at IS NOT NULL AND end_time >= ? AND end_time < ?`, username, from, to));
  const thisWeek = week(now - WEEK, now + 1);
  const lastWeek = week(now - 2 * WEEK, now - WEEK);
  if (thisWeek.length >= 3 && lastWeek.length >= 3) {
    return { by: 'week', games: { now: thisWeek.length, before: lastWeek.length }, items: weeklyStory(thisWeek, lastWeek) };
  }
  // a quiet week: your last ten games against the ten before, so the story still says something
  const recent = perGame(store, store.all(`SELECT id, user_color, result, result_detail, base_seconds, increment FROM games
    WHERE username = ? AND analyzed_at IS NOT NULL AND end_time <= ? ORDER BY end_time DESC LIMIT 20`, username, now));
  const a = recent.slice(0, Math.ceil(recent.length / 2));
  const b = recent.slice(a.length);
  return { by: 'games', games: { now: a.length, before: b.length }, items: weeklyStory(a, b, { by: 'games' }) };
}

const COUNT_LABEL = { games: ['analysed game', 'analysed games'], losses: ['loss', 'losses'], winningGames: ['won position', 'won positions'] };

/**
 * The level a measured value supports. A clean record in a small sample (no missed mates in 20 games) is not
 * proof of a 2200 habit: it is placed as if the next game brought one, and read as "this good, or better".
 */
function levelOf(s, value, events, baselines) {
  const perfect = s.better === 'lower' ? value === 0 : value === 1;
  if (!perfect) return ratingFor(s.metric, value, s.better, baselines);
  const place = s.better === 'lower' ? 1 / (events + 1) : events / (events + 1);
  const r = ratingFor(s.metric, place, s.better, baselines);
  return r && { rating: r.rating, clamped: 'above' };
}

export const CLOCK_GAMES = 20; // losses on time: one window everywhere (skills, advice, the biggest leak)

/**
 * Losses on time in your last `limit` games, analysed or not: losing on time needs no engine, so every
 * page that talks about the clock uses this one count over the same window.
 */
export function clockRecord(store, username, limit = CLOCK_GAMES, offset = 0) {
  const r = store.get(`SELECT COUNT(*) AS games, COALESCE(SUM(result = 'loss'), 0) AS losses,
      COALESCE(SUM(result = 'loss' AND result_detail = 'timeout'), 0) AS timeouts
    FROM (SELECT result, result_detail FROM games WHERE username = ? ORDER BY end_time DESC LIMIT ? OFFSET ?)`, username, limit, offset);
  return { ...r, share: r.losses ? r.timeouts / r.losses : null, window: `your last ${plural(r.games, 'game')}` };
}

/**
 * One line instead of the same band on every skill: the band most measured skills share. `all`: every
 * measured skill is in it; rows only name a band when theirs is different.
 */
export function bandSummary(skills) {
  const measured = skills.filter((s) => s.level != null);
  if (!measured.length) return null;
  const key = (s) => `${s.clamped === 'below' ? 'below' : s.clamped === 'above' ? 'above' : 'like'}:${s.band}`;
  const counts = new Map();
  for (const s of measured) counts.set(key(s), (counts.get(key(s)) ?? 0) + 1);
  const [top, n] = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (n < 2) return null; // nothing in common: every row says its own band
  const [kind, band] = top.split(/:(.*)/s);
  const players = `players ${band.startsWith('under') || band.startsWith('below') ? 'under 800' : `at ${band}`}`;
  const all = n === measured.length;
  const what = all ? `All ${plural(n, 'measured skill')}` : `${n} of your ${measured.length} measured skills`;
  const text = kind === 'below' ? `${what} ${n === 1 ? 'is' : 'are'} still behind ${players}. Each line shows your number and the first target.`
    : kind === 'above' ? `${what} ${n === 1 ? 'is' : 'are'} like ${players}, or better.`
    : `${what} ${n === 1 ? 'is' : 'are'} like ${players}.`;
  return { key: top, kind, band, n, all, text };
}
export const bandKey = (s) => (s.level == null ? null : `${s.clamped === 'below' ? 'below' : s.clamped === 'above' ? 'above' : 'like'}:${s.band}`);

/** The time control most of your recent analysed games were played at. */
function mainTimeClass(store, username) {
  return store.get(`SELECT time_class, COUNT(*) AS n FROM (SELECT time_class FROM games WHERE username = ? AND analyzed_at IS NOT NULL
    ORDER BY end_time DESC LIMIT 20) GROUP BY time_class ORDER BY n DESC LIMIT 1`, username)?.time_class ?? null;
}

/**
 * Every skill with your number, the rating it matches, the next target and a trend (your last ten games
 * against the ten before), weakest first. `baselines` defaults to the shipped file. Skills without enough
 * games, losses or won positions yet say so (`enough: false`, `need`) instead of guessing.
 */
export function skillReport(store, username, { baselines = loadBaselines() } = {}) {
  const now = recentMetrics(store, username, { limit: 20 });
  const recent = recentMetrics(store, username, { limit: 10 });
  const before = recentMetrics(store, username, { limit: 10, offset: 10 });
  const timeClass = mainTimeClass(store, username);
  // The clock is compared with players of your own time control when the baselines have it.
  const speed = baselines?.speeds?.[timeClass] ? timeClass : (baselines?.source?.speed ?? 'rapid').split(' ')[0];
  const timedBaselines = baselines?.speeds?.[timeClass] ? { ...baselines, bands: baselines.speeds[timeClass].bands } : baselines;
  // losses on time come from every recent game (no engine needed), the same count the advice uses
  const clock = clockRecord(store, username);
  const clockNow = { timeoutShare: clock.share, losses: clock.losses };
  const clockRecent = (() => { const c = clockRecord(store, username, 10); return { timeoutShare: c.share, losses: c.losses, games: c.games }; })();
  const clockBefore = (() => { const c = clockRecord(store, username, 10, 10); return { timeoutShare: c.share, losses: c.losses, games: c.games }; })();
  const skills = SKILLS.map((s) => {
    const src = s.id === 'clock' ? { now: clockNow, recent: clockRecent, before: clockBefore } : { now, recent, before };
    const value = src.now[s.metric];
    const events = src.now[s.count] ?? 0;
    const enough = value != null && events >= s.minEvents;
    const base = s.timed ? timedBaselines : baselines;
    const level = enough ? levelOf(s, value, events, base) : null;
    const target = level ? targetFor(s.metric, level.clamped === 'below' ? 0 : level.rating, base, { value, better: s.better }) : null;
    const r = src.recent[s.metric];
    const b = src.before.games >= 5 ? src.before[s.metric] : null;
    const moved = meaningfulChange(r, b, { floor: s.trendFloor, nNow: src.recent[s.count] ?? 0, nBefore: src.before[s.count] ?? 0 });
    const trend = !moved || !enough ? null : (s.better === 'lower') === (r < b) ? 'better' : 'worse';
    const [one, many] = COUNT_LABEL[s.count];
    return {
      id: s.id, name: s.name, unit: s.unit, advice: s.advice, train: s.train, better: s.better,
      value, display: value == null ? null : s.fmt(value), events, enough,
      // which games the number comes from: the clock counts every recent game, the rest analysed ones
      window: s.id === 'clock' ? clock.window : `your last ${plural(now.games, 'analysed game')}`,
      record: s.id === 'clock' ? { timeouts: clock.timeouts, losses: clock.losses, games: clock.games } : undefined,
      // not enough yet: "3 of 8 losses so far"
      need: enough ? null : { have: events, of: s.minEvents, what: s.minEvents === 1 ? one : many },
      level: level?.rating ?? null, clamped: level?.clamped ?? null, gap: level?.gap ?? null,
      band: level ? (level.clamped === 'below' ? 'below 800' : BANDS[Math.max(0, bandOf(level.rating))]?.label) : null,
      comparedWith: s.timed && timeClass && timeClass !== speed ? `${speed} players` : null,
      target: target ? { value: target.value, display: s.fmt(target.value), band: target.band, rating: target.rating } : null,
      trend,
    };
  });
  // weakest first; behind the lowest band, the furthest behind first (a beginner is behind on everything,
  // and the biggest gap is the one to work on); "this good, or better" says little about a weakness: last
  const measured = skills.filter((s) => s.level != null);
  const weakest = (a, b) => a.level - b.level || (b.gap ?? 0) - (a.gap ?? 0);
  const order = [...measured.filter((s) => s.clamped !== 'above').sort(weakest), ...measured.filter((s) => s.clamped === 'above').sort(weakest)];
  const levels = measured.map((s) => s.level).sort((a, b) => a - b);
  return {
    games: now.games,
    timeClass,
    baselines: baselines ? { source: baselines.source, generatedAt: baselines.generatedAt } : null,
    // your habits overall, as a rating band: the median skill
    overall: levels.length ? levels[Math.floor((levels.length - 1) / 2)] : null,
    skills: [...order, ...skills.filter((s) => s.level == null)],
    focus: order.slice(0, 2).map((s) => s.id),
    summary: bandSummary(skills),
    clock,
  };
}

/** The band index your habits match overall (for opening stats and the sparring partner), default the lowest. */
export function habitBand(report) {
  return report?.overall != null ? Math.max(0, bandOf(report.overall)) : 0;
}
