// Aggregate what the analysed games say about the player, and turn it into training advice.
import { repertoireReport, moveLabel } from './repertoire.js';
import { firstTraining } from './today.js';
import { plural } from '../public/js/text.js';
import { clockRecord } from './skills.js';

const TAG_ADVICE = {
  'allowed-capture': {
    title: 'You leave pieces hanging',
    advice: 'Before every move, list each capture and check your opponent would have after it. A two-second blunder check removes most of these.',
  },
  'allowed-mate': {
    title: 'You miss mating threats against your king',
    advice: 'When your king is exposed, ask "what are all their checks?" before committing to a plan.',
  },
  'missed-capture': {
    title: 'You miss chances to win material',
    advice: 'Scan for loose pieces and captures every move ("checks, captures, threats"). Drill the missed-capture puzzles below.',
  },
  'missed-check': {
    title: 'You overlook forcing checks',
    advice: 'Look at every check you have, even ones that seem silly; many tactics start with one.',
  },
  'missed-mate': {
    title: 'You miss mates',
    advice: 'Drill your missed-mate puzzles until you see them instantly.',
  },
  'threw-away-win': {
    title: 'You let winning positions slip',
    advice: 'When ahead, slow down: trade pieces, remove your opponent\'s counterplay, and blunder-check twice.',
  },
  collapsed: {
    title: 'Balanced games collapse in one move',
    advice: 'In equal positions, most of your losses come from a single big error. Blunder-check harder, not deeper.',
  },
  'bad-capture': {
    title: 'Your captures backfire',
    advice: 'Before capturing, check how they can take back, and whether they can first play a check or threat of their own instead of taking back at once.',
  },
};

const BAD = "('mistake','blunder')";
const RECENT_GAMES = 20; // the skills' window (src/skills.js)

