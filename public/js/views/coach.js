// Coach mode: every student who shares their progress, their weakest skills, and homework GM checks off.
import { api, playerLabel } from '../api.js';
import { h, mount, plural } from '../dom.js';
import { OPENINGS, POSITIONS } from '../curriculum.js';
import { skillsSection } from './insights.js';

/** "today", "yesterday", "3 days ago", by the calendar: 9 pm yesterday is yesterday, even at 8 am. */
export const ago = (ms, now = Date.now()) => {
  if (!ms) return 'never';
  const midnight = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const days = Math.round((midnight(now) - midnight(ms)) / 86_400_000); // rounded: a DST day is 23 or 25 hours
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
          h('div.lesson-list', data.students.map((s) => h('a.lesson.student-row', { href: `#/coach/${encodeURIComponent(s.username)}` },
            h('div',
              h('strong', playerLabel(s.username)), s.streak ? h('span.small', ` 🔥 ${s.streak}`) : null,
              h('div.small.muted', [`trained ${ago(s.lastTrained)}`,
                s.hung.thisWeek?.games ? `${one(s.hung.thisWeek.perGame)} left hanging a game${s.hung.lastWeek?.perGame != null ? ` (was ${one(s.hung.lastWeek.perGame)})` : ''}` : null].filter(Boolean).join(' · ')),
              s.weakest.length ? h('div.small.muted', `Weakest: ${s.weakest.map((w) => w.name.toLowerCase()).join(', ')}`) : null),
            h('span.badge', s.homework.open ? `${s.homework.open} open` : s.homework.done ? `✓ ${s.homework.done} done` : 'no homework')))),
          h('p.small.muted', { style: 'margin:0' }, 'Left hanging: pieces left hanging per game in the last 7 days. Tap a student for their skills and to set homework.'))
      : h('div.card.empty.stack', h('p', 'No students yet.'), h('p.muted.small', 'Add each player as a profile on this GM (in Setup). They can turn off sharing with coaches in their own Setup.'))));
}

async function student(main, name) {
  const s = await api(`/coach/students/${encodeURIComponent(name)}`);
  const hwList = h('div.lesson-list');
  const hwMsg = h('p.small');
  const say = (text, cls = 'small error') => { hwMsg.textContent = text; hwMsg.className = cls; };
  /** Run a homework action from `btn`: disabled while it runs; a failure says why and gives the button back. */
  const act = async (btn, fn) => {
    btn.disabled = true;
    say('', 'small');
    try { await fn(); return true; } catch (err) { say(`Couldn't save that: ${err.message}`); btn.disabled = false; return false; }
  };
  const drawHomework = () => mount(hwList, s.homework.length ? s.homework.map((hw) => h('div.lesson',
    h('div', h('strong', hw.label), h('div.small.muted', `${hw.done ? '✓ done' : `${hw.progress} of ${hw.goal}`}${hw.note ? ` · ${hw.note}` : ''}`)),
    h('button.btn', { type: 'button', onclick: (e) => act(e.currentTarget, async () => {
      await api(`/coach/homework/${hw.id}/delete`, {});
      s.homework = s.homework.filter((x) => x.id !== hw.id);
      drawHomework();
    }) }, 'Remove')))
    : h('p.muted.small', 'No homework yet.'));
  drawHomework();

  const assign = async (body) => {
    const hw = await api('/coach/homework', { student: s.username, ...body });
    if (!s.homework.some((x) => x.id === hw.id)) s.homework.unshift(hw); // the same open homework isn't set twice
    drawHomework();
  };

  // one tap per weak skill (each stays disabled once set)
  const quick = s.skills.skills.filter((k) => k.level != null && FOR_SKILL[k.id]).slice(0, 3).map((k) => h('button.btn', {
    type: 'button', onclick: (e) => act(e.currentTarget, () => assign({ ...FOR_SKILL[k.id], note: `For ${k.name.toLowerCase()}` })),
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
          h('p', { style: 'margin:0' }, `Pieces left hanging: ${one(s.hung.thisWeek?.perGame)} per game (${plural(s.hung.thisWeek?.games ?? 0, 'game')})${s.hung.lastWeek?.games ? `, last week ${one(s.hung.lastWeek.perGame)}` : ''}.`),
          h('p', { style: 'margin:0' }, `Streak: ${plural(s.today.streak.current, 'day')} · today: ${plural(s.today.done.puzzles, 'puzzle')}, ${plural(s.today.done.safe, 'safety answer')}.`)),
        h('div.card.stack',
          h('h2', 'Homework'),
          quick.length ? h('div.row', quick) : null,
          h('details', h('summary.small', 'Something else'),
            h('div.stack', { style: 'margin-top:8px' },
              h('div.row.form-row', h('label.field', 'What', kind), ref, h('label.field', 'How many', goal)),
              note,
              h('button.btn.primary', { type: 'button', style: 'align-self:flex-start', onclick: async (e) => {
                const btn = e.currentTarget;
                if (await act(btn, () => assign({ kind: kind.value, ref: ref.hidden ? null : ref.value || null, goal: Number(goal.value), note: note.value.trim() || null }))) btn.disabled = false;
              } }, 'Assign'))),
          hwMsg,
          hwList)),
      skillsSection(s.skills, { title: 'Skills', train: false }))));
}
