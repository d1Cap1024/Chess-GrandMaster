// Today: one short routine instead of a menu, your streak, the moments that decided your last game,
// and how everyone sharing this GM is doing this week.
import { api, playerLabel } from '../api.js';
import { h, mount, pct, fmtDate, moveNumber, SYMBOL } from '../dom.js';

const RESULT = { win: 'You won', loss: 'You lost', draw: 'You drew' };
const HOW = { timeout: 'on time', resigned: 'by resignation', checkmated: 'by checkmate', abandoned: 'by abandonment' };
const WEEKDAY = (key) => new Date(`${key}T12:00:00`).toLocaleDateString(undefined, { weekday: 'narrow' });

function item({ label, detail, href, done, progress }) {
  return h(`a.today-item${done ? '.done' : ''}`, { href },
    h('span.check', { 'aria-hidden': 'true' }, done ? '✓' : ''),
    h('span.today-text', h('strong', label), detail ? h('span.small.muted', detail) : null),
    progress ? h('span.badge', progress) : null);
}

/** How much of one training counts today (from the day's counts). */
const DONE_BY_KIND = { safe: 'safe', puzzles: 'puzzles', lesson: 'lessons', play: 'play', timed: 'timed', convert: 'convert' };

function focusItem(f, done) {
  const have = done[DONE_BY_KIND[f.train.kind]] ?? 0;
  const goal = f.train.goal ?? 1;
  const why = f.display != null
    ? `Your weakest skill: ${f.name.toLowerCase()} (${f.display} ${f.unit}${f.target ? `; players ${f.target.band.startsWith('under') ? '' : 'at '}${f.target.band}: ${f.target.display}` : ''})`
    : f.name;
  return { label: `Focus: ${f.train.label}`, detail: why, href: f.train.href, done: have >= goal, progress: goal > 1 ? `${Math.min(have, goal)}/${goal}` : null };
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
        ? `First find your mistakes against ${g.opponent} yourself, then solve them`
        : `${g.puzzles} position${g.puzzles > 1 ? 's' : ''} from your game against ${g.opponent}`,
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
    detail: anyPuzzles ? 'From your own mistakes first' : 'Import your games in Setup to get puzzles',
    href: anyPuzzles ? '#/train' : '#/setup',
    done: done.puzzles >= goals.puzzles,
    progress: `${Math.min(done.puzzles, goals.puzzles)}/${goals.puzzles}`,
  });
  if (t.focus?.length) {
    if (focus2) items.push(focusItem(focus2, done));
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
      done: done.lessons >= goals.lessons,
    });
  } else if (line) {
    items.push({
      label: line.review ? `Review ${line.title}` : `Learn ${line.title}`,
      detail: line.review ? (line.dueCount > 1 ? `${line.dueCount} opening lines are due` : 'Play it from memory') : 'A new line for your repertoire',
      href: `#/learn/line/${line.id}`,
      done: done.lessons >= goals.lessons,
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
    finished === items.length
      ? h('p.ok', 'All done for today. Come back tomorrow to keep your streak going.')
      : h('p.small.muted', 'Do them in any order. A little every day improves you faster than a lot once a week.'));
}

/** Pieces left hanging per game: the one number that shows whether training reaches your games. */
function hungCard(hung) {
  const t = hung?.thisWeek;
  const l = hung?.lastWeek;
  if (!t?.games && !l?.games) return null;
  const fmt = (x) => x.toFixed(1);
  const now = t.games ? t.perGame : null;
  const before = l.games ? l.perGame : null;
  const change = now != null && before != null
    ? (Math.abs(now - before) < 0.05 ? 'same as last week' : `${now < before ? '▼ better' : '▲ worse'} than last week (${fmt(before)})`)
    : before != null ? `last week: ${fmt(before)}` : null;
  return h('a.card.stack.hung-card', { href: '#/insights' },
    h('div.small.muted', 'Pieces you left hanging'),
    h('div.row', { style: 'align-items:baseline;gap:8px' },
      h('div.streak-num', now != null ? fmt(now) : '—'),
      h('div.small.muted', now != null ? `per game this week (${t.games} game${t.games > 1 ? 's' : ''})` : 'no analysed games this week')),
    change ? h('div.small', change) : null,
    h('div.small.muted', 'Before every move: what can they take?'));
}

function streakCard(st) {
  return h('div.card.stack.streak',
    h('div.row', { style: 'justify-content:space-between;align-items:flex-end' },
      h('div', h('div.streak-num', `${st.current ? '🔥 ' : ''}${st.current}`), h('div.small.muted', `day streak${st.best > st.current ? ` · best ${st.best}` : ''}`)),
      h('div.small.muted', { style: 'text-align:right;max-width:55%' },
        st.today ? 'You trained today.' : st.current ? 'Train today to keep it going.' : 'Train today to start a streak.')),
    h('div.dots', { role: 'img', 'aria-label': `Trained on ${st.recent.filter((d) => d.active).length} of the last 14 days` },
      st.recent.map((d, i) => h('div.dot-day', h(`span.dot${d.active ? '.on' : ''}${i === st.recent.length - 1 ? '.today' : ''}`), h('span.tiny', WEEKDAY(d.day))))));
}

function lastGameCard(g) {
  if (!g) return null;
  const result = `${RESULT[g.result] ?? 'Played'}${g.result !== 'draw' && HOW[g.result_detail] ? ` ${HOW[g.result_detail]}` : ''}`;
  const moments = g.moments.length
      ? h('div.stack',
          h('p', { style: 'margin:0' }, g.result === 'win'
            ? (g.moments.length > 1 ? 'Your biggest slips, even in a win:' : 'Your biggest slip, even in a win:')
            : (g.moments.length > 1 ? 'The moments that decided it:' : 'The moment that decided it:')),
          h('div.lesson-list', g.moments.map((m) => h('a.lesson', { href: `#/game/${encodeURIComponent(g.id)}?ply=${m.ply}` },
            h('div',
              h('strong', `${moveNumber(m.ply)} ${m.san}`), ' ', h(`span.cls.${m.classification}`, SYMBOL[m.classification]),
              h('div.small.muted', `Cost you ${Math.round(m.win_drop)}% winning chances${m.best_san ? `; ${m.best_san} was better` : ''}${m.clock != null ? ` · ${Math.floor(m.clock / 60)}:${String(Math.round(m.clock % 60)).padStart(2, '0')} left` : ''}`)),
            h('span.badge', m.tried ? '✓ practised' : m.puzzleId ? 'puzzle' : 'see it')))))
      : h('p.ok', 'No mistakes or blunders in this one. Nicely played.');
  // Before the engine's answer, look for the mistakes yourself: that is the skill you need during a game.
  const lookFirst = !g.selfReview && g.moments.length;
  return h('div.card.stack',
    h('h2', 'Your last game'),
    h('p', { style: 'margin:0' }, h('strong', `${result} against ${g.opponent}`)),
    h('p.small.muted', `${g.time_class} · ${fmtDate(g.end_time)} · ${g.opening ?? ''} · your accuracy ${pct(g.user_accuracy, 1)}`),
    lookFirst
      ? h('div.stack',
          h('p', { style: 'margin:0' }, 'Before you look: where do you think it went wrong? Finding it yourself is the skill you need during a game.'),
          h('div.row', h('a.btn.primary', { href: `#/game/${encodeURIComponent(g.id)}?guess=1` }, 'Find my mistakes first')),
          h('details', h('summary.small.muted', 'Show me now'), moments))
      : [g.selfReview ? h('p.small', `You found ${g.selfReview.found} of ${g.selfReview.total} yourself.`) : null, moments],
    h('div.row',
      g.puzzles ? h(`a.btn${lookFirst ? '' : '.primary'}`, { href: `#/train?game=${encodeURIComponent(g.id)}` }, g.puzzlesTried >= g.puzzles ? 'Practise them again' : 'Solve these positions') : null,
      h('a.btn', { href: `#/game/${encodeURIComponent(g.id)}` }, 'Replay the game')));
}

function rivalsCard(t, me) {
  if (!t.rivals) return null;
  return h('div.card.stack',
    h('h2', 'This week on this GM'),
    h('div.table-scroll', h('table',
      h('thead', h('tr', h('th', 'Player'), h('th', 'Puzzles solved'), h('th', 'Days trained'), h('th.hide-sm', 'Games'), h('th', 'Streak'))),
      h('tbody', t.rivals.map((r, i) => h(`tr${r.username === me ? '.me' : ''}`,
        h('td', `${i === 0 && r.solved ? '🏆 ' : ''}${playerLabel(r.username)}`),
        h('td', r.solved), h('td', `${r.days}/7`), h('td.hide-sm', r.games), h('td', r.streak ? `🔥 ${r.streak}` : '—')))))),
    t.sharing ? null : h('p.small.muted', 'You are hidden from this table. You can change that in Setup.'));
}

export async function render(main, { state }) {
  const t = await api('/today');
  const me = state.profiles?.find((p) => p.username === state.username);
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  mount(main, h('div.stack',
    h('h1', `${greet}, ${playerLabel(state.username).replace(/ \(Lichess\)$/, '')}`),
    me?.coach ? h('a.card.row.hung-card', { href: '#/coach', style: 'justify-content:space-between;align-items:center' },
      h('span', h('strong', 'Coach mode'), h('span.small.muted', ' · your students and their homework')), h('span', '→')) : null,
    h('div.today-grid',
      h('div.stack', routine(t), lastGameCard(t.lastGame)),
      h('div.stack', streakCard(t.streak), hungCard(t.hung), rivalsCard(t, state.username)))));
}
