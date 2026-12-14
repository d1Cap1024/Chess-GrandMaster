// Today: one short routine instead of a menu, your streak, the moments that decided your last game,
// and how everyone sharing this GM is doing this week.
import { api, playerLabel } from '../api.js';
import { h, mount, pct, fmtDate, moveNumber, SYMBOL, plural, meaningfulChange } from '../dom.js';
import { fold, storyCard } from './insights.js';

const RESULT = { win: 'You won', loss: 'You lost', draw: 'You drew' };
const HOW = { timeout: 'on time', resigned: 'by resignation', checkmated: 'by checkmate', abandoned: 'by abandonment' };
const WEEKDAY = (key) => new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { weekday: 'narrow' });

/** One line per item: tick, title, progress pill. The reason behind it opens with the "why" button. */
function item({ label, detail, href, done, progress }) {
  const why = detail ? h('p.today-why.small.muted', { hidden: true }, detail) : null;
  return h(`div.today-item${done ? '.done' : ''}`,
    h('a.today-main', { href },
      h('span.check', { 'aria-hidden': 'true' }, done ? '✓' : ''),
      h('strong.today-title', label),
      progress ? h('span.badge', progress) : null),
    why ? h('button.why-btn', { type: 'button', 'aria-label': `Why: ${label}`, 'aria-expanded': 'false', onclick: (e) => {
      why.hidden = !why.hidden;
      e.currentTarget.setAttribute('aria-expanded', String(!why.hidden));
    } }, '?') : null,
    why);
}

/** How much of one training counts today (from the day's counts): only puzzles of its tag or theme, only its lesson. */
const DONE_BY_KIND = { safe: 'safe', puzzles: 'puzzles', lesson: 'lessons', principles: 'principles', prep: 'prep', play: 'play', timed: 'timed', convert: 'convert' };
function doneFor(train, done) {
  if (train.tag) return done.byTag?.[train.tag] ?? 0;
  if (train.theme) return done.byTheme?.[train.theme] ?? 0;
  if (train.lesson) return done.byLesson?.[train.lesson] ?? 0;
  return done[DONE_BY_KIND[train.kind]] ?? 0;
}

function focusItem(f, done, first = true) {
  const have = doneFor(f.train, done);
  const goal = f.train.goal ?? 1;
  const intro = first ? 'Your weakest skill' : 'Also work on';
  const why = f.display != null
    ? `${intro}: ${f.name.toLowerCase()} (${f.display} ${f.unit}${f.target ? `; players ${f.target.band.startsWith('under') ? '' : 'at '}${f.target.band}: ${f.target.display}` : ''})`
    : f.name;
  return { label: f.train.label, detail: why, href: f.train.href, done: have >= goal, progress: goal > 1 ? `${Math.min(have, goal)}/${goal}` : null };
}

