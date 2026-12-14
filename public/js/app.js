// Hash router, global job indicator.
import { api, currentPlayer, setPlayer, playerLabel } from './api.js';
import { h, mount, clearShortcuts, allShortcuts, isTyping } from './dom.js';
import { destroyDetachedBoards } from './board.js';
import { applyPrefs } from './prefs.js';
// static, not imported on demand: Train must open with no network, and nothing here is cached for offline use
import { safeStorage, isNetworkError, readQueue, remaining, readOutbox } from './train-logic.js';
import './feedback.js'; // unlocks sound on the first tap, so the first move on any page can be heard

applyPrefs();
// another tab changed the look: follow it
addEventListener('storage', (e) => { if (e.key === 'gm.prefs') { applyPrefs(); dispatchEvent(new CustomEvent('gm:prefs', { detail: {} })); } });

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
  friends: () => import('./views/friends.js'),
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

// The last good /api/state, so Train can still open with no network (it has puzzles kept on the device).
const STATE_KEY = 'gm.lastState';
function rememberState(state) {
  // only what Train needs: other players on this device needn't see the rest
  try { localStorage.setItem(STATE_KEY, JSON.stringify({ username: state.username ?? null, rating: state.rating ?? null })); } catch { /* blocked or full */ }
}
/** State to open Train with while offline: only when the player chosen here has puzzles or answers kept. */
async function offlineState(name, e) {
  if (name !== 'train') return null;
  const user = currentPlayer();
  if (!user) return null;
  if (!isNetworkError(e)) return null;
  const store = safeStorage();
  if (!remaining(readQueue(store, user)).length && !readOutbox(store, user).length) return null;
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(STATE_KEY) ?? 'null'); } catch { /* blocked or bad */ }
  return { ...(cached?.username === user ? cached : {}), username: user, job: null, offline: true };
}

/**
 * Load Train's code once the page is up, so it's in memory if the network drops later: static files
 * aren't cached for offline use, and a Train never opened this visit couldn't load without a network.
 */
let warmed = false;
function warmTrain() {
  if (warmed) return;
  warmed = true;
  const load = () => VIEWS.train().catch(() => { warmed = false; }); // try again after the next page
  if (typeof requestIdleCallback === 'function') requestIdleCallback(load, { timeout: 5000 }); else setTimeout(load, 2000);
}

async function router() {
  const id = ++renderId;
  cleanup?.();
  cleanup = null;
  clearShortcuts(); // the next view lists its own
  closeHelp();
  const top = scrollTarget();
  const [path, qs = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [name, ...rest] = path.split('/');
  const tab = { game: 'games', openings: 'learn', safe: 'train', coach: '', friends: '' }[name] ?? name;
  for (const a of document.querySelectorAll('nav a, a.settings')) {
    a.classList.toggle('active', a.getAttribute('href').replace(/^#\/?/, '') === tab);
  }
  try {
    let state;
    try {
      state = await api('/state', undefined, { timeoutMs: 10000 }); // a host that's asleep shouldn't hang the page
      rememberState(state);
    } catch (e) {
      // no network: Train still works from the puzzles kept on this device; other pages show the error
      state = await offlineState(name, e);
      if (!state) throw e;
      if (id !== renderId) return;
    }
    if (!state.offline) {
      checkVersion(state.version);
      showJob(state.job, state.username);
      if (!state.username && !state.locked && currentPlayer()) setPlayer(null); // that player no longer exists here
    }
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
    if (!state.offline) warmTrain();
  } catch (e) {
    if (id !== renderId) return;
    mount(main, h('div.card', h('h2', 'Something went wrong'), h('p.error', e.message)));
  }
}

// ---- background job indicator ----
let lastStatus = null;
let seenFinished; // startedAt of the last finished job we know about (undefined until the first poll)
const SHOW_FINISHED_MS = { done: 10_000, cancelled: 10_000, error: 20_000 }; // then the header is yours again
let hideTimer = null;
function showJob(job, me) {
  const running = job?.status === 'running';
  // A job counts as newly finished when we see it finished for the first time, even if it
  // started and ended between two polls (a small import takes about a second).
  const finishedNow = job && !running && job.status !== 'idle' && seenFinished !== undefined && job.startedAt !== seenFinished;
  if (job && !running) seenFinished = job.startedAt ?? null;
  lastStatus = job?.status ?? null;
  // only the player a job is for hears about it (the puzzle download is for everyone); an automatic sync
  // that found nothing new says nothing; a finished job shows its result for a few seconds, then goes
  const mine = !job?.username || job.username === me;
  const left = running ? Infinity : (SHOW_FINISHED_MS[job?.status] ?? 0) - (job?.finishedAgo ?? 0);
  clearTimeout(hideTimer);
  if (!job || job.status === 'idle' || !mine) { jobEl.hidden = true; return; }
  if (!running && job.quiet) { jobEl.hidden = true; return; }
  jobEl.hidden = !running && left <= 0;
  if (!jobEl.hidden && !running) hideTimer = setTimeout(() => { jobEl.hidden = true; }, left);
  if (!jobEl.hidden) {
    mount(jobEl,
      running ? h('progress', { max: job.total || 1, value: job.done }) : null,
      h('span', running ? (job.kind === 'puzzles' ? `Puzzles ${job.done}%` : `${{ import: 'Importing', sync: 'Syncing' }[job.kind] ?? 'Analysing'} ${job.done}/${job.total}`) : job.status === 'error' ? `Error: ${job.error}` : job.message),
    );
  }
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
const BUSY = /^#\/(play|train|safe|learn\/.|game\/|friends\/.)/;
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  api('/state').then((s) => { checkVersion(s.version); if (updateReady && !BUSY.test(location.hash)) location.reload(); }, () => {});
});

let pollTimer = null;
async function poll() {
  clearTimeout(pollTimer);
  try { const s = await api('/state'); checkVersion(s.version); showJob(s.job, s.username); } catch { /* server restarting */ }
  pollTimer = setTimeout(poll, lastStatus === 'running' ? 1500 : 5000);
}
// Views fire this after starting a job so progress shows up straight away.
window.addEventListener('gm:job-started', () => setTimeout(poll, 300));

// ---- "?" shows the keyboard shortcuts (desktop: phones have no keyboard to press it with) ----
const GLOBAL_KEYS = [{ key: '?', label: 'Show or hide this list' }, { key: 'Esc', label: 'Close it' }];
let help = null;
function closeHelp() { help?.remove(); help = null; }
function openHelp() {
  const section = (title, keys) => [h('h3', title), h('dl', keys.map((k) => [h('dt', h('kbd.kbd', k.key)), h('dd', k.label)]))];
  const views = allShortcuts();
  help = h('div.kbd-help', { onclick: (e) => { if (e.target === help) closeHelp(); } },
    h('div.card', { role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Keyboard shortcuts' },
      h('div.row', { style: 'justify-content:space-between' }, h('h2', { style: 'margin:0' }, 'Keyboard shortcuts'),
        h('button.btn', { type: 'button', onclick: closeHelp, 'aria-label': 'Close' }, '✕')),
      views.length ? views.map(([name, keys]) => section(name, keys)) : h('p.muted', { style: 'margin-top:12px' }, 'This page has no shortcuts of its own.'),
      section('Everywhere', GLOBAL_KEYS)));
  document.body.append(help);
  help.querySelector('button')?.focus();
}
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && help) { e.preventDefault(); closeHelp(); return; }
  if (e.key !== '?' || isTyping(e)) return;
  e.preventDefault();
  if (help) closeHelp(); else openHelp();
});

window.addEventListener('hashchange', router);
router();
poll();