export function computeInsights(store, username) {
  const games = store.get(`SELECT COUNT(*) AS total, SUM(analyzed_at IS NOT NULL) AS analyzed,
      SUM(result='win') AS wins, SUM(result='draw') AS draws, SUM(result='loss') AS losses
    FROM games WHERE username = ?`, username);

  const accuracy = store.all(`SELECT id, end_time, user_accuracy, opp_accuracy, time_class, result, user_elo
    FROM games WHERE username = ? AND analyzed_at IS NOT NULL ORDER BY end_time`, username);

  const rating = store.all(`SELECT end_time, time_class, user_elo FROM games
    WHERE username = ? AND rated = 1 ORDER BY end_time`, username);

  const userMoves = `FROM moves m JOIN games g ON g.id = m.game_id WHERE g.username = ? AND m.is_user = 1`;

  const byPhase = store.all(`SELECT m.phase AS key, COUNT(*) AS moves,
      SUM(m.classification IN ${BAD}) AS errors, SUM(m.classification = 'blunder') AS blunders,
      AVG(m.accuracy) AS accuracy ${userMoves} GROUP BY m.phase`, username);

  const byClock = store.all(`SELECT m.clock_bucket AS key, COUNT(*) AS moves,
      SUM(m.classification IN ${BAD}) AS errors, SUM(m.classification = 'blunder') AS blunders,
      AVG(m.accuracy) AS accuracy ${userMoves} AND m.clock_bucket IS NOT NULL GROUP BY m.clock_bucket`, username);

  const byTimeClass = store.all(`SELECT g.time_class AS key, COUNT(DISTINCT g.id) AS games,
      AVG(g.user_accuracy) AS accuracy
    FROM games g WHERE g.username = ? AND g.analyzed_at IS NOT NULL GROUP BY g.time_class`, username);

  const tags = store.all(`SELECT t.value AS tag, COUNT(*) AS n
    FROM puzzles p JOIN games g ON g.id = p.game_id, json_each(p.tags) t
    WHERE g.username = ? GROUP BY t.value ORDER BY n DESC`, username);
  // advice uses the same window as the skills (your last 20 analysed games), so both describe how you play now
  const recentTags = store.all(`SELECT t.value AS tag, COUNT(*) AS n
    FROM puzzles p JOIN (SELECT id FROM games WHERE username = ? AND analyzed_at IS NOT NULL ORDER BY end_time DESC LIMIT ?) g
      ON g.id = p.game_id, json_each(p.tags) t GROUP BY t.value ORDER BY n DESC`, username, RECENT_GAMES);

  const openings = store.all(`SELECT g.opening_family AS family, g.user_color AS color, COUNT(*) AS games,
      SUM(g.result='win') AS wins, SUM(g.result='draw') AS draws, SUM(g.result='loss') AS losses,
      AVG(g.user_accuracy) AS accuracy,
      (SELECT COUNT(*) FROM moves m JOIN games g2 ON g2.id = m.game_id
        WHERE g2.username = g.username AND g2.opening_family = g.opening_family AND g2.user_color = g.user_color
          AND m.is_user = 1 AND m.phase = 'opening' AND m.classification IN ${BAD}) AS opening_errors,
      (SELECT COUNT(*) FROM games g3 WHERE g3.username = g.username AND g3.opening_family = g.opening_family
          AND g3.user_color = g.user_color AND g3.analyzed_at IS NOT NULL) AS analyzed
    FROM games g WHERE g.username = ? GROUP BY g.opening_family, g.user_color
    ORDER BY games DESC`, username);

  // How games are lost (all imported games, analysed or not).
  const endings = store.all(`SELECT result_detail AS key, COUNT(*) AS n FROM games
    WHERE username = ? AND result = 'loss' GROUP BY result_detail ORDER BY n DESC`, username);

  // Seconds spent per move, from the clock left after each of the player's moves.
  const timeUse = store.all(`WITH t AS (
      SELECT m.phase, m.clock, g.increment,
        LAG(m.clock) OVER (PARTITION BY m.game_id ORDER BY m.ply) AS prev
      FROM moves m JOIN games g ON g.id = m.game_id
      WHERE g.username = ? AND m.is_user = 1 AND m.clock IS NOT NULL AND g.base_seconds IS NOT NULL)
    SELECT phase AS key, AVG(MAX(0, prev - clock + COALESCE(increment, 0))) AS seconds, COUNT(*) AS moves
    FROM t WHERE prev IS NOT NULL GROUP BY phase`, username);

  const worstMoves = store.all(`SELECT m.game_id, m.ply, m.san, m.best_san, m.win_drop, m.phase, g.opening, g.end_time
    ${userMoves} AND m.classification = 'blunder' ORDER BY g.end_time DESC LIMIT 10`, username);

  const repertoire = repertoireReport(store, username);

  return {
    games,
    weekly: weekly(store, username),
    accuracy,
    rating,
    startedTraining: firstTraining(store, username), // ms; marks the rating chart
    byPhase,
    byClock,
    byTimeClass,
    tags,
    openings,
    worstMoves,
    endings,
    timeUse,
    recommendations: recommend({ games, byPhase, byClock, tags: recentTags, tagGames: Math.min(RECENT_GAMES, games.analyzed ?? 0), openings, endings, timeUse, repertoire, clock: clockRecord(store, username) }),
  };
}

const WEEK = 7 * 86_400;

/** This week against last week: games, results, losses on time, accuracy, puzzles and rating. */
export function weekly(store, username, now = Math.floor(Date.now() / 1000)) {
  const main = store.get(`SELECT time_class FROM games WHERE username = ? AND rated = 1
    GROUP BY time_class ORDER BY COUNT(*) DESC LIMIT 1`, username)?.time_class;
  const ratingAt = (t) => (main ? store.get(`SELECT user_elo FROM games WHERE username = ? AND rated = 1 AND time_class = ?
    AND end_time < ? ORDER BY end_time DESC LIMIT 1`, username, main, t)?.user_elo ?? null : null);
  const period = (from, to) => {
    const g = store.get(`SELECT COUNT(*) AS games, COALESCE(SUM(result = 'win'), 0) AS wins,
        COALESCE(SUM(result = 'loss'), 0) AS losses, COALESCE(SUM(result = 'loss' AND result_detail = 'timeout'), 0) AS timeouts,
        AVG(user_accuracy) AS accuracy
      FROM games WHERE username = ? AND end_time >= ? AND end_time < ?`, username, from, to);
    const own = store.get(`SELECT COUNT(*) AS tried, COALESCE(SUM(a.correct), 0) AS solved
      FROM attempts a JOIN puzzles p ON p.id = a.puzzle_id JOIN games g ON g.id = p.game_id
      WHERE g.username = ? AND a.at >= ? AND a.at < ?`, username, from * 1000, to * 1000);
    const pub = store.get(`SELECT COUNT(*) AS tried, COALESCE(SUM(correct), 0) AS solved FROM public_attempts
      WHERE username = ? AND at >= ? AND at < ?`, username, from * 1000, to * 1000);
    return { ...g, puzzlesTried: own.tried + pub.tried, puzzlesSolved: own.solved + pub.solved, rating: ratingAt(to) };
  };
  return { timeClass: main ?? null, thisWeek: period(now - WEEK, now), lastWeek: period(now - 2 * WEEK, now - WEEK) };
}