function routine(t) {
  const { goals, done, lastGame: g, line } = t;
  const items = [];
  for (const hw of t.homework ?? []) {
    if (hw.done) continue;
    items.push({ label: `Homework: ${hw.label}`, detail: hw.note ? `From ${playerLabel(hw.coach)}: ${hw.note}` : `From ${playerLabel(hw.coach)}`, href: hw.href, done: false, progress: hw.goal > 1 ? `${hw.progress}/${hw.goal}` : null });
  }
  if (g?.puzzles) {
    const lookFirst = !g.selfReview && g.moments.length; // find the mistakes yourself before solving them
    items.push({
      label: 'Fix your last game',
      detail: lookFirst
        ? `First find your mistakes against ${g.opponent} yourself, then solve them. Finding them yourself is the skill you need during a game.`
        : `${plural(g.puzzles, 'position')} from your game against ${g.opponent}`,
      href: lookFirst ? `#/game/${encodeURIComponent(g.id)}?guess=1` : `#/train?game=${encodeURIComponent(g.id)}`,
      done: g.puzzlesTried >= g.puzzles,
      progress: `${g.puzzlesTried}/${g.puzzles}`,
    });
  }
  const anyPuzzles = t.puzzles?.total || t.publicInstalled;
  // a focus your coach already set as homework shows once, as the homework
  const set = new Set((t.homework ?? []).filter((hw) => !hw.done).map((hw) => hw.href));
  const [focus1, focus2] = (t.focus ?? []).filter((f) => !set.has(f.train.href));
  if (focus1) items.push(focusItem(focus1, done));
  items.push({
    label: `Do ${goals.puzzles} puzzles`,
    detail: anyPuzzles ? 'From your own mistakes first' : t.analysing ? 'Analysing your games… puzzles appear soon' : 'Import your games in Setup to get puzzles',
    href: anyPuzzles || t.analysing ? '#/train' : '#/setup',
    done: done.puzzles >= goals.puzzles,
    progress: `${Math.min(done.puzzles, goals.puzzles)}/${goals.puzzles}`,
  });
  if (t.focus?.length) {
    if (focus2) items.push(focusItem(focus2, done, false));
    const anyDone = (t.homework ?? []).filter((hw) => hw.done);
    for (const hw of anyDone) items.push({ label: `Homework: ${hw.label}`, detail: `From ${playerLabel(hw.coach)}`, href: hw.href, done: true });
    return routineCard(items);
  }
  // before GM knows your skills (few analysed games): a fixed routine
  items.push(t.clockPuzzles
    ? { label: 'Time-trouble drill', detail: 'Find a good move with the clock you had in your games', href: '#/train?drill=clock' }
    : { label: 'Timed puzzles', detail: '30 seconds each: practise deciding fast', href: '#/train?timed=30' });
  Object.assign(items.at(-1), { done: done.timed >= goals.timed, progress: `${Math.min(done.timed, goals.timed)}/${goals.timed}` });
  if (t.level === 'beginner') {
    // understanding before memorising: the principles first, lines later
    items.push({
      label: 'Opening principles game',
      detail: 'Ten opening moves; GM checks the centre, development, castling and hanging pieces',
      href: '#/learn/principles',
      done: (done.principles ?? 0) >= goals.lessons,
    });
  } else if (line) {
    items.push({
      label: line.review ? `Review ${line.title}` : `Learn ${line.title}`,
      detail: line.review ? (line.dueCount > 1 ? `${line.dueCount} opening lines are due` : 'Play it from memory') : 'A new line for your repertoire',
      href: `#/learn/line/${line.id}`,
      done: (done.byLesson?.[line.id] ?? 0) >= goals.lessons,
    });
  }
  return routineCard(items);
}

function routineCard(items) {
  const finished = items.filter((i) => i.done).length;
  return h('div.card.stack',
    h('div.row', { style: 'justify-content:space-between' },
      h('h2', { style: 'margin:0' }, 'Your ten minutes'),
      h('span.small.muted', `${finished} of ${items.length} done`)),
    h('div.today-list', items.map(item)),
    finished === items.length ? h('p.ok', { style: 'margin:0' }, 'All done for today. Come back tomorrow to keep your streak going.') : null);
}

/**
 * Your streak and pieces left hanging per game, side by side: the habit of training and whether it reaches
 * your games. Fourteen dots for the last two weeks underneath.
 */
function statsCard(st, hung) {
  const t = hung?.thisWeek;
  const l = hung?.lastWeek;
  const fmt = (x) => x.toFixed(1);
  const now = t?.games ? t.perGame : null;
  const before = l?.games ? l.perGame : null;
  // an arrow only for a real change over at least three games each week; otherwise just last week's number
  const moved = meaningfulChange(now, before, { floor: 0.2, nNow: t?.games ?? 0, nBefore: l?.games ?? 0 });
  const change = moved ? `${now < before ? '▼ better' : '▲ worse'} than last week (${fmt(before)})`
    : before != null ? `last week ${fmt(before)}` : null;
  return h('div.card.stack.stats-card',
    h('div.stats-row',
      h('div',
        h('div.streak-num', `${st.current ? '🔥 ' : ''}${st.current}`),
        h('div.small.muted', `day streak${st.best > st.current ? ` · best ${st.best}` : ''}`),
        h('div.small', st.today ? 'You trained today.' : st.current ? 'Train today to keep it.' : 'Train today to start one.')),
      t?.games || l?.games ? h('a.stat-link', { href: '#/insights' },
        h('div.streak-num', now != null ? fmt(now) : '—'),
        h('div.small.muted', now != null ? `pieces left hanging per game this week` : 'pieces left hanging: no games this week'),
        change ? h('div.small', change) : null) : null),
    h('div.dots', { role: 'img', 'aria-label': `Trained on ${st.recent.filter((d) => d.active).length} of the last 14 days` },
      st.recent.map((d, i) => h('div.dot-day', h(`span.dot${d.active ? '.on' : ''}${i === st.recent.length - 1 ? '.today' : ''}`), h('span.tiny', WEEKDAY(d.day))))));
}

