// What your analysed games say: accuracy, rating, where errors cluster, and what to train.
import { api } from '../api.js';
import { h, mount, pct, fmtDate, moveNumber, TAG_LABEL, CLOCK_LABEL } from '../dom.js';
import { lineChart, barRows } from '../charts.js';

const ENDING_LABEL = {
  timeout: 'Ran out of time', resigned: 'Resigned', checkmated: 'Checkmated', abandoned: 'Abandoned',
  timevsinsufficient: 'Time (drawn)', agreed: 'Agreed', repetition: 'Repetition', stalemate: 'Stalemate',
};
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const per100 = (r) => (r.moves ? (100 * r.errors) / r.moves : 0);

/** Zoom the accuracy axis to the data, in steps of 10, never below 0. */
function accuracyScale(values) {
  const lo = values.length ? Math.max(0, Math.floor((Math.min(...values) - 5) / 10) * 10) : 0;
  const step = Math.max(10, Math.ceil((100 - lo) / 4 / 10) * 10);
  const yTicks = [];
  for (let t = lo; t <= 100; t += step) yTicks.push(t);
  return { yMin: lo, yMax: 100, yTicks, yFormat: (v) => `${v}%` };
}

function tile(label, value, sub) {
  return h('div.card.tile', h('div.label', label), h('div.value', value), sub ? h('div.sub', sub) : null);
}

/** This week vs last week. */
function weeklyCard(w) {
  if (!w) return null;
  const t = w.thisWeek;
  const l = w.lastWeek;
  const change = (now, before, fmt = (x) => x, unit = '') => {
    if (now == null || before == null) return null;
    const d = now - before;
    return d === 0 ? 'same as last week' : `${d > 0 ? '▲' : '▼'} ${fmt(Math.abs(d))}${unit} vs last week`;
  };
  const winRate = (p) => (p.games ? (100 * p.wins) / p.games : null);
  const timeShare = (p) => (p.losses ? (100 * p.timeouts) / p.losses : null);
  return h('div.card.stack',
    h('h2', 'This week'),
    t.games || t.puzzlesTried ? h('div.grid.cols-3',
      tile('Games', t.games, change(t.games, l.games)),
      tile('Win rate', pct(winRate(t)), change(winRate(t), winRate(l), (x) => x.toFixed(0), ' pts')),
      tile('Losses on time', t.losses ? `${t.timeouts} of ${t.losses}` : '—', change(timeShare(t), timeShare(l), (x) => x.toFixed(0), ' pts')),
      tile('Accuracy', pct(t.accuracy, 1), change(t.accuracy, l.accuracy, (x) => x.toFixed(1), ' pts')),
      tile('Puzzles solved', t.puzzlesTried ? `${t.puzzlesSolved} of ${t.puzzlesTried}` : '—', change(t.puzzlesSolved, l.puzzlesSolved)),
      tile(`Rating${w.timeClass ? ` (${w.timeClass})` : ''}`, t.rating ?? '—', change(t.rating, l.rating)))
      : h('p.muted', 'No games or puzzles yet this week. Play a few games and solve some puzzles, and your progress shows up here.'));
}

function trainLink(train, link) {
  const buttons = [
    link ? h('a.btn', { href: link.href }, link.label) : null,
    train ? h('a.btn', { href: `#/train?${new URLSearchParams(train)}` }, 'Train these puzzles') : null,
  ].filter(Boolean);
  return buttons.length ? h('div.row', buttons) : null;
}

const SCALE = { from: 600, to: 2300 }; // the rating scale the skill meters show
const onScale = (r) => `${Math.max(2, Math.min(100, (100 * (r - SCALE.from)) / (SCALE.to - SCALE.from)))}%`;

const players = (band) => `players ${band.startsWith('under') ? '' : 'at '}${band}`;

