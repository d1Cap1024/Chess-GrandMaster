// The Today page: a short daily routine, the streak that keeps you coming back, a look at your last
// game, and (when several people share GM) how everyone's week is going. Days are local to the server.
import { OPENINGS, levelFor } from '../public/js/curriculum.js';
import { hungReport } from './habits.js';
import { skillReport, mistakeStory } from './skills.js';
import { inbox } from './social.js';
import { studentHomework } from './coach.js';
import { TAG_THEMES } from './publicPuzzles.js';

/** A day's routine. Small on purpose: ten minutes every day beats an hour once a week. */
export const GOALS = { puzzles: 10, timed: 5, lessons: 1 };

const DAY_MS = 86_400_000;

export function dayKey(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function startOfDay(ms) {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
const previousDay = (ms) => { const d = new Date(ms); d.setDate(d.getDate() - 1); return d.getTime(); };

/** Times (ms) of every bit of training since `since`: puzzles of either kind, lessons, coached games. */
function trainingTimes(store, username, since) {
  return store.all(`SELECT a.at FROM attempts a JOIN puzzles p ON p.id = a.puzzle_id JOIN games g ON g.id = p.game_id
      WHERE g.username = ? AND a.at >= ?
    UNION ALL SELECT at FROM public_attempts WHERE username = ? AND at >= ?
    UNION ALL SELECT at FROM activity WHERE username = ? AND at >= ?
    UNION ALL SELECT at FROM drill_attempts WHERE username = ? AND at >= ?`, username, since, username, since, username, since, username, since)
    .map((r) => r.at);
}

/** When the player first trained with GM (ms), or null. */
export function firstTraining(store, username) {
  const r = store.get(`SELECT MIN(at) AS at FROM (
      SELECT MIN(a.at) AS at FROM attempts a JOIN puzzles p ON p.id = a.puzzle_id JOIN games g ON g.id = p.game_id WHERE g.username = ?
      UNION ALL SELECT MIN(at) FROM public_attempts WHERE username = ?
      UNION ALL SELECT MIN(at) FROM activity WHERE username = ?
      UNION ALL SELECT MIN(at) FROM drill_attempts WHERE username = ?)`, username, username, username, username);
  return r?.at ?? null;
}

/**
 * Days in a row with some training. Today counts once you've done something; until then a streak
 * that ran through yesterday is still alive.
 */
export function streak(store, username, now = Date.now()) {
  const days = new Set(trainingTimes(store, username, startOfDay(now) - 400 * DAY_MS).map(dayKey));
  const today = days.has(dayKey(now));
  let current = 0;
  for (let t = today ? now : previousDay(now); days.has(dayKey(t)); t = previousDay(t)) current++;
  let best = 0;
  let run = 0;
  let prev = null;
  for (const k of [...days].sort()) {
    const d = new Date(`${k}T12:00:00`);
    run = prev && dayKey(previousDay(d.getTime())) === prev ? run + 1 : 1;
    best = Math.max(best, run);
    prev = k;
  }
  const recent = [];
  for (let i = 13, t = now; i >= 0; i--, t = previousDay(t)) recent[i] = { day: dayKey(t), active: days.has(dayKey(t)) };
  return { current, best, today, recent };
}

/**
 * What the player has done today, against GOALS. Besides the totals: puzzles by tag (`byTag`: your own
 * puzzles with that tag, and Lichess puzzles with a theme that trains it), Lichess puzzles by theme
 * (`byTheme`), and lessons by id (`byLesson`), so a focus like "missed-capture puzzles" only counts those.
 */
export function todayCounts(store, username, now = Date.now()) {
  const from = startOfDay(now);
  const own = store.get(`SELECT COUNT(*) AS n, COALESCE(SUM(a.correct), 0) AS solved,
      COALESCE(SUM(a.mode IN ('timed', 'clock')), 0) AS timed
    FROM attempts a JOIN puzzles p ON p.id = a.puzzle_id JOIN games g ON g.id = p.game_id
    WHERE g.username = ? AND a.at >= ?`, username, from);
  const pub = store.get(`SELECT COUNT(*) AS n, COALESCE(SUM(correct), 0) AS solved, COALESCE(SUM(mode IN ('timed', 'clock')), 0) AS timed
    FROM public_attempts WHERE username = ? AND at >= ?`, username, from);
  const lessons = store.get(`SELECT COUNT(*) AS n FROM activity WHERE username = ? AND kind IN ('lesson', 'principles') AND at >= ?`, username, from).n;
  const kind = (k) => store.get('SELECT COUNT(*) AS n FROM activity WHERE username = ? AND kind = ? AND at >= ?', username, k, from).n;
  const safe = store.get(`SELECT COUNT(*) AS n FROM drill_attempts WHERE username = ? AND kind = 'safe' AND at >= ?`, username, from).n;
  const byTag = {};
  const byTheme = {};
  const add = (map, k) => { map[k] = (map[k] ?? 0) + 1; };
  for (const r of store.all(`SELECT t.value AS tag FROM attempts a JOIN puzzles p ON p.id = a.puzzle_id
      JOIN games g ON g.id = p.game_id, json_each(p.tags) t WHERE g.username = ? AND a.at >= ?`, username, from)) add(byTag, r.tag);
  for (const r of store.all(`SELECT q.themes FROM public_attempts a LEFT JOIN public_puzzles q ON q.id = a.puzzle_id
      WHERE a.username = ? AND a.at >= ?`, username, from)) {
    const themes = new Set(String(r.themes ?? '').split(/\s+/).filter(Boolean));
    for (const t of themes) add(byTheme, t);
    for (const [tag, trains] of Object.entries(TAG_THEMES)) if (trains.some((t) => themes.has(t))) add(byTag, tag);
  }
  const byLesson = Object.fromEntries(store.all(`SELECT ref, COUNT(*) AS n FROM activity
      WHERE username = ? AND kind = 'lesson' AND ref IS NOT NULL AND at >= ? GROUP BY ref`, username, from).map((r) => [r.ref, r.n]));
  return { puzzles: own.n + pub.n, solved: own.solved + pub.solved, timed: own.timed + pub.timed, lessons,
    safe, play: kind('play'), convert: kind('convert'), principles: kind('principles'), prep: kind('prep'), byTag, byTheme, byLesson };
}

/** The newest analysed game and the moments that decided it (your three biggest errors). */
export function lastGame(store, username) {
  const g = store.get(`SELECT id, url, white, black, user_color, result, result_detail, time_class, end_time, opening,
      user_accuracy, opp_accuracy FROM games WHERE username = ? AND analyzed_at IS NOT NULL ORDER BY end_time DESC LIMIT 1`, username);
  if (!g) return null;
  const puzzles = store.all('SELECT id, ply, reps FROM puzzles WHERE game_id = ? ORDER BY ply', g.id);
  const byPly = new Map(puzzles.map((p) => [p.ply, p]));
  const moments = store.all(`SELECT ply, san, best_san, win_before, win_after, win_drop, classification, phase, clock
      FROM moves WHERE game_id = ? AND is_user = 1 AND classification IN ('mistake', 'blunder')
      ORDER BY win_drop DESC LIMIT 3`, g.id)
    .sort((a, b) => a.ply - b.ply)
    .map((m) => ({ ...m, puzzleId: byPly.get(m.ply)?.id ?? null, tried: (byPly.get(m.ply)?.reps ?? 0) > 0 }));
  const review = store.selfReview(username, g.id);
  // newer games that weren't analysed (bullet, unless you asked for it): say so, or this looks like a stale page
  const newer = store.all(`SELECT time_class AS timeClass, COUNT(*) AS n FROM games WHERE username = ? AND analyzed_at IS NULL
      AND end_time > ? GROUP BY time_class ORDER BY n DESC`, username, g.end_time);
  return {
    ...g,
    newer,
    opponent: g.user_color === 'w' ? g.black : g.white,
    selfReview: review ? { found: review.found, total: review.total } : null, // did you look for your mistakes first?
    moments,
    puzzles: puzzles.length,
    puzzlesTried: puzzles.filter((p) => p.reps > 0).length,
  };
}

/** The opening line to work on today: the most overdue review, else the next new line at your level. */
export function nextLine(store, username, rating, now = Date.now()) {
  const progress = store.lessonProgress(username);
  const due = OPENINGS.filter((o) => progress[o.id]?.last_result && progress[o.id].due_at <= now)
    .sort((a, b) => progress[a.id].due_at - progress[b.id].due_at);
  if (due.length) return { id: due[0].id, title: due[0].title, review: true, dueCount: due.length };
  const level = levelFor(rating);
  const fresh = OPENINGS.find((o) => o.level === level && !progress[o.id]?.last_result)
    ?? OPENINGS.find((o) => !progress[o.id]?.last_result);
  return fresh ? { id: fresh.id, title: fresh.title, review: false, dueCount: 0 } : null;
}

/** This week for everyone who shares their numbers: puzzles solved, days trained, games and streak. */
export function rivals(store, now = Date.now()) {
  const since = now - 7 * DAY_MS;
  return store.profiles().filter((p) => p.share_stats).map((p) => {
    const u = p.username;
    const own = store.get(`SELECT COALESCE(SUM(a.correct), 0) AS solved, COUNT(*) AS tried FROM attempts a
        JOIN puzzles q ON q.id = a.puzzle_id JOIN games g ON g.id = q.game_id WHERE g.username = ? AND a.at >= ?`, u, since);
    const pub = store.get(`SELECT COALESCE(SUM(correct), 0) AS solved, COUNT(*) AS tried FROM public_attempts
        WHERE username = ? AND at >= ?`, u, since);
    const games = store.get(`SELECT COUNT(*) AS n, AVG(user_accuracy) AS accuracy FROM games
        WHERE username = ? AND end_time >= ?`, u, Math.floor(since / 1000));
    return {
      username: u,
      solved: own.solved + pub.solved,
      tried: own.tried + pub.tried,
      days: new Set(trainingTimes(store, u, startOfDay(since)).filter((t) => t >= since).map(dayKey)).size,
      games: games.n,
      accuracy: games.accuracy,
      streak: streak(store, u, now).current,
    };
  }).sort((a, b) => b.solved - a.solved || b.days - a.days);
}

export function todayReport(store, username, { rating = null, now = Date.now() } = {}) {
  const clockPuzzles = store.get(`SELECT COUNT(*) AS n FROM puzzles p JOIN games g ON g.id = p.game_id
    WHERE g.username = ? AND p.clock_bucket IS NOT NULL`, username).n;
  const everyone = rivals(store, now);
  const skills = skillReport(store, username);
  // today's focus: the two weakest skills, each with its first training and how much of it counts
  const focus = skills.focus.map((id) => skills.skills.find((s) => s.id === id)).map((s) => ({
    id: s.id, name: s.name, display: s.display, unit: s.unit, band: s.band, target: s.target, train: s.train[0],
  }));
  return {
    focus,
    homework: studentHomework(store, username, now).map(({ id, label, href, note, goal, progress, done, coach }) => ({ id, label, href, note, goal, progress, done, coach })),
    goals: GOALS,
    done: todayCounts(store, username, now),
    streak: streak(store, username, now),
    puzzles: store.puzzleCounts(username, now),
    publicInstalled: store.publicCount() > 0,
    clockPuzzles,
    lastGame: lastGame(store, username),
    line: nextLine(store, username, rating, now),
    level: levelFor(rating),
    hung: (({ thisWeek, lastWeek }) => ({ thisWeek, lastWeek }))(hungReport(store, username, { now: Math.floor(now / 1000), weeks: 2 })), // beginners get the opening-principles game instead of a line to memorise
    rivals: everyone.length > 1 ? everyone : null,
    story: mistakeStory(store, username, Math.floor(now / 1000)),
    inbox: inbox(store, username, now),
    friends: everyone.length > 1 || store.profiles().some((p) => p.username !== username && p.share_stats),
    sharing: store.profiles().find((p) => p.username === username)?.share_stats ?? true,
  };
}