/** Your last game in three lines: the result, one thing to do now, and the rest under "More". */
function lastGameCard(g) {
  if (!g) return null;
  const result = `${RESULT[g.result] ?? 'Played'}${g.result !== 'draw' && HOW[g.result_detail] ? ` ${HOW[g.result_detail]}` : ''}`;
  const id = encodeURIComponent(g.id);
  const moments = g.moments.length
    ? h('div.lesson-list', g.moments.map((m) => h('a.lesson', { href: `#/game/${id}?ply=${m.ply}` },
        h('div',
          h('strong', `${moveNumber(m.ply)} ${m.san}`), ' ', h(`span.cls.${m.classification}`, SYMBOL[m.classification]),
          h('div.small.muted', `Cost you ${Math.round(m.win_drop)}% winning chances${m.best_san ? `; ${m.best_san} was better` : ''}${m.clock != null ? ` · ${Math.floor(m.clock / 60)}:${String(Math.round(m.clock % 60)).padStart(2, '0')} left` : ''}`)),
        h('span.badge', m.tried ? '✓ practised' : m.puzzleId ? 'puzzle' : 'see it'))))
    : h('p.ok', { style: 'margin:0' }, 'No mistakes or blunders in this one. Nicely played.');
  // Before the engine's answer, look for the mistakes yourself: that is the skill you need during a game.
  const lookFirst = !g.selfReview && g.moments.length;
  const solve = g.puzzles ? { href: `#/train?game=${id}`, label: g.puzzlesTried >= g.puzzles ? 'Practise them again' : `Solve ${plural(g.puzzles, 'position')}` } : null;
  const replay = { href: `#/game/${id}`, label: 'Replay the game' };
  const primary = lookFirst ? { href: `#/game/${id}?guess=1`, label: 'Find my mistakes first' } : solve ?? replay;
  const rest = [lookFirst ? solve : null, primary === replay ? null : replay].filter(Boolean);
  return h('div.card.stack.last-game',
    h('div.row', { style: 'justify-content:space-between;align-items:baseline' },
      h('h2', { style: 'margin:0' }, 'Your last game'),
      h('span.small.muted', [g.time_class, fmtDate(g.end_time).replace(/, \d{4}$/, '')].filter(Boolean).join(' · '))),
    h('p', { style: 'margin:0' }, h('strong', `${result} against ${g.opponent}`),
      g.user_accuracy != null ? h('span.small.muted', ` · ${pct(g.user_accuracy, 0)} accuracy`) : null),
    g.selfReview ? h('p.small', { style: 'margin:0' }, `You found ${g.selfReview.found} of ${g.selfReview.total} yourself.`) : null,
    newerNote(g.newer),
    h('a.btn.primary', { href: primary.href, style: 'align-self:flex-start' }, primary.label),
    h('details.more',
      h('summary.small.muted', lookFirst ? 'More (shows the answers)' : 'More'),
      h('div.stack', { style: 'margin-top:8px' },
        g.opening ? h('p.small.muted', { style: 'margin:0' }, g.opening) : null,
        g.moments.length ? h('p.small', { style: 'margin:0' }, g.result === 'win' ? 'Your biggest slips, even in a win:' : 'The moments that decided it:') : null,
        moments,
        rest.length ? h('div.row', rest.map((x) => h('a.btn', { href: x.href }, x.label))) : null)));
}

/** Newer games than this one that weren't analysed (bullet is skipped unless you ask): or the card looks stale. */
function newerNote(newer) {
  const n = (newer ?? []).reduce((a, x) => a + x.n, 0);
  if (!n) return null;
  const kinds = newer.map((x) => x.timeClass).join(' and ');
  return h('p.small.muted', `This isn't your latest: ${plural(n, `newer ${kinds} game`)} ${n === 1 ? 'isn\'t' : 'aren\'t'} analysed. `,
    h('a', { href: '#/setup' }, 'Analyse them in Setup'), '.');
}