const rate = (r) => (r && r.moves ? (100 * r.errors) / r.moves : 0);

/**
 * `tags`: mistake tags from your last `tagGames` analysed games (all of them when not given). `clock`: losses
 * on time over the shared window (skills.js clockRecord); without it, all losses in `endings`.
 */
export function recommend({ games, byPhase, byClock, tags, tagGames = null, openings, endings = [], timeUse = [], repertoire = [], clock: lost = null }) {
  const recs = [];

  // Leaving a line you've learned is cheap to fix: drill it again.
  const slips = repertoire.filter((l) => l.learned && l.top && l.top.count >= 2).sort((a, b) => b.top.count - a.top.count);
  if (slips.length) {
    const l = slips[0];
    recs.push({
      kind: 'repertoire', key: l.id,
      title: `You leave the ${l.title} line early`,
      detail: `In ${l.top.count} games${l.studiedAt ? ' since you learned it' : ''}, you played ${moveLabel(l.top.ply)} ${l.top.played} where your line has ${moveLabel(l.top.ply)} ${l.top.expected}.`,
      advice: 'Drill the line again so the right move comes without thinking; it saves time on the clock too.',
      link: { href: `#/learn/line/${l.id}`, label: 'Drill this line' },
      weight: 12 + l.top.count,
    });
  }

  // Losing on time needs no engine analysis to spot, so check it first.
  const losses = lost ? lost.losses : endings.reduce((a, e) => a + e.n, 0);
  const onTime = lost ? lost.timeouts : endings.find((e) => e.key === 'timeout')?.n ?? 0;
  if (losses >= 3 && onTime / losses >= 0.25) {
    const opening = timeUse.find((t) => t.key === 'opening');
    recs.push({
      kind: 'timeouts', key: 'timeout',
      title: `${Math.round((100 * onTime) / losses)}% of your losses are on time`,
      detail: `${onTime} of ${losses} losses${lost ? ` in ${lost.window}` : ''} ended with your clock running out${opening ? `; you spend about ${Math.round(opening.seconds)}s per opening move` : ''}.`,
      advice: 'Play your opening from memory (drill your lines in Learn), move quickly unless something just changed (a capture, check or threat), and practise with a clock in Play. If the clock keeps deciding games, play a time control with increment for a while.',
      link: { href: '#/play?clock=usual', label: 'Practise with your clock' },
      weight: 100 * (onTime / losses),
    });
  }
  if (!games.analyzed) return recs;

  const phases = byPhase.filter((p) => p.moves >= 30).sort((a, b) => rate(b) - rate(a));
  if (phases.length >= 2) {
    const p = phases[0];
    const rest = phases.slice(1).reduce((acc, r) => ({ moves: acc.moves + r.moves, errors: acc.errors + r.errors }), { moves: 0, errors: 0 });
    if (p.errors >= 3 && rate(p) > 1.3 * rate(rest)) {
      recs.push({
        kind: 'phase', key: p.key,
        title: `Your ${p.key} is your weakest phase`,
        detail: `${rate(p).toFixed(1)} mistakes or blunders per 100 moves, against ${rate(rest).toFixed(1)} in the rest of your games.`,
        advice: {
          opening: 'Learn the ideas behind your main openings and replay the opening puzzles from your own games.',
          middlegame: 'Most middlegame errors are tactical. Drill your puzzles daily and blunder-check every move.',
          endgame: 'Study basic endgames: king activity, rook endgames, and pawn races. Drill your endgame puzzles.',
        }[p.key],
        train: { phase: p.key },
        weight: rate(p) - rate(rest),
      });
    }
  }

  const clock = Object.fromEntries(byClock.map((c) => [c.key, c]));
  const calm = clock.comfortable;
  const rushed = [clock['time-trouble'], clock.low].filter((c) => c && c.moves >= 20).sort((a, b) => rate(b) - rate(a))[0];
  if (calm && rushed && rushed.errors >= 3 && rate(rushed) > 1.5 * rate(calm)) {
    recs.push({
      kind: 'clock', key: rushed.key,
      title: 'Time pressure costs you games',
      detail: `You make ${rate(rushed).toFixed(1)} errors per 100 moves when ${rushed.key === 'time-trouble' ? 'in time trouble' : 'low on time'}, versus ${rate(calm).toFixed(1)} with time to spare.`,
      advice: 'Spend less time in the opening and on obvious moves so you have time when it matters, or play a slower time control.',
      weight: rate(rushed) - rate(calm),
    });
  }

  const totalTagged = tags.reduce((a, t) => a + t.n, 0);
  for (const t of tags.slice(0, 3)) {
    const info = TAG_ADVICE[t.tag];
    if (!info || t.n < 3) continue;
    recs.push({
      kind: 'tag', key: t.tag, title: info.title,
      detail: `${plural(t.n, 'mistake')}${tagGames ? ` in your last ${plural(tagGames, 'analysed game')}` : ''} ${t.n === 1 ? 'was' : 'were'} like this (${Math.round((100 * t.n) / Math.max(1, totalTagged))}% of your tagged mistakes).`,
      advice: info.advice, train: { tag: t.tag }, weight: t.n,
      link: t.tag === 'threw-away-win' ? { href: '#/play?convert=1', label: 'Win your won positions' } : undefined,
    });
  }

  const scored = openings.filter((o) => o.games >= 5 && o.family !== 'Unknown')
    .map((o) => ({ ...o, score: (o.wins + o.draws / 2) / o.games }))
    .sort((a, b) => a.score - b.score);
  if (scored.length >= 2 && scored[0].score < 0.45) {
    const o = scored[0];
    recs.push({
      kind: 'opening', key: o.family,
      title: `${o.family} as ${o.color === 'w' ? 'White' : 'Black'} is costing you`,
      detail: `You score ${Math.round(o.score * 100)}% over ${o.games} games (${o.wins}W ${o.draws}D ${o.losses}L).`,
      advice: 'Review these games in the Openings tab and learn one solid line, or switch to something you understand better.',
      train: { opening: o.family }, weight: (0.5 - o.score) * 40,
    });
  }

  return recs.sort((a, b) => b.weight - a.weight);
}