/** Your skills against how players at each rating play, weakest first, with what trains each. */
export function skillsSection(s, { title = 'Your skills', train = true } = {}) {
  if (!s) return null;
  const month = s.baselines?.source?.month;
  return h('div.card.stack',
    h('h2', title),
    s.baselines
      ? h('p.small.muted', `Each habit from your last ${s.games} analysed games, placed among rated rapid players on Lichess (open database, ${month}). Lichess ratings run higher than Chess.com's at the low end, so this compares what you do, not your rating. The line on each bar is the next level's average.`)
      : h('p.small.muted', 'Rating comparisons appear once the baselines file is built (npm run baselines).'),
    h('div', s.skills.map((k, i) => h(`div.skill${s.focus.includes(k.id) ? '.focus' : ''}`,
      h('div', h('strong', k.name), s.focus[0] === k.id ? h('span.badge', { style: 'margin-left:6px' }, 'focus') : null,
        h('div.small.muted', k.value == null || !k.enough
          ? `Needs more games (${k.events ?? 0} so far)`
          : `${k.display} ${k.unit}${k.trend ? ` · ${k.trend === 'better' ? '▼ improving' : '▲ slipping'} lately` : ''}`)),
      h('div.small', { style: 'text-align:right' },
        k.level != null ? h('div', k.clamped === 'below' ? `behind ${players(k.band)}` : k.clamped === 'above' ? `like ${players(k.band)}, or better` : `like ${players(k.band)}`) : null,
        k.target ? h('div.muted', `next: ${k.target.display}`) : null),
      k.level != null ? h('div.meter', { title: `like Lichess ${k.band}` },
        h('span', { style: `width:${onScale(k.level)}` }),
        k.target ? h('i', { style: `left:${onScale(k.target.rating)}` }) : null) : null,
      train && i < 7 && k.enough ? h('div.small', { style: 'grid-column:1/-1' }, k.advice, ' ', h('a', { href: k.train[0].href }, `${k.train[0].label} →`)) : null))));
}

/** Pieces left hanging per game, week by week, and the latest ones with a link to the move. */
function hungSection(hung) {
  if (!hung?.games) return null;
  const weeks = hung.trend.filter((w) => w.games);
  const first = hung.trend.findIndex((w) => w.games);
  const shown = hung.trend.slice(first);
  const top = Math.max(2, Math.ceil(Math.max(...weeks.map((w) => w.perGame))));
  const ticks = [...Array(top + 1).keys()];
  return h('div.card.stack',
    h('h2', 'Pieces you left hanging'),
    h('p.small.muted', 'Per game, week by week: moves that left a knight, bishop, rook or queen to be taken (and cost you). This is the number to bring down first; it shows whether your training reaches your real games.'),
    shown.length > 1
      ? lineChart(shown.filter((w) => w.games).map((w) => ({ y: w.perGame, tip: `Week to ${fmtDate(w.end)}: ${w.hung} in ${w.games} game${w.games > 1 ? 's' : ''} (${w.perGame.toFixed(1)} per game)` })),
        { yMin: 0, yMax: top, yTicks: ticks, height: 160, yFormat: (v) => String(v) })
      : h('p', h('strong', `${(hung.thisWeek.perGame ?? hung.lastWeek.perGame ?? 0).toFixed(1)} per game`), ' so far. The trend shows up as you play more weeks.'),
    hung.latest.length ? h('div.stack', { style: 'gap:4px' },
      h('p.small', { style: 'margin:0' }, 'The latest ones:'),
      h('div.lesson-list', hung.latest.map((x) => h('a.lesson', { href: `#/game/${encodeURIComponent(x.gameId)}?ply=${x.ply}` },
        h('div', h('strong', `${moveNumber(x.ply)} ${x.san}`), h('div.small.muted', `left your ${x.piece} on ${x.square} to be taken · ${fmtDate(x.end_time)}`)),
        h('span.badge', 'see it'))))) : null);
}

