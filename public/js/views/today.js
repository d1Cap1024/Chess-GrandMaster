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

function routine(t) {
  const { goals, done, lastGame: g, line } = t;
  const items = [];
  if (g?.puzzles) {
    items.push({
      label: 'Fix your last game',
      detail: `${g.puzzles} position${g.puzzles > 1 ? 's' : ''} from your game against ${g.opponent}`,
      href: `#/train?game=${encodeURIComponent(g.id)}`,
      done: g.puzzlesTried >= g.puzzles,
      progress: `${g.puzzlesTried}/${g.puzzles}`,
    });
  }
  const anyPuzzles = t.puzzles?.total || t.publicInstalled;
  items.push({
    label: `Do ${goals.puzzles} puzzles`,
    detail: anyPuzzles ? 'From your own mistakes first' : 'Import your games in Setup to get puzzles',
    href: anyPuzzles ? '#/train' : '#/setup',
    done: done.puzzles >= goals.puzzles,
    progress: `${Math.min(done.puzzles, goals.puzzles)}/${goals.puzzles}`,
  });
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
  return h('div.card.stack',
    h('h2', 'Your last game'),
    h('p', { style: 'margin:0' }, h('strong', `${result} against ${g.opponent}`)),
    h('p.small.muted', `${g.time_class} · ${fmtDate(g.end_time)} · ${g.opening ?? ''} · your accuracy ${pct(g.user_accuracy, 1)}`),
    g.moments.length
      ? h('div.stack',
          h('p', { style: 'margin:0' }, g.result === 'win'
            ? (g.moments.length > 1 ? 'Your biggest slips, even in a win:' : 'Your biggest slip, even in a win:')
            : (g.moments.length > 1 ? 'The moments that decided it:' : 'The moment that decided it:')),
          h('div.lesson-list', g.moments.map((m) => h('a.lesson', { href: `#/game/${encodeURIComponent(g.id)}?ply=${m.ply}` },
            h('div',
              h('strong', `${moveNumber(m.ply)} ${m.san}`), ' ', h(`span.cls.${m.classification}`, SYMBOL[m.classification]),
              h('div.small.muted', `Cost you ${Math.round(m.win_drop)}% winning chances${m.best_san ? `; ${m.best_san} was better` : ''}${m.clock != null ? ` · ${Math.floor(m.clock / 60)}:${String(Math.round(m.clock % 60)).padStart(2, '0')} left` : ''}`)),
            h('span.badge', m.tried ? '✓ practised' : m.puzzleId ? 'puzzle' : 'see it')))))
      : h('p.ok', 'No mistakes or blunders in this one. Nicely played.'),
    h('div.row',
      g.puzzles ? h('a.btn.primary', { href: `#/train?game=${encodeURIComponent(g.id)}` }, g.puzzlesTried >= g.puzzles ? 'Practise them again' : 'Solve these positions') : null,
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
  const hour = new Date().getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  mount(main, h('div.stack',
    h('h1', `${greet}, ${playerLabel(state.username).replace(/ \(Lichess\)$/, '')}`),
    h('div.today-grid',
      h('div.stack', routine(t), lastGameCard(t.lastGame)),
      h('div.stack', streakCard(t.streak), rivalsCard(t, state.username)))));
}
