// Hash router, global job indicator.
import { api, currentPlayer, setPlayer, playerLabel } from './api.js';
import { h, mount } from './dom.js';
import { destroyDetachedBoards } from './board.js';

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

// Scroll positions. A new page opens at the top; Back and Forward return to where you were on that page;
// a view re-rendering itself (same history entry) keeps your place. Each history entry gets a number in
// history.state so the three cases can be told apart (popstate also fires for ordinary link taps).
try { history.scrollRestoration = 'manual'; } catch { /* old browsers restore it themselves */ }
// Numbers start from the clock, so they stay unique across reloads even where sessionStorage is blocked;
// the saved positions are kept in sessionStorage (when it works) so Back still finds them after a reload.
let lastEntry = Date.now();
let scrolls = new Map();
try { scrolls = new Map(JSON.parse(sessionStorage.getItem('gm.scrolls') ?? '[]')); } catch { /* blocked or bad */ }
const saveScrolls = () => {
  try { sessionStorage.setItem('gm.scrolls', JSON.stringify([...scrolls].slice(-50))); } catch { /* blocked */ }
};
let entry = null;
addEventListener('pagehide', () => { if (entry != null) { scrolls.set(entry, scrollY); saveScrolls(); } });

function scrollTarget() {
  if (entry != null) { scrolls.delete(entry); scrolls.set(entry, scrollY); saveScrolls(); } // newest last
  let idx = history.state?.gmEntry;
  const fresh = idx == null;
  if (fresh) {
    idx = ++lastEntry;
    history.replaceState({ ...(history.state ?? {}), gmEntry: idx }, '');
  }
  const same = idx === entry;
  entry = idx;
  return fresh ? 0 : same ? scrollY : scrolls.get(idx) ?? 0;
}

async function router() {
  const id = ++renderId;
  cleanup?.();
  cleanup = null;
  const top = scrollTarget();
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
    // each render gets its own element: a slow view that finishes after you've moved on writes into an
    // element no longer on the page, instead of over the page you're on
    // a page that starts something new on every visit (a puzzle, a game) opens at the top, even on Back:
    // the old scroll position belonged to something else and would hide the new board under the header
    const fresh = typeof view.freshEachVisit === 'function' ? view.freshEachVisit(rest) : view.freshEachVisit;
    const restore = fresh ? 0 : top;
    const host = h('div', h('p.muted', 'Loading…'));
    mount(main, host);
    destroyDetachedBoards();
    if (restore === 0) scrollTo(0, 0);
    const done = (await view.render(host, { params: new URLSearchParams(qs), rest, state })) ?? null;
    if (id !== renderId) { done?.(); destroyDetachedBoards(); return; } // you left while it loaded: stop it now
    cleanup = done;
    if (restore) scrollTo(0, restore);
  } catch (e) {
    if (id !== renderId) return;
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
// Not in the middle of a game, a puzzle or a drill, though: there the update bar waits for a tap instead.
const BUSY = /^#\/(play|train|safe|learn\/.|game\/)/;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  api('/state').then((s) => { checkVersion(s.version); if (updateReady && !BUSY.test(location.hash)) location.reload(); }, () => {});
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
