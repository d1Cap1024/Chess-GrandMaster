// What your analysed games say: accuracy, rating, where errors cluster, and what to train.
import { api } from '../api.js';
import { h, mount, pct, fmtDate, moveNumber, TAG_LABEL, CLOCK_LABEL, plural, meaningfulChange } from '../dom.js';
import { lineChart, barRows } from '../charts.js';

const ENDING_LABEL = {
  timeout: 'Ran out of time', resigned: 'Resigned', checkmated: 'Checkmated', abandoned: 'Abandoned',
  timevsinsufficient: 'Time (drawn)', agreed: 'Agreed', repetition: 'Repetition', stalemate: 'Stalemate',
};
const avg = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const per100 = (r) => (r.moves ? (100 * r.errors) / r.moves : 0);
const MIN_MOVES = 30; // a rate from fewer moves than this is greyed out: too little to go by
const sample = (moves) => ({ note: `${plural(moves, 'move')}${moves < MIN_MOVES ? ', too few to judge' : ''}`, dim: moves < MIN_MOVES });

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
function weeklyCard(w, { bare = false } = {}) {
  if (!w) return null;
  const t = w.thisWeek;
  const l = w.lastWeek;
  // an arrow only for a real change: rates need at least three games (or losses) each week and a change
  // of at least `floor`; plain counts (games, puzzles) just change
  const change = (now, before, fmt = (x) => x, unit = '', opts = {}) => {
    if (now == null || before == null) return null;
    const d = now - before;
    if (d === 0) return 'same as last week';
    if (opts.floor != null && !meaningfulChange(now, before, { rel: 0, ...opts })) return 'about the same as last week';
    return `${d > 0 ? '▲' : '▼'} ${fmt(Math.abs(d))}${unit} vs last week`;
  };
  const games = { nNow: t.games, nBefore: l.games };
  const winRate = (p) => (p.games ? (100 * p.wins) / p.games : null);
  const timeShare = (p) => (p.losses ? (100 * p.timeouts) / p.losses : null);
  return h(bare ? 'div.stack' : 'div.card.stack',
    bare ? null : h('h2', 'This week'),
    t.games || t.puzzlesTried ? h('div.grid.cols-3',
      tile('Games', t.games, change(t.games, l.games)),
      tile('Win rate', pct(winRate(t)), change(winRate(t), winRate(l), (x) => x.toFixed(0), ' pts', { floor: 10, ...games })),
      tile('Losses on time', t.losses ? `${t.timeouts} of ${t.losses}` : '—', change(timeShare(t), timeShare(l), (x) => x.toFixed(0), ' pts', { floor: 10, nNow: t.losses, nBefore: l.losses })),
      tile('Accuracy', pct(t.accuracy, 1), change(t.accuracy, l.accuracy, (x) => x.toFixed(1), ' pts', { floor: 3, ...games })),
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

const players = (band) => `players ${band.startsWith('under') || band.startsWith('below') ? 'under 800' : `at ${band}`}`;
/** Same key as src/skills.js bandKey: rows sharing the summary's band don't repeat it. */
const bandKey = (k) => (k.level == null ? null : `${k.clamped === 'below' ? 'below' : k.clamped === 'above' ? 'above' : 'like'}:${k.band}`);
const bandText = (k) => (k.clamped === 'below' ? `behind ${players('under 800')}` : k.clamped === 'above' ? `like ${players(k.band)}, or better` : `like ${players(k.band)}`);

/** A section you open when you want it: the page stays short. */
export function fold(title, sub, ...children) {
  return h('details.card.fold',
    h('summary', h('span.fold-head', h('span.fold-title', title), sub ? h('span.small.muted', sub) : null)),
    h('div.stack.fold-body', children));
}

/**
 * Your skills against how players at each rating play, weakest first. The band most skills share is said
 * once at the top; a row names its band only when it is different. Rows open their training.
 */
export function skillsSection(s, { title = 'Your skills', train = true } = {}) {
  if (!s) return null;
  const month = s.baselines?.source?.month;
  const common = s.summary?.key ?? null;
  const row = (k) => {
    const body = [
      h('div', h('strong', k.name), s.focus[0] === k.id ? h('span.badge', { style: 'margin-left:6px' }, 'focus') : null,
        h('div.small.muted', !k.enough
          ? `Not enough yet: ${k.need ? `${k.need.have} of ${k.need.of} ${k.need.what}` : `${k.events ?? 0} so far`}`
          : `${k.display} ${k.unit}${k.trend ? ` · ${k.trend === 'better' ? '▼ improving' : '▲ slipping'}` : ''}`)),
      h('div.small', { style: 'text-align:right' },
        k.level != null && bandKey(k) !== common ? h('div', bandText(k)) : null,
        k.target ? h('div.muted', `next: ${k.target.display}`) : null),
      k.level != null ? h('div.meter', { title: k.clamped === 'below' ? 'behind Lichess players under 800' : `like Lichess ${k.band}` },
        h('span', { style: `width:${onScale(k.level)}` }),
        k.target ? h('i', { style: `left:${onScale(k.target.rating)}` }) : null) : null,
    ];
    return train && k.enough
      ? h(`a.skill.skill-link${s.focus.includes(k.id) ? '.focus' : ''}`, { href: k.train[0].href, title: k.train[0].label }, body)
      : h(`div.skill${s.focus.includes(k.id) ? '.focus' : ''}`, body);
  };
  const clock = s.skills.find((k) => k.id === 'clock' && k.enough);
  return h('div.card.stack',
    h('h2', title),
    s.summary ? h('p.small', { style: 'margin:0' }, train ? s.summary.text : s.summary.text.replace(/\byour\b/g, 'their')) : null,
    h('div', s.skills.map(row)),
    h('details.small.muted',
      h('summary', 'How is this measured?'),
      s.baselines
        ? h('p', `Each habit comes from your last ${plural(s.games, 'analysed game')}${clock ? `; the clock from ${clock.window} (losing on time needs no analysis)` : ''}, placed among rated ${(s.baselines.source?.speed ?? 'rapid').split(' ')[0]} players on Lichess (open database, ${month}). Lichess ratings run higher than Chess.com's at the low end, so this compares what you do, not your rating. The line on each bar is the next level's average.${train ? ' Tap a skill to train it.' : ''}`)
        : h('p', 'Rating comparisons appear once the baselines file is built (npm run baselines).')));
}

/** The single most important fix, with one thing to do about it. */
function leakCard(leak) {
  if (!leak) return null;
  const number = leak.record
    ? `${leak.record.timeouts} of your ${plural(leak.record.losses, 'loss', 'losses')} were on time`
    : leak.value != null ? `${leak.value} ${leak.unit}` : null;
  return h('div.card.stack.leak',
    h('div.small.muted', 'Your biggest leak'),
    h('h2', { style: 'margin:0' }, leak.title),
    number ? h('p', { style: 'margin:0' }, h('strong', number), leak.window ? h('span.small.muted', ` · ${leak.window}`) : null,
      leak.trend ? h('span.small', ` · ${leak.trend === 'better' ? '▼ improving' : '▲ slipping'}`) : null) : null,
    leak.detail ? h('p.small.muted', { style: 'margin:0' }, leak.detail) : null,
    leak.target ? h('p.small', { style: 'margin:0' }, `First target: ${leak.target.display}, what ${players(leak.target.band)} manage.`) : null,
    h('p', { style: 'margin:0' }, leak.advice),
    h('a.btn.primary', { href: leak.action.href, style: 'align-self:flex-start' }, leak.action.label));
}

/** What changed lately, in plain sentences (only changes big enough to mean something). */
export function storyCard(story, { compact = false } = {}) {
  if (!story) return null;
  const head = story.by === 'week' ? 'This week against last week' : `Your last ${story.games.now} games against the ${story.games.before} before`;
  if (!story.items.length) {
    return compact ? null : h('div.card.stack', h('h2', 'What changed'), h('p.small.muted', { style: 'margin:0' },
      story.games.now + story.games.before < 6 ? 'Play a few more games and GM tells you what changes from week to week.' : `${head}: no clear changes. Small differences are just noise.`));
  }
  const items = compact ? story.items.slice(0, 2) : story.items;
  return h(`${compact ? 'a' : 'div'}.card.stack.story`, compact ? { href: '#/insights' } : {},
    h(compact ? 'div.small.muted' : 'h2', compact ? 'What changed' : 'What changed'),
    compact ? null : h('p.small.muted', { style: 'margin:0' }, head),
    h('ul.story-list', items.map((it) => h(`li.${it.better ? 'better' : 'worse'}`,
      h('span.arrow', { 'aria-label': it.better ? 'better' : 'worse' }, it.better ? '▼' : '▲'), ' ', it.text))));
}

/** Pieces left hanging per game, week by week, and the latest ones with a link to the move. */
function hungSection(hung, { bare = false } = {}) {
  if (!hung?.games) return null;
  const weeks = hung.trend.filter((w) => w.games);
  const first = hung.trend.findIndex((w) => w.games);
  const shown = hung.trend.slice(first);
  const top = Math.max(2, Math.ceil(Math.max(...weeks.map((w) => w.perGame))));
  const ticks = [...Array(top + 1).keys()];
  return h(bare ? 'div.stack' : 'div.card.stack',
    bare ? null : h('h2', 'Pieces left hanging'),
    h('p.small.muted', 'Per game, week by week: moves that left a knight, bishop, rook or queen to be taken (and cost you). This is the number to bring down first; it shows whether your training reaches your real games.'),
    shown.length > 1
      ? lineChart(shown.filter((w) => w.games).map((w) => ({ y: w.perGame, tip: `Week to ${fmtDate(w.end)}: ${w.hung} in ${plural(w.games, 'game')} (${w.perGame.toFixed(1)} per game)` })),
        { yMin: 0, yMax: top, yTicks: ticks, height: 160, yFormat: (v) => String(v) })
      : h('p', h('strong', `${(hung.thisWeek.perGame ?? hung.lastWeek.perGame ?? 0).toFixed(1)} per game`), ' so far. The trend shows up as you play more weeks.'),
    hung.latest.length ? h('div.stack', { style: 'gap:4px' },
      h('p.small', { style: 'margin:0' }, 'The latest ones:'),
      h('div.lesson-list', hung.latest.map((x) => h('a.lesson', { href: `#/game/${encodeURIComponent(x.gameId)}?ply=${x.ply}` },
        h('div', h('strong', `${moveNumber(x.ply)} ${x.san}`), h('div.small.muted', `left your ${x.piece} on ${x.square} to be taken · ${fmtDate(x.end_time)}`)),
        h('span.badge', 'see it'))))) : null);
}

/** Rating per time control, with a line where you started training with GM and the change since. */
function ratingSection(rating, startedTraining, { bare = false } = {}) {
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
  return h(bare ? 'div.stack' : 'div.card.stack', h(bare ? 'h3' : 'h2', 'Rating'), chips, holder);
}

export async function render(main) {
  const [d, state] = await Promise.all([api('/insights'), api('/state')]);
  const skills = d.skills ?? null;
  // newly analysed games change everything here: draw again when an import or analysis finishes
  const onDone = () => { if (/^#\/insights\b/.test(location.hash)) window.dispatchEvent(new HashChangeEvent('hashchange')); };
  window.addEventListener('gm:job-done', onDone);
  const stop = () => window.removeEventListener('gm:job-done', onDone);
  const j = state.job;
  const analysing = j?.status === 'running' && ['import', 'sync', 'analysis'].includes(j.kind) && (!j.username || j.username === state.username);
  const recCard = (r) => h('div.card.rec.stack', h('h3', r.title), h('p.muted.small', r.detail), h('p', r.advice), trainLink(r.train, r.link));

  if (!d.games.analyzed) {
    mount(main, h('div.stack',
      h('h1', 'Insights'),
      leakCard(d.leak),
      h('div.card.empty.stack',
        h('h2', analysing ? 'Analysing your games…' : 'No analysed games yet'),
        h('p.muted', analysing
          ? `${plural(d.games.total ?? 0, 'game')} imported. Stockfish is going through them; this page fills in when it's done.`
          : `${plural(d.games.total ?? 0, 'game')} imported. Analyse some to see where your points go.`),
        analysing ? null : h('a.btn.primary', { href: '#/setup', style: 'align-self:flex-start' }, 'Go to setup')),
      weeklyCard(d.weekly),
      d.others?.length ? d.others.map(recCard) : null,
      d.endings.length ? h('div.card.stack', h('h2', 'How you lose'),
        barRows(d.endings.map((e) => ({ label: ENDING_LABEL[e.key] ?? e.key, value: e.n, display: e.n })))) : null,
      ratingSection(d.rating, d.startedTraining)));
    return stop;
  }

  const acc = d.accuracy.map((g) => g.user_accuracy).filter((x) => x != null);
  const recentAcc = acc.slice(-10);
  const beforeAcc = acc.slice(-20, -10);
  const recent = avg(recentAcc);
  const before = avg(beforeAcc);
  // an arrow only for a real change: three games or more on each side, and at least 3 points
  const delta = meaningfulChange(recent, before, { floor: 3, rel: 0, nNow: recentAcc.length, nBefore: beforeAcc.length }) ? recent - before : null;
  const scored = d.accuracy.filter((g) => g.user_accuracy != null); // games without an accuracy aren't 0%
  const c = state.counts ?? {};

  const phaseOrder = ['opening', 'middlegame', 'endgame'];
  const clockOrder = ['comfortable', 'low', 'time-trouble'];
  const phases = phaseOrder.map((k) => d.byPhase.find((r) => r.key === k)).filter(Boolean);
  const clocks = clockOrder.map((k) => d.byClock.find((r) => r.key === k)).filter(Boolean);
  const accText = `${pct(recent, 1)} accuracy lately${delta != null ? ` (${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(1)})` : ''}`;

  mount(main, h('div.stack',
    h('div.row', { style: 'justify-content:space-between;align-items:baseline' },
      h('h1', { style: 'margin:0' }, 'Insights'),
      h('span.small.muted', `${d.games.wins}-${d.games.draws}-${d.games.losses} · ${plural(d.games.analyzed, 'analysed game')}`)),
    leakCard(d.leak),
    storyCard(d.story),
    skillsSection(skills),

    fold('This week', 'games, results and puzzles against last week', weeklyCard(d.weekly, { bare: true })),
    d.hung?.games ? fold('Pieces left hanging', d.hung.thisWeek?.games ? `${(d.hung.thisWeek.perGame ?? 0).toFixed(1)} per game this week` : 'week by week', hungSection(d.hung, { bare: true })) : null,
    d.others?.length ? fold('More to work on', plural(d.others.length, 'tip'), h('div.grid.cols-2', d.others.map(recCard))) : null,

    fold('Accuracy and rating', accText,
      h('div.grid.cols-4',
        tile(`Accuracy (last ${recentAcc.length})`, pct(recent, 1), delta != null ? `${delta >= 0 ? '▲' : '▼'} ${Math.abs(delta).toFixed(1)} vs the ${beforeAcc.length} before` : before != null ? 'about the same as before' : null),
        tile('Analysed games', d.games.analyzed, `of ${d.games.total} imported`),
        tile('Record', `${d.games.wins}-${d.games.draws}-${d.games.losses}`, 'wins-draws-losses'),
        h('div.card.tile', h('div.label', 'Puzzles'), h('div.value', `${(c.due ?? 0) + (c.fresh ?? 0)}`),
          h('div.sub', `ready to train · ${c.mastered ?? 0} mastered`))),
      h('h3', 'Accuracy per game'),
      h('p.small.muted', matchMedia('(hover: none)').matches ? 'Tap a point for details, tap it again to open the game.' : 'Hover for details, click to open the game.'),
      lineChart(scored.map((g) => ({
        y: g.user_accuracy,
        tip: `${fmtDate(g.end_time)} · ${g.time_class} · ${g.result} · ${pct(g.user_accuracy, 1)} (opp ${pct(g.opp_accuracy, 1)})`,
      })), { ...accuracyScale(acc), onClick: (i) => { location.hash = `#/game/${encodeURIComponent(scored[i].id)}`; } }),
      ratingSection(d.rating, d.startedTraining, { bare: true })),

    fold('How you lose and your clock', 'all your imported games',
      h('h3', 'How you lose'),
      d.endings.length ? barRows(d.endings.map((e) => ({ label: ENDING_LABEL[e.key] ?? e.key, value: e.n, display: e.n }))) : h('p.muted', 'No losses yet.'),
      h('h3', 'Where your clock goes'),
      h('p.small.muted', 'Average seconds you spend per move'),
      d.timeUse.length ? barRows(phaseOrder.map((k) => d.timeUse.find((t) => t.key === k)).filter(Boolean)
        .map((t) => ({ label: t.key, value: t.seconds, display: `${t.seconds.toFixed(1)}s`, ...sample(t.moves) })))
        : h('p.muted', 'No clock data yet.'),
      h('h3', 'Errors by clock'),
      h('p.small.muted', 'Mistakes + blunders per 100 moves, by time left'),
      clocks.length ? barRows(clocks.map((r) => ({
        label: CLOCK_LABEL[r.key], value: per100(r), display: per100(r).toFixed(1), ...sample(r.moves),
        title: `${plural(r.errors, 'error')} in ${plural(r.moves, 'move')}`,
      }))) : h('p.muted', 'No clock data.')),

    fold('Errors by phase and type', 'all your analysed games',
      h('h3', 'Errors by game phase'),
      h('p.small.muted', 'Mistakes + blunders per 100 of your moves'),
      barRows(phases.map((r) => ({
        label: r.key, value: per100(r), display: per100(r).toFixed(1), ...sample(r.moves),
        title: `${plural(r.errors, 'error')} (${plural(r.blunders, 'blunder')}) in ${plural(r.moves, 'move')} · average move accuracy ${pct(r.accuracy, 1)}`,
      }))),
      h('h3', 'Mistake patterns'),
      d.tags.length ? barRows(d.tags.map((t) => ({ label: TAG_LABEL[t.tag] ?? t.tag, value: t.n, display: t.n }))) : h('p.muted', 'None yet.')),

    d.worstMoves.length ? fold('Recent blunders', plural(d.worstMoves.length, 'move'),
      h('div.lesson-list', d.worstMoves.map((m) => h('a.lesson', { href: `#/game/${encodeURIComponent(m.game_id)}?ply=${m.ply}` },
        h('div', h('strong', `${moveNumber(m.ply)} ${m.san}`), m.best_san ? h('span.small.muted', ` · ${m.best_san} was better`) : null,
          h('div.small.muted', `${fmtDate(m.end_time)} · ${m.phase}${m.opening ? ` · ${m.opening}` : ''}`)),
        h('span.badge', `−${m.win_drop.toFixed(0)}%`))))) : null,
  ));
  return stop;
}