function rivalsCard(t, me) {
  if (!t.rivals) return null;
  const place = t.rivals.findIndex((r) => r.username === me);
  return fold('This week on this GM', place >= 0 ? `you're #${place + 1} of ${t.rivals.length}` : `${t.rivals.length} players`,
    h('div.table-scroll', h('table',
      h('thead', h('tr', h('th', 'Player'), h('th', 'Solved'), h('th', 'Days'), h('th.hide-sm', 'Games'), h('th', 'Streak'))),
      h('tbody', t.rivals.map((r, i) => h(`tr${r.username === me ? '.me' : ''}`,
        h('td', `${i === 0 && r.solved ? '🏆 ' : ''}${playerLabel(r.username)}`),
        h('td', r.solved), h('td', `${r.days}/7`), h('td.hide-sm', r.games), h('td', r.streak ? `🔥 ${r.streak}` : '—')))))),
    t.sharing ? null : h('p.small.muted', 'You are hidden from this table. You can change that in Setup.'),
    t.sharing ? h('a.btn', { href: '#/friends', style: 'align-self:flex-start' }, 'Challenge a friend to a puzzle race') : null);
}

/** Puzzles friends sent you, races waiting for you, and results: only when there is something. */
function inboxCard(box, me) {
  if (!box) return null;
  const rows = [
    ...box.puzzles.map((p) => ({ href: `#/friends/puzzle/${p.id}`, title: `${playerLabel(p.sender)} sent you a puzzle`, sub: p.note ?? p.about, badge: 'Solve' })),
    ...box.races.map((r) => ({ href: `#/friends/race/${r.id}`,
      title: r.challenger === me ? `Your puzzle race with ${playerLabel(r.opponent)}` : `${playerLabel(r.opponent)} challenged you to a puzzle race`,
      sub: r.you?.answered ? `${r.you.answered} of ${r.size} done` : `${r.size} puzzles, in your own time`, badge: r.you?.answered ? 'Go on' : 'Race' })),
    ...box.results.map((r) => ({ href: `#/friends/race/${r.id}`,
      title: r.won === true ? `You beat ${playerLabel(r.opponent)}` : r.won === false ? `${playerLabel(r.opponent)} won your race` : `A tie with ${playerLabel(r.opponent)}`,
      sub: `${r.you.solved}–${r.them.solved} solved`, badge: 'See' })),
    ...box.solved.map((s) => ({ href: '#/friends', title: `${playerLabel(s.recipient)} ${s.correct ? 'solved' : 'missed'} your puzzle`, sub: null, badge: s.correct ? '✓' : '✗' })),
  ];
  if (!rows.length) return null;
  return h('div.card.stack.inbox',
    h('div.row', { style: 'justify-content:space-between;align-items:baseline' }, h('h2', { style: 'margin:0' }, 'From friends'), h('a.small', { href: '#/friends' }, 'All')),
    h('div.lesson-list', rows.slice(0, 4).map((r) => h('a.lesson', { href: r.href },
      h('div', h('strong', r.title), r.sub ? h('div.small.muted', r.sub) : null), h('span.badge', r.badge)))));
}

export async function render(main, { state }) {
  const t = await api('/today');
  // your games are being imported or analysed right now: puzzles are on their way
  const j = state.job;
  t.analysing = j?.status === 'running' && ['import', 'sync', 'analysis'].includes(j.kind) && (!j.username || j.username === state.username);
  const me = state.profiles?.find((p) => p.username === state.username);
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  mount(main, h('div.stack',
    h('h1.today-hello', `${greet}, ${playerLabel(state.username).replace(/ \(Lichess\)$/, '')}`),
    me?.coach ? h('a.card.row.hung-card', { href: '#/coach', style: 'justify-content:space-between;align-items:center' },
      h('span', h('strong', 'Coach mode'), h('span.small.muted', ' · your students and their homework')), h('span', '→')) : null,
    inboxCard(t.inbox, state.username),
    h('div.today-grid',
      h('div.stack', routine(t), lastGameCard(t.lastGame)),
      h('div.stack', statsCard(t.streak, t.hung), storyCard(t.story, { compact: true }), rivalsCard(t, state.username),
        !t.rivals && t.friends ? h('a.card.row.hung-card', { href: '#/friends', style: 'justify-content:space-between;align-items:center' },
          h('span', h('strong', 'Challenge a friend'), h('span.small.muted', ' · a puzzle race on this GM')), h('span', '→')) : null))));
  // when the import or analysis finishes, show the new puzzles, skills and last game
  const onDone = () => { if (/^#?\/?(\?|$)/.test(location.hash)) window.dispatchEvent(new HashChangeEvent('hashchange')); };
  window.addEventListener('gm:job-done', onDone);
  return () => window.removeEventListener('gm:job-done', onDone);
}