/** Rating per time control, with a line where you started training with GM and the change since. */
function ratingSection(rating, startedTraining) {
  const classes = [...new Set(rating.map((r) => r.time_class))];
  if (!classes.length) return null;
  const counts = Object.fromEntries(classes.map((c) => [c, rating.filter((r) => r.time_class === c).length]));
  let current = classes.sort((a, b) => counts[b] - counts[a])[0];
  const holder = h('div');
  const chips = h('div.chips');
  const draw = () => {
    mount(chips, classes.map((c) => h(`button.chip${c === current ? '.on' : ''}`, { onclick: () => { current = c; draw(); } }, `${c} (${counts[c]})`)));
    const games = rating.filter((r) => r.time_class === current);
    const pts = games.map((r) => ({ y: r.user_elo, tip: `${fmtDate(r.end_time)} · ${r.user_elo}` }));
    const start = startedTraining ? games.findIndex((r) => r.end_time * 1000 >= startedTraining) : -1;
    const ys = pts.map((p) => p.y);
    const lo = Math.floor((Math.min(...ys) - 20) / 50) * 50;
    const hi = Math.ceil((Math.max(...ys) + 20) / 50) * 50;
    const step = Math.max(50, Math.ceil((hi - lo) / 4 / 50) * 50);
    const ticks = [];
    for (let t = lo; t <= hi; t += step) ticks.push(t);
    const before = start > 0 ? games[start - 1].user_elo : null;
    const now = games.at(-1)?.user_elo;
    const diff = before != null && start < games.length ? now - before : null;
    mount(holder,
      lineChart(pts, { yMin: lo, yMax: Math.max(hi, lo + step), yTicks: ticks, height: 180, markers: start > 0 ? [{ i: start, label: 'started GM' }] : [] }),
      diff != null ? h('p.small.muted', `Since you started training with GM (${fmtDate(startedTraining / 1000)}): ${before} → ${now} (${diff >= 0 ? '+' : ''}${diff}).`) : null);
  };
  draw();
  return h('div.card.stack', h('h2', 'Rating'), chips, holder);
}

