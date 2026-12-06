// Hash router, global job indicator.
import { api, currentPlayer, setPlayer, playerLabel } from './api.js';
import { h, mount } from './dom.js';

const VIEWS = {
  '': () => import('./views/today.js'),
  insights: () => import('./views/insights.js'),
  train: () => import('./views/train.js'),
  games: () => import('./views/games.js'),
  game: () => import('./views/review.js'),
  learn: () => import('./views/learn.js'),
  openings: () => import('./views/openings.js'),
  play: () => import('./views/play.js'),
  setup: () => import('./views/setup.js'),
  safe: () => import('./views/safe.js'),
  coach: () => import('./views/coach.js'),
};

const main = document.getElementById('view');
const jobEl = document.getElementById('job');
let cleanup = null;
let renderId = 0;

async function router() {
  const id = ++renderId;
  cleanup?.();
  cleanup = null;
  const [path, qs = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [name, ...rest] = path.split('/');
  const tab = { game: 'games', openings: 'learn', safe: 'train', coach: '' }[name] ?? name;
  for (const a of document.querySelectorAll('nav a, a.settings')) {
    a.classList.toggle('active', a.getAttribute('href').replace(/^#\/?/, '') === tab);
  }
  try {
    const state = await api('/state');
    checkVersion(state.version);
    showJob(state.job);
    if (!state.username && !state.locked && currentPlayer()) setPlayer(null); // that player no longer exists here
    const who = document.getElementById('who');
    who.hidden = !state.username;
    who.textContent = playerLabel(state.username);
    if (!state.username && !['setup', 'play'].includes(name)) {
      location.hash = '#/setup';
      return;
    }
    const load = VIEWS[name] ?? VIEWS[''];
    const view = await load();
    if (id !== renderId) return;
    mount(main, h('p.muted', 'Loading…'));
    cleanup = (await view.render(main, { params: new URLSearchParams(qs), rest, state })) ?? null;
  } catch (e) {
    mount(main, h('div.card', h('h2', 'Something went wrong'), h('p.error', e.message)));
  }
}

// ---- background job indicator ----
let lastStatus = null;
let seenFinished; // startedAt of the last finished job we know about (undefined until the first poll)
function showJob(job) {
  const running = job?.status === 'running';
  // A job counts as newly finished when we see it finished for the first time, even if it
  // started and ended between two polls (a small import takes about a second).
  const finishedNow = job && !running && job.status !== 'idle' && seenFinished !== undefined && job.startedAt !== seenFinished;
  if (job && !running) seenFinished = job.startedAt ?? null;
  lastStatus = job?.status ?? null;
  if (!job || job.status === 'idle') { jobEl.hidden = true; return; }
  jobEl.hidden = false;
  mount(jobEl,
    running ? h('progress', { max: job.total || 1, value: job.done }) : null,
    h('span', running ? (job.kind === 'puzzles' ? `Puzzles ${job.done}%` : `${{ import: 'Importing', sync: 'Syncing' }[job.kind] ?? 'Analysing'} ${job.done}/${job.total}`) : job.status === 'error' ? `Error: ${job.error}` : job.message),
  );
  window.dispatchEvent(new CustomEvent('gm:job', { detail: job }));
  if (finishedNow) window.dispatchEvent(new CustomEvent('gm:job-done', { detail: job }));
}

// ---- updates: phones (especially home-screen apps) keep old code loaded for days ----
let loadedVersion = null;
let updateReady = false;
function checkVersion(version) {
  if (!version) return;
  loadedVersion ??= version;
  if (version === loadedVersion || updateReady) return;
  updateReady = true;
  const bar = h('button.update', { onclick: () => location.reload() }, 'GM was updated — tap to reload');
  document.body.append(bar);
}
// Coming back to the app is a safe moment to switch to the new version without asking.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') api('/state').then((s) => { checkVersion(s.version); if (updateReady) location.reload(); }, () => {});
});

let pollTimer = null;
async function poll() {
  clearTimeout(pollTimer);
  try { const s = await api('/state'); checkVersion(s.version); showJob(s.job); } catch { /* server restarting */ }
  pollTimer = setTimeout(poll, lastStatus === 'running' ? 1500 : 5000);
}
// Views fire this after starting a job so progress shows up straight away.
window.addEventListener('gm:job-started', () => setTimeout(poll, 300));

window.addEventListener('hashchange', router);
router();
poll();