// the advice that says the same thing as a skill, so the page doesn't tell you twice
const SAME_AS_SKILL = { clock: ['timeouts', 'clock'], captures: ['missed-capture'], safety: ['allowed-capture'], mates: ['missed-mate'], converting: ['threw-away-win'] };

/**
 * The one fix to start with: your weakest skill (skills.js orders them), else the strongest advice. One
 * action, and the rest of the advice without anything that repeats it. Returns { leak, others }.
 */
export function biggestLeak(skills, recs = []) {
  const s = skills?.skills.find((k) => k.id === skills.focus?.[0]);
  if (s) {
    const same = SAME_AS_SKILL[s.id] ?? [];
    return {
      leak: {
        skill: s.id, title: s.name, value: s.display, unit: s.unit, window: s.window,
        record: s.record ?? null, // the clock: "7 of 13 losses"
        target: s.target ? { display: s.target.display, band: s.target.band } : null,
        trend: s.trend, advice: s.advice, action: { label: s.train[0].label, href: s.train[0].href },
      },
      others: recs.filter((r) => !same.includes(r.kind) && !same.includes(r.key)),
    };
  }
  const r = recs[0];
  if (!r) return { leak: null, others: [] };
  const href = r.link?.href ?? (r.train ? `#/train?${new URLSearchParams(r.train)}` : '#/train');
  return {
    leak: { title: r.title, detail: r.detail, advice: r.advice, action: { label: r.link?.label ?? 'Train this', href } },
    others: recs.slice(1),
  };
}
