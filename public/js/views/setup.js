import { api, setPlayer } from '../api.js';
import { h, mount } from '../dom.js';

const DEPTHS = [
  { label: 'Quick', nodes: 60000, note: 'fast, catches clear blunders' },
  { label: 'Standard', nodes: 150000, note: 'recommended' },
  { label: 'Deep', nodes: 400000, note: 'slower, more precise' },
];

export async function render(main, { state }) {
  const status = h('p.small');
  const username = h('input', { value: state.username ?? '', placeholder: 'your Chess.com username', autocomplete: 'off', required: true });
  const months = h('select', [1, 3, 6, 12, 24, 120].map((m) => h('option', { value: m, selected: m === 3 }, m === 120 ? 'All time' : `Last ${m} month${m > 1 ? 's' : ''}`)));

  const importForm = h('form.row.form-row', {
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        const r = await api('/import', { username: username.value, months: Number(months.value) });
        const switched = r.username !== state.username;
        setPlayer(r.username);
        status.textContent = 'Importing…';
        status.className = 'small muted';
        window.dispatchEvent(new Event('gm:job-started'));
        if (switched) window.dispatchEvent(new HashChangeEvent('hashchange')); // show the new player everywhere
      } catch (err) { status.textContent = err.message; status.className = 'small error'; }
    },
  },
  h('label.field', 'Chess.com username', username),
  h('label.field', 'Games from', months),
  h('button.btn.primary', { type: 'submit', style: 'align-self:flex-end' }, 'Import games'));

  const g = state.games ?? { total: 0, analyzed: 0 };
  const unanalysed = (g.total ?? 0) - (g.analyzed ?? 0);
  const limit = h('select', [10, 25, 50, 100, 250, 1000].map((n) => h('option', { value: n, selected: n === 25 }, n === 1000 ? 'All' : `${n} most recent`)));
  const depth = h('select', DEPTHS.map((d, i) => h('option', { value: d.nodes, selected: i === 1 }, `${d.label} — ${d.note}`)));
  const classes = ['bullet', 'blitz', 'rapid', 'daily'].map((c) => {
    const box = h('input', { type: 'checkbox', value: c, checked: c !== 'bullet' });
    return { box, el: h('label.row', { style: 'gap:4px' }, box, c) };
  });
  const analyseStatus = h('p.small');

  const analyseForm = h('form.stack', {
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        await api('/analyze', {
          limit: Number(limit.value), nodes: Number(depth.value),
          timeClasses: classes.filter((c) => c.box.checked).map((c) => c.box.value),
        });
        analyseStatus.textContent = 'Analysis started. You can start training as soon as the first games finish.';
        analyseStatus.className = 'small muted';
        window.dispatchEvent(new Event('gm:job-started'));
      } catch (err) { analyseStatus.textContent = err.message; analyseStatus.className = 'small error'; }
    },
  },
  h('div.row.form-row', h('label.field', 'Games', limit), h('label.field', 'Depth', depth)),
  h('div.row', h('span.small.muted', 'Time controls:'), classes.map((c) => c.el)),
  h('div.row',
    h('button.btn.primary', { type: 'submit', disabled: !state.username || unanalysed === 0 }, 'Analyse games'),
    state.job?.status === 'running' ? h('button.btn', { type: 'button', onclick: () => api('/job/cancel', {}) }, 'Stop job') : null),
  analyseStatus);

  const choose = (name) => { setPlayer(name); location.hash = '#/'; };
  const profiles = state.profiles ?? [];

  mount(main, h('div.stack',
    h('h1', 'Setup'),
    profiles.length ? h('div.card.stack',
      h('h2', 'Who\'s playing?'),
      h('p.muted', state.username
        ? `This device is set to ${state.username}. Each player has their own games, puzzles and progress; each phone or computer remembers its player.`
        : 'Tap your name, or add yourself below with your Chess.com username. Each player has their own games, puzzles and progress.'),
      h('div.profiles', profiles.map((p) => h(`button.btn${p.username === state.username ? '.primary' : ''}`,
        { type: 'button', onclick: () => choose(p.username) }, `${p.username} · ${p.games} games`)))) : null,
    h('div.card.stack',
      h('h2', state.username ? '1. Import new games' : '1. Add yourself'),
      h('p.muted', 'GM downloads public games from Chess.com (nothing else leaves this computer), then has Stockfish analyse up to 50 of the newest blitz, rapid and daily games. A new username adds a new player.'),
      importForm, status),
    h('div.card.stack',
      h('h2', '2. Analyse them with Stockfish'),
      h('p.muted', `${g.total ?? 0} games imported, ${g.analyzed ?? 0} analysed, ${unanalysed} waiting. Stockfish runs locally on ${state.workers} core(s); a blitz game takes about 10–30 seconds per core.`),
      h('p.muted', 'Every mistake or blunder you made becomes a puzzle from that exact position, and the insights page finds the patterns.'),
      analyseForm),
    h('div.card.stack',
      h('h2', '3. Train every day'),
      h('p.muted', 'Solve your puzzles in Train. Ones you miss come back in 10 minutes, then tomorrow; ones you solve come back at growing intervals until they stick. Re-import and analyse after each session of games.'),
      h('a.btn', { href: '#/train' }, 'Go to training')),
  ));

  // Live progress in the page itself (the header indicator is small on phones).
  const onJob = ({ detail: job }) => {
    if (job.status !== 'running') return;
    const line = `${job.kind === 'import' ? 'Importing' : 'Analysing'}: ${job.done} of ${job.total} ${job.kind === 'import' ? 'month(s)' : 'game(s)'} done.`;
    (job.kind === 'import' ? status : analyseStatus).textContent = line;
    if (job.kind === 'analysis' && status.textContent.startsWith('Importing')) status.textContent = 'Imported. Now analysing them (see below).';
  };
  // Re-run the router so this view re-renders with fresh counts (and its cleanup runs).
  const onDone = () => window.dispatchEvent(new HashChangeEvent('hashchange'));
  window.addEventListener('gm:job', onJob);
  window.addEventListener('gm:job-done', onDone);
  return () => { window.removeEventListener('gm:job', onJob); window.removeEventListener('gm:job-done', onDone); };
}