export async function render(main) {
  const [d, state, skills] = await Promise.all([api('/insights'), api('/state'), api('/skills').catch(() => null)]);

  if (!d.games.analyzed) {
    mount(main, h('div.stack',
      h('h1', 'Insights'),
      weeklyCard(d.weekly),
      d.recommendations.map((r) => h('div.card.rec.stack', h('h3', r.title), h('p.muted.small', r.detail), h('p', r.advice), trainLink(r.train, r.link))),
      d.endings.length ? h('div.card.stack', h('h2', 'How you lose'),
        barRows(d.endings.map((e) => ({ label: ENDING_LABEL[e.key] ?? e.key, value: e.n, display: e.n })))) : null,
      ratingSection(d.rating, d.startedTraining),
      h('div.card.empty.stack',
        h('h2', 'No analysed games yet'),
        h('p.muted', `${d.games.total ?? 0} games imported. Analyse some to see where your points go.`),
        h('a.btn.primary', { href: '#/setup' }, 'Go to setup'))));
    return;
  }

  const acc = d.accuracy.map((g) => g.user_accuracy).filter((x) => x != null);
  const recent = avg(acc.slice(-10));
  const before = avg(acc.slice(-20, -10));
  const delta = recent != null && before != null ? recent - before : null;
  const c = state.counts ?? {};

  const phaseOrder = ['opening', 'middlegame', 'endgame'];
  const clockOrder = ['comfortable', 'low', 'time-trouble'];
  const phases = phaseOrder.map((k) => d.byPhase.find((r) => r.key === k)).filter(Boolean);
  const clocks = clockOrder.map((k) => d.byClock.find((r) => r.key === k)).filter(Boolean);

  mount(main, h('div.stack',
    h('h1', 'Insights'),
    h('div.grid.cols-4',
      tile('Analysed games', d.games.analyzed, `of ${d.games.total} imported`),
      tile('Accuracy (last 10)', pct(recent, 1), delta == null ? null : `${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(1)} vs previous 10`),
      tile('Record', `${d.games.wins}-${d.games.draws}-${d.games.losses}`, 'wins-draws-losses'),
      h('div.card.tile', h('div.label', 'Puzzles'), h('div.value', `${(c.due ?? 0) + (c.fresh ?? 0)}`),
        h('div.sub', `ready to train · ${c.mastered ?? 0} mastered`),
        h('a.btn.primary', { href: '#/train', style: 'margin-top:8px' }, 'Train now'))),

    skillsSection(skills),
    weeklyCard(d.weekly),
    hungSection(d.hung),

    d.recommendations.length ? h('div.stack',
      h('h2', 'What to work on'),
      h('div.grid.cols-2', d.recommendations.map((r) => h('div.card.rec.stack',
        h('h3', r.title), h('p.muted.small', r.detail), h('p', r.advice), trainLink(r.train, r.link))))) : null,

    h('div.grid.cols-2',
      h('div.card.stack',
        h('h2', 'How you lose'),
        h('p.small.muted', 'Your losses by how they ended (all imported games)'),
        d.endings.length ? barRows(d.endings.map((e) => ({ label: ENDING_LABEL[e.key] ?? e.key, value: e.n, display: e.n }))) : h('p.muted', 'No losses yet.')),
      h('div.card.stack',
        h('h2', 'Where your clock goes'),
        h('p.small.muted', 'Average seconds you spend per move'),
        d.timeUse.length ? barRows(phaseOrder.map((k) => d.timeUse.find((t) => t.key === k)).filter(Boolean)
          .map((t) => ({ label: t.key, value: t.seconds, display: `${t.seconds.toFixed(1)}s`, title: `${t.moves} moves` })))
          : h('p.muted', 'No clock data yet.'))),

    h('div.card.stack',
      h('h2', 'Accuracy per game'),
      h('p.small.muted', matchMedia('(hover: none)').matches ? 'Tap a point for details, tap it again to open the game.' : 'Hover for details, click to open the game.'),
      lineChart(d.accuracy.map((g) => ({
        y: g.user_accuracy ?? 0,
        tip: `${fmtDate(g.end_time)} · ${g.time_class} · ${g.result} · ${pct(g.user_accuracy, 1)} (opp ${pct(g.opp_accuracy, 1)})`,
      })), { ...accuracyScale(acc), onClick: (i) => { location.hash = `#/game/${encodeURIComponent(d.accuracy[i].id)}`; } })),

    h('div.grid.cols-2',
      h('div.card.stack',
        h('h2', 'Errors by game phase'),
        h('p.small.muted', 'Mistakes + blunders per 100 of your moves'),
        barRows(phases.map((r) => ({
          label: r.key, value: per100(r), display: per100(r).toFixed(1),
          title: `${r.errors} errors (${r.blunders} blunders) in ${r.moves} moves · avg move accuracy ${pct(r.accuracy, 1)}`,
        })))),
      h('div.card.stack',
        h('h2', 'Errors by clock'),
        h('p.small.muted', 'Mistakes + blunders per 100 moves, by time left'),
        clocks.length ? barRows(clocks.map((r) => ({
          label: CLOCK_LABEL[r.key], value: per100(r), display: per100(r).toFixed(1),
          title: `${r.errors} errors in ${r.moves} moves`,
        }))) : h('p.muted', 'No clock data.'))),

    h('div.grid.cols-2',
      h('div.card.stack',
        h('h2', 'Mistake patterns'),
        h('p.small.muted', 'Tags on puzzles from your mistakes'),
        d.tags.length ? barRows(d.tags.map((t) => ({ label: TAG_LABEL[t.tag] ?? t.tag, value: t.n, display: t.n }))) : h('p.muted', 'None yet.')),
      ratingSection(d.rating, d.startedTraining)),

    h('div.card.stack',
      h('h2', 'Recent blunders'),
      h('div.table-scroll', h('table',
        h('thead', h('tr', h('th', 'Date'), h('th', 'Move'), h('th', 'Better'), h('th.hide-sm', 'Phase'), h('th.hide-sm', 'Opening'), h('th', 'Win% lost'))),
        h('tbody', d.worstMoves.map((m) => h('tr.link', { onclick: () => { location.hash = `#/game/${encodeURIComponent(m.game_id)}?ply=${m.ply}`; } },
          h('td.small', fmtDate(m.end_time)), h('td', `${moveNumber(m.ply)} ${m.san}`), h('td', m.best_san ?? '—'),
          h('td.hide-sm', m.phase), h('td.hide-sm', m.opening), h('td', m.win_drop.toFixed(0)))))))),
  ));
}
