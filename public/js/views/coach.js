// Coach mode: every student who shares their progress, their weakest skills, and homework GM checks off.
import { api, playerLabel } from '../api.js';
import { h, mount } from '../dom.js';
import { OPENINGS, POSITIONS } from '../curriculum.js';
import { skillsSection } from './insights.js';

const ago = (ms) => {
  if (!ms) return 'never';
  const days = Math.floor((Date.now() - ms) / 86_400_000);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
};
const one = (x) => (x == null ? '—' : x.toFixed(1));

/** The homework that trains each skill, for the one-tap "assign for this skill" buttons. */
const FOR_SKILL = {
  safety: { kind: 'safe', goal: 20 },
  captures: { kind: 'puzzles', ref: 'missed-capture', goal: 5 },
  mates: { kind: 'puzzles', ref: 'missed-mate', goal: 5 },
  blunders: { kind: 'puzzles', goal: 10 },
  opening: { kind: 'principles', goal: 1 },
  clock: { kind: 'play', goal: 1 },
  converting: { kind: 'convert', goal: 1 },
};
const KIND_LABEL = {
  safe: '"Is it safe?" positions', convert: 'Won positions to win', puzzles: 'Puzzles from their games',
  line: 'An opening line or endgame', principles: 'Opening principles game', play: 'Games with their clock', review: 'Find their own mistakes',
};

export async function render(main, { rest }) {
  if (rest[0]) return student(main, decodeURIComponent(rest[0]));
  let data;
  try { data = await api('/coach'); } catch (e) {
    mount(main, h('div.stack', h('h1', 'Coach mode'), h('div.card.stack', h('p', e.message), h('a.btn', { href: '#/setup', style: 'align-self:flex-start' }, 'Go to Setup'))));
    return;
  }
  mount(main, h('div.stack',
    h('h1', 'Your students'),
    data.students.length
      ? h('div.card.stack',
          h('div.table-scroll', h('table',
            h('thead', h('tr', h('th', 'Student'), h('th', 'Last trained'), h('th', 'Streak'), h('th', 'Hung / game'), h('th.hide-sm', 'Weakest'), h('th', 'Homework'))),
            h('tbody', data.students.map((s) => h('tr', { style: 'cursor:pointer', onclick: () => { location.hash = `#/coach/${encodeURIComponent(s.username)}`; } },
              h('td', h('a', { href: `#/coach/${encodeURIComponent(s.username)}` }, playerLabel(s.username))),
              h('td', ago(s.lastTrained)),
              h('td', s.streak ? `🔥 ${s.streak}` : '—'),
              h('td', `${one(s.hung.thisWeek?.perGame)}${s.hung.lastWeek?.perGame != null ? ` (was ${one(s.hung.lastWeek.perGame)})` : ''}`),
              h('td.hide-sm', s.weakest.map((w) => w.name).join(', ') || '—'),
              h('td', s.homework.open ? `${s.homework.open} open` : s.homework.done ? `✓ ${s.homework.done} done` : '—')))))),
          h('p.small.muted', 'Hung / game: pieces left to be taken per game in the last 7 days. Tap a student for their skills and to set homework.'))
      : h('div.card.empty.stack', h('p', 'No students yet.'), h('p.muted.small', 'Add each player as a profile on this GM (in Setup). They can turn off sharing with coaches in their own Setup.'))));
}

async function student(main, name) {
  const s = await api(`/coach/students/${encodeURIComponent(name)}`);
  const hwList = h('div.lesson-list');
  const drawHomework = () => mount(hwList, s.homework.length ? s.homework.map((hw) => h('div.lesson',
    h('div', h('strong', hw.label), h('div.small.muted', `${hw.done ? '✓ done' : `${hw.progress} of ${hw.goal}`}${hw.note ? ` · ${hw.note}` : ''}`)),
    h('button.btn', { type: 'button', onclick: async () => { await api(`/coach/homework/${hw.id}/delete`, {}); s.homework = s.homework.filter((x) => x.id !== hw.id); drawHomework(); } }, 'Remove')))
    : h('p.muted.small', 'No homework yet.'));
  drawHomework();

  const assign = async (body) => {
    const hw = await api('/coach/homework', { student: s.username, ...body });
    if (!s.homework.some((x) => x.id === hw.id)) s.homework.unshift(hw); // the same open homework isn't set twice
    drawHomework();
  };

  // one tap per weak skill
  const quick = s.skills.skills.filter((k) => k.level != null && FOR_SKILL[k.id]).slice(0, 3).map((k) => h('button.btn', {
    type: 'button', onclick: (e) => { e.target.disabled = true; assign({ ...FOR_SKILL[k.id], note: `For ${k.name.toLowerCase()}` }); },
  }, `Assign for ${k.name.toLowerCase()}`));

  // or anything, in detail
  const kind = h('select', Object.entries(KIND_LABEL).map(([k, label]) => h('option', { value: k }, label)));
  const tags = s.puzzleTags.map((t) => t.tag);
  const ref = h('select');
  const goal = h('input', { type: 'number', min: 1, max: 100, value: 5, style: 'width:80px' });
  const note = h('input', { type: 'text', placeholder: 'A note for them (optional)', maxlength: 300 });
  const drawRef = () => {
    const k = kind.value;
    ref.hidden = !['puzzles', 'line'].includes(k);
    mount(ref, k === 'puzzles' ? [h('option', { value: '' }, 'Any of their puzzles'), ...tags.map((t) => h('option', { value: t }, t.replace(/-/g, ' ')))]
      : k === 'line' ? [...OPENINGS, ...POSITIONS].map((l) => h('option', { value: l.id }, l.title)) : []);
    goal.value = { safe: 20, puzzles: 5, convert: 1, play: 1 }[k] ?? 1;
    goal.hidden = ['line', 'principles', 'review'].includes(k);
  };
  kind.addEventListener('change', drawRef);
  drawRef();

  mount(main, h('div.stack',
    h('div.row', h('a.btn', { href: '#/coach' }, '◀ Students'), h('h1', { style: 'margin:0' }, playerLabel(s.username))),
    h('div.grid.cols-2',
      h('div.stack',
        h('div.card.stack',
          h('h2', 'This week'),
          h('p', { style: 'margin:0' }, `Pieces left hanging: ${one(s.hung.thisWeek?.perGame)} per game (${s.hung.thisWeek?.games ?? 0} games)${s.hung.lastWeek?.games ? `, last week ${one(s.hung.lastWeek.perGame)}` : ''}.`),
          h('p', { style: 'margin:0' }, `Streak: ${s.today.streak.current} day${s.today.streak.current === 1 ? '' : 's'} · today: ${s.today.done.puzzles} puzzles, ${s.today.done.safe} safety answers.`)),
        h('div.card.stack',
          h('h2', 'Homework'),
          quick.length ? h('div.row', quick) : null,
          h('details', h('summary.small', 'Something else'),
            h('div.stack', { style: 'margin-top:8px' },
              h('div.row.form-row', h('label.field', 'What', kind), ref, h('label.field', 'How many', goal)),
              note,
              h('button.btn.primary', { type: 'button', style: 'align-self:flex-start', onclick: () => assign({ kind: kind.value, ref: ref.hidden ? null : ref.value || null, goal: Number(goal.value), note: note.value.trim() || null }) }, 'Assign'))),
          hwList)),
      skillsSection(s.skills, { title: 'Skills', train: false }))));
}
