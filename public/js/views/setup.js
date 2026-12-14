// Setup: who's playing (with optional PINs), importing games, analysis, the public puzzle set, daily
// reminders, the weekly comparison and your data.
import { api, download, setPlayer, setToken, playerLabel } from '../api.js';
import { h, mount, plural } from '../dom.js';
import { getPref, setPref, THEMES, BOARD_THEMES, PIECE_SETS } from '../prefs.js';
import { createBoard, replay } from '../board.js';
import { cue } from '../feedback.js';

const DEPTHS = [
  { label: 'Quick', nodes: 60000, note: 'fast, catches clear blunders' },
  { label: 'Standard', nodes: 150000, note: 'recommended' },
  { label: 'Deep', nodes: 400000, note: 'slower, more precise' },
];
const SITE_NAME = { chesscom: 'Chess.com', lichess: 'Lichess' };

// Re-run the router so Setup redraws with fresh data; never once you've moved to another page.
const rerender = () => { if (/^#\/setup\b/.test(location.hash)) window.dispatchEvent(new HashChangeEvent('hashchange')); };

function ago(ms) {
  const mins = Math.round((Date.now() - ms) / 60000);
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

/** "Who's playing?": pick a player; players with a PIN ask for it first. */
function whoCard(state) {
  const profiles = state.profiles ?? [];
  if (!profiles.length) return null;
  const pinBox = h('div.stack');
  const choose = (p) => {
    if (p.username === state.username) { location.hash = '#/'; return; }
    if (!p.pin) { setPlayer(p.username); location.hash = '#/'; return; }
    const input = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'off', placeholder: 'PIN', maxlength: 8, style: 'max-width:140px' });
    const msg = h('p.small');
    const unlock = async (e) => {
      e.preventDefault();
      try {
        const { token } = await api('/profiles/unlock', { username: p.username, pin: input.value });
        setToken(p.username, token);
        setPlayer(p.username);
        location.hash = '#/';
      } catch (err) { msg.textContent = err.message; msg.className = 'small error'; input.select(); }
    };
    mount(pinBox, h('form.row', { onsubmit: unlock },
      h('span', `PIN for ${playerLabel(p.username)}:`), input, h('button.btn.primary', { type: 'submit' }, 'Unlock')), msg);
    input.focus();
  };
  return h('div.card.stack',
    h('h2', 'Who\'s playing?'),
    h('p.muted', state.username
      ? `This device is set to ${playerLabel(state.username)}. Each player has their own games, puzzles and progress, and each phone or computer remembers its player.`
      : 'Tap your name, or add yourself below. Each player has their own games, puzzles and progress.'),
    h('div.profiles', profiles.map((p) => h(`button.btn${p.username === state.username ? '.primary' : ''}`,
      { type: 'button', onclick: () => choose(p) }, `${p.pin ? '🔒 ' : ''}${playerLabel(p.username)} · ${plural(p.games, 'game')}`))),
    pinBox);
}

/** Set, change or remove the current player's PIN. */
function pinCard(state) {
  if (!state.username) return null;
  const me = state.profiles.find((p) => p.username === state.username);
  const input = h('input', { type: 'password', inputmode: 'numeric', autocomplete: 'new-password', placeholder: '4–8 digits', maxlength: 8, style: 'max-width:160px' });
  const msg = h('p.small');
  const save = async (pin) => {
    try {
      const r = await api('/profiles/pin', { pin });
      setToken(state.username, r.token);
      msg.textContent = pin ? 'PIN saved. Other devices will ask for it.' : 'PIN removed.';
      msg.className = 'small muted';
      setTimeout(rerender, 900);
    } catch (err) { msg.textContent = err.message; msg.className = 'small error'; }
  };
  return h('div.card.stack',
    h('h2', 'PIN'),
    h('p.muted', me?.pin
      ? 'Your profile is protected: other devices need the PIN before they can use it. Anyone on this network can still open GM itself.'
      : 'Anyone who can open GM can use any profile. Add a PIN so only you can use yours.'),
    h('form.row', { onsubmit: (e) => { e.preventDefault(); save(input.value); } },
      input, h('button.btn.primary', { type: 'submit' }, me?.pin ? 'Change PIN' : 'Set PIN'),
      me?.pin ? h('button.btn', { type: 'button', onclick: () => save(null) }, 'Remove PIN') : null),
    msg);
}

const pad = (n) => String(n).padStart(2, '0');
const b64uToBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** One notification a day, on days you haven't trained, at the hour you pick. Filled in asynchronously. */
function reminderCard(state) {
  if (!state.username) return null;
  const body = h('div.stack', h('p.muted', 'Checking this device…'));
  const msg = h('p.small');
  const say = (text, cls = 'small muted') => { msg.textContent = text; msg.className = cls; };
  const fill = async () => {
    if (!window.isSecureContext) {
      mount(body, h('p.muted', 'Reminders need GM\'s secure address. Open GM through Tailscale (the https://… .ts.net address) to turn them on; browsers don\'t allow notifications on plain Wi-Fi addresses.'));
      return;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      mount(body, h('p.muted', isIOS()
        ? 'On iPhone and iPad, add GM to your Home Screen first (Share → Add to Home Screen), open it from there, and come back to this page.'
        : 'This browser can\'t show notifications from websites.'));
      return;
    }
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    const status = sub ? await api('/push/status', { endpoint: sub.endpoint }) : { on: false };
    const hour = h('select', Array.from({ length: 17 }, (_, i) => i + 6).map((hr) =>
      h('option', { value: hr, selected: hr === (status.hour ?? 19) }, `${pad(hr)}:00`)));
    const subscribe = async () => {
      if (Notification.permission !== 'granted' && (await Notification.requestPermission()) !== 'granted') {
        say('Notifications are blocked for GM. Allow them in your browser or phone settings, then try again.', 'small error');
        return;
      }
      const { publicKey } = await api('/push/key');
      const s = sub ?? await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey) });
      await api('/push/subscribe', { subscription: s.toJSON(), hour: Number(hour.value) });
      say(`Done. You'll get a reminder at ${pad(hour.value)}:00 on days you haven't trained yet.`);
      setTimeout(rerender, 1200);
    };
    const run = (fn) => async () => { try { await fn(); } catch (err) { say(err.message, 'small error'); } };
    const turnOff = async () => {
      await api('/push/unsubscribe', { endpoint: sub.endpoint });
      await sub.unsubscribe();
      say('Reminders are off on this device.');
      setTimeout(rerender, 900);
    };
    const test = async () => { await api('/push/test', { endpoint: sub.endpoint }); say('Sent. It should appear in a few seconds.'); };
    if (status.on && status.mine) {
      mount(body,
        h('p.muted', `On for this device: a reminder at ${pad(status.hour)}:00 on days you haven't trained yet.`),
        h('div.row', h('label.field', 'Time', hour),
          h('button.btn', { type: 'button', style: 'align-self:flex-end', onclick: run(subscribe) }, 'Change time'),
          h('button.btn', { type: 'button', style: 'align-self:flex-end', onclick: run(test) }, 'Send a test'),
          h('button.btn', { type: 'button', style: 'align-self:flex-end', onclick: run(turnOff) }, 'Turn off')));
    } else if (status.on) {
      mount(body,
        h('p.muted', `This device gets reminders for ${playerLabel(status.username)}.`),
        h('div.row', h('label.field', 'Time', hour),
          h('button.btn.primary', { type: 'button', style: 'align-self:flex-end', onclick: run(subscribe) }, `Remind ${playerLabel(state.username)} instead`)));
    } else {
      mount(body,
        h('p.muted', 'One notification a day, at a time you pick, and only on days you haven\'t trained yet.'),
        h('div.row', h('label.field', 'Time', hour),
          h('button.btn.primary', { type: 'button', style: 'align-self:flex-end', onclick: run(subscribe) }, 'Turn on reminders')));
    }
  };
  fill().catch((err) => mount(body, h('p.error', `Reminders aren't available here: ${err.message}`)));
  return h('div.card.stack', h('h2', 'Daily reminder'), body, msg);
}

/** Whether your weekly numbers appear on the other players' Today page. */
function shareCard(state) {
  const me = state.profiles?.find((p) => p.username === state.username);
  if (!me || state.profiles.length < 2) return null;
  const box = h('input', { type: 'checkbox', checked: me.share_stats });
  const msg = h('p.small');
  box.addEventListener('change', async () => {
    try {
      await api('/profiles/share', { share: box.checked });
      box.defaultChecked = box.checked; // saved: not an unsaved edit
      msg.textContent = box.checked ? 'You\'re in the weekly comparison.' : 'You\'re hidden from the weekly comparison.';
      msg.className = 'small muted';
    } catch (err) { msg.textContent = err.message; msg.className = 'small error'; box.checked = !box.checked; }
  });
  return h('div.card.stack',
    h('h2', 'Weekly comparison'),
    h('label.row', { style: 'gap:8px;align-items:flex-start' }, box,
      h('span', 'Show my week (puzzles solved, days trained, games and streak) to the other players on this GM, on their Today page.')),
    msg);
}

/** Ask GM: whether a local language model is there to put Stockfish's facts into words. */
function askCard() {
  const body = h('div.stack', h('p.small.muted', 'Checking…'));
  api('/ask/status').then((s) => mount(body,
    s.available
      ? h('p', `On: questions about a position are answered in plain words by ${s.model}, running on this computer, from Stockfish's facts.`)
      : h('p', `Off: ${s.reason} Questions are still answered with Stockfish's facts, just not in plain words.`),
    s.available ? null : h('p.small.muted', 'To turn it on, install Ollama (ollama.com) on the computer that runs GM, then run: ollama pull qwen2.5:3b. GM finds it by itself. Already running llama.cpp, llama-swap, vLLM or LM Studio? Set GM_LLM_API=openai, GM_LLM_URL to its address and GM_LLM_MODEL to the model\'s name. GM_LLM=off turns it off.'),
    h('p.small.muted', 'The model only rephrases what Stockfish found; any move it mentions that Stockfish didn\'t is flagged. Nothing is sent outside this computer.')))
    .catch(() => mount(body, h('p.small.muted', 'Status unavailable.')));
  return h('div.card.stack', h('h2', 'Ask GM'), body);
}

/** Coach mode for this profile, and whether coaches may see this player's progress. */
function coachCard(state) {
  const me = state.profiles?.find((p) => p.username === state.username);
  if (!me) return null;
  const msg = h('p.small');
  const toggle = (key, checked, on, off) => {
    const box = h('input', { type: 'checkbox', checked });
    box.addEventListener('change', async () => {
      try {
        await api('/profiles/coach', { [key]: box.checked });
        box.defaultChecked = box.checked; // saved: not an unsaved edit
        msg.textContent = box.checked ? on : off;
        msg.className = 'small muted';
      } catch (err) { msg.textContent = err.message; msg.className = 'small error'; box.checked = !box.checked; }
    });
    return box;
  };
  return h('div.card.stack',
    h('h2', 'Coach mode'),
    h('label.row', { style: 'gap:8px;align-items:flex-start' },
      toggle('coach', me.coach, 'Coach mode is on: open it from Today.', 'Coach mode is off.'),
      h('span', 'I coach the other players on this GM (a parent, a teacher, a club): see how they\'re doing and set them homework.')),
    state.profiles.length > 1 ? h('label.row', { style: 'gap:8px;align-items:flex-start' },
      toggle('shareCoach', me.share_coach, 'Coaches on this GM can see your progress.', 'Coaches can no longer see your progress.'),
      h('span', 'Let coaches on this GM see my progress (skills, hung pieces, streak) and give me homework.')) : null,
    me.coach ? h('a.btn', { href: '#/coach', style: 'align-self:flex-start' }, 'Open coach mode') : null,
    msg);
}

/** Exports for the current player, and a full backup when not on the shared home network. */
function dataCard(state) {
  if (!state.username) return null;
  const msg = h('p.small');
  const get = (path) => async () => {
    try { msg.textContent = 'Preparing…'; msg.className = 'small muted'; await download(path); msg.textContent = ''; }
    catch (err) { msg.textContent = err.message; msg.className = 'small error'; }
  };
  return h('div.card.stack',
    h('h2', 'Your data'),
    h('p.muted', 'Download your games, and the puzzles made from your mistakes, as PGN files. Lichess, Chess.com and any chess program can open them.'),
    h('div.row',
      h('button.btn', { type: 'button', onclick: get('/export/games.pgn') }, 'Games (PGN)'),
      h('button.btn', { type: 'button', onclick: get('/export/puzzles.pgn') }, 'Puzzles (PGN)'),
      state.lan ? null : h('button.btn', { type: 'button', onclick: get('/backup') }, 'Full backup')),
    state.lan ? null : h('p.small.muted',
      'The full backup is the whole database: every player\'s games and progress. To restore it, stop GM and put it in place of data/gm.sqlite.',
      state.backups ? ` GM also keeps a copy of each of the last ${plural(state.backups.keep, 'day')} in ${state.backups.dir}.` : ''),
    msg);
}

// The preview plays a few moves of a real opening (the Fried Liver) so you hear a move, a capture and a check.
const PREVIEW_FEN = 'r1bqkb1r/pppp1ppp/2n2n2/4p1N1/2B1P3/8/PPPP1PPP/RNBQK2R b KQkq - 5 4';
const PREVIEW_LINE = ['d7d5', 'e4d5', 'f6d5', 'g5f7', 'e8f7', 'd1f3'];

/** Theme, board, pieces, coordinates, sound and vibration: kept on this device, applied straight away. */
function lookCard() {
  const board = createBoard({ orientation: 'w' });
  const positions = replay(PREVIEW_FEN, PREVIEW_LINE);
  let timer = null;
  const reset = () => { clearTimeout(timer); timer = null; board.show(PREVIEW_FEN); };
  const playMoves = (i = 1) => {
    if (!board.el.isConnected) return;
    if (i === 1) reset();
    const p = positions[i];
    if (!p) { timer = null; return; }
    timer = setTimeout(() => { board.show(p.fen, { lastMove: p.uci }); playMoves(i + 1); }, i === 1 ? 300 : 750);
  };
  setTimeout(() => { if (board.el.isConnected) reset(); }); // a board is built once it's on the page

  // a row of buttons, one pressed: the current choice
  const choice = (key, options, extra) => {
    const seg = h('div.seg', { role: 'group' }, options.map(([value, label, ...rest]) => h('button.btn', {
      type: 'button', 'aria-pressed': String(getPref(key) === value),
      onclick: () => {
        setPref(key, value);
        for (const b of seg.children) b.setAttribute('aria-pressed', String(b === btnFor(value)));
      },
      'data-value': value,
    }, extra?.(rest), label)));
    const btnFor = (v) => [...seg.children].find((b) => b.dataset.value === v);
    return seg;
  };
  const toggle = (key, label, note) => {
    const box = h('input', { type: 'checkbox', checked: getPref(key) !== false });
    box.addEventListener('change', () => {
      box.defaultChecked = box.checked; // saved: not an unsaved edit (Setup waits for those before redrawing)
      setPref(key, box.checked);
      if (key === 'sound' && box.checked) cue('right');
      if (key === 'haptics' && box.checked) cue('wrong');
    });
    return h('label.row', { style: 'gap:8px' }, box, h('span', label, note ? h('span.small.muted', ` ${note}`) : null));
  };
  const group = (label, ...children) => h('div.look-group', h('span.label', label), ...children);

  return h('div.card.stack',
    h('h2', 'Appearance & sound'),
    h('p.muted', 'These are saved on this device only, so each phone or computer can have its own.'),
    h('div.look',
      h('div.stack',
        group('Theme', choice('theme', THEMES)),
        group('Board', choice('board', BOARD_THEMES, ([light, dark]) =>
          h('span.swatch', { style: `background:linear-gradient(135deg, ${light} 50%, ${dark} 50%)` }))),
        group('Pieces', choice('pieces', PIECE_SETS)),
        group('On the board', toggle('coords', 'Show coordinates (a–h, 1–8)')),
        group('Sound and touch',
          toggle('sound', 'Sounds for moves and answers'),
          toggle('haptics', 'Vibrate', navigator.vibrate ? '' : '(this browser can\'t vibrate: iPhones never can)'))),
      h('div.look-preview.stack', { style: 'gap:8px' },
        board.el,
        h('button.btn', { type: 'button', style: 'width:100%;justify-content:center', onclick: () => playMoves() }, '▶ Play a few moves'))));
}

export async function render(main, { state }) {
  const status = h('p.small');
  const me = state.profiles?.find((p) => p.username === state.username);
  const site = h('select', Object.entries(SITE_NAME).map(([v, label]) => h('option', { value: v, selected: v === (me?.site ?? 'chesscom') }, label)));
  const username = h('input', { value: me?.handle ?? '', placeholder: 'username', autocomplete: 'off', required: true });
  const months = h('select', [1, 3, 6, 12, 24, 120].map((m) => h('option', { value: m, selected: m === 3 }, m === 120 ? 'All time' : `Last ${m} month${m > 1 ? 's' : ''}`)));

  const importForm = h('form.row.form-row', {
    onsubmit: async (e) => {
      e.preventDefault();
      try {
        const r = await api('/import', { site: site.value, username: username.value, months: Number(months.value) });
        const switched = r.username !== state.username;
        setPlayer(r.username);
        status.textContent = 'Importing…';
        status.className = 'small muted';
        window.dispatchEvent(new CustomEvent('gm:job-started', { detail: { form: importForm } }));
        if (switched) rerender(); // show the new player everywhere
      } catch (err) { status.textContent = err.message; status.className = 'small error'; }
    },
  },
  h('label.field', 'Site', site),
  h('label.field', 'Username', username),
  h('label.field', 'Games from', months),
  h('button.btn.primary', { type: 'submit', style: 'align-self:flex-end' }, 'Import games'));

  const g = state.games ?? { total: 0, analyzed: 0 };
  const unanalysed = (g.total ?? 0) - (g.analyzed ?? 0);
  const limit = h('select', [10, 25, 50, 100, 250, 1000].map((n) => h('option', { value: n, selected: n === 25 }, n === 1000 ? 'All' : `${n} most recent`)));
  const depth = h('select', DEPTHS.map((d, i) => h('option', { value: d.nodes, selected: i === 1 }, `${d.label} — ${d.note}`)));
  const classes = ['bullet', 'blitz', 'rapid', 'classical', 'daily'].map((c) => {
    const box = h('input', { type: 'checkbox', value: c, checked: c !== 'bullet' });
    return { box, el: h('label.row', { style: 'gap:4px' }, box, c) };
  });
  const analyseStatus = h('p.small');
  // waiting games by time control: only the ticked ones will be analysed, so count those
  const waitingBy = g.waiting ?? {};
  const waitingLine = h('p.muted');
  const analyseBtn = h('button.btn.primary', { type: 'submit' }, 'Analyse games');
  const cap = (x) => x[0].toUpperCase() + x.slice(1);
  const drawWaiting = () => {
    const ticked = classes.filter((c) => c.box.checked).map((c) => c.box.value);
    const chosen = Object.entries(waitingBy).filter(([tc]) => ticked.includes(tc)).reduce((a, [, n]) => a + n, 0);
    const other = Object.entries(waitingBy).filter(([tc, n]) => n && !ticked.includes(tc));
    const otherN = other.reduce((a, [, n]) => a + n, 0);
    const names = other.map(([tc]) => tc);
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0];
    const intro = `${plural(g.total ?? 0, 'game')} imported, ${g.analyzed ?? 0} analysed. `;
    waitingLine.textContent = intro + (!unanalysed ? 'None waiting.'
      : !chosen && otherN ? `${otherN === 1 ? 'The 1 waiting game is' : `All ${otherN} waiting games are`} ${list}: tick ${names.map(cap).join(' and ')} to analyse ${otherN === 1 ? 'it' : 'them'}.`
      : `${chosen} waiting in the ticked time controls${otherN ? ` (and ${otherN} ${list} not ticked)` : ''}.`);
    analyseBtn.disabled = !state.username || chosen === 0;
  };
  for (const c of classes) c.box.addEventListener('change', drawWaiting);
  drawWaiting();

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
        window.dispatchEvent(new CustomEvent('gm:job-started', { detail: { form: analyseForm } }));
      } catch (err) { analyseStatus.textContent = err.message; analyseStatus.className = 'small error'; }
    },
  },
  h('div.row.form-row', h('label.field', 'Games', limit), h('label.field', 'Depth', depth)),
  h('div.row', h('span.small.muted', 'Time controls:'), classes.map((c) => c.el)),
  h('div.row',
    analyseBtn,
    state.job?.status === 'running' ? h('button.btn', { type: 'button', onclick: () => api('/job/cancel', {}) }, 'Stop job') : null),
  analyseStatus);

  const pub = state.publicPuzzles ?? { total: 0 };
  const pubStatus = h('p.small');
  const syncLine = state.syncHours
    ? `New games are fetched and analysed automatically every ${state.syncHours === 1 ? 'hour' : `${state.syncHours} hours`}${me?.last_sync_at ? ` (last time ${ago(me.last_sync_at)})` : ''}.`
    : 'Automatic syncing is off (GM_SYNC_HOURS=0).';

  mount(main, h('div.stack',
    h('h1', 'Setup'),
    state.locked ? h('div.card', h('p.error', `${playerLabel(state.locked)} is protected with a PIN. Tap the name below and enter it.`)) : null,
    whoCard(state),
    h('div.card.stack',
      h('h2', state.username ? '1. Import games' : '1. Add yourself'),
      h('p.muted', 'GM downloads public games from Chess.com or Lichess (nothing else leaves this computer), then has Stockfish analyse up to 50 of the newest non-bullet games. A new username adds a new player.'),
      importForm, status,
      state.username ? h('p.small.muted', syncLine) : null),
    h('div.card.stack',
      h('h2', '2. Analyse more with Stockfish'),
      waitingLine,
      h('p.muted', `Stockfish runs locally on ${plural(state.workers, 'core')}; a blitz game takes about 10–30 seconds per core.`),
      h('p.muted', 'Every mistake or blunder becomes a puzzle from that exact position, and the insights page finds the patterns.'),
      analyseForm),
    h('div.card.stack',
      h('h2', '3. Extra puzzles from Lichess'),
      h('p.muted', pub.total
        ? `${pub.total.toLocaleString()} Lichess puzzles are installed. When you have no puzzles of your own due, Train serves ones that match your weak spots and rating.`
        : 'When you run out of puzzles from your own games, Train can serve puzzles from the free Lichess puzzle database, picked to match your weak spots and rating. This downloads about 300 MB once and keeps a selection of about 30,000.'),
      h('div.row',
        h('button.btn', { type: 'button', onclick: async () => {
          try {
            await api('/public-puzzles/install', {});
            pubStatus.textContent = 'Downloading… this takes a few minutes.';
            pubStatus.className = 'small muted';
            window.dispatchEvent(new Event('gm:job-started'));
          } catch (err) { pubStatus.textContent = err.message; pubStatus.className = 'small error'; }
        } }, pub.total ? 'Update puzzle set' : 'Download puzzle set')),
      pubStatus),
    lookCard(),
    pinCard(state),
    reminderCard(state),
    shareCard(state),
    coachCard(state),
    askCard(),
    dataCard(state),
  ));

  // Live progress in the page itself (the header indicator is small on phones).
  const onJob = ({ detail: job }) => {
    if (job.status !== 'running') return;
    if (job.kind === 'puzzles') { pubStatus.textContent = job.message; return; }
    const what = { import: 'Importing', sync: 'Syncing' }[job.kind];
    if (what) status.textContent = `${what}: ${job.message}`;
    else {
      analyseStatus.textContent = `Analysing: ${job.done} of ${plural(job.total, 'game')} done.`;
      if (status.textContent.startsWith('Importing')) status.textContent = 'Imported. Now analysing them (see below).';
    }
  };
  // When a job finishes, redraw with fresh counts, but not over something you're typing or have changed:
  // then wait until you leave the field.
  const editing = () => [...main.querySelectorAll('input, select, textarea')].some((el) => el === document.activeElement
    || (el.type === 'checkbox' || el.type === 'radio' ? el.checked !== el.defaultChecked
      : el.tagName === 'SELECT' ? el.selectedIndex !== Math.max(0, [...el.options].findIndex((o) => o.defaultSelected))
      : el.value !== el.defaultValue));
  let waiting = false;
  const onDone = () => { if (editing()) waiting = true; else rerender(); };
  // starting a job submits its form: what was chosen in that form (only) is no longer an unsaved change
  const onStarted = (e) => {
    const form = e.detail?.form;
    if (!form || !main.contains(form)) return;
    for (const el of form.querySelectorAll('input, select, textarea')) {
      if (el.tagName === 'SELECT') for (const o of el.options) o.defaultSelected = o.selected;
      else if (el.type === 'checkbox' || el.type === 'radio') el.defaultChecked = el.checked;
      else if (el.type !== 'password') el.defaultValue = el.value;
    }
  };
  window.addEventListener('gm:job-started', onStarted);
  const onBlur = () => setTimeout(() => { if (waiting && !editing()) { waiting = false; rerender(); } }, 0);
  window.addEventListener('gm:job', onJob);
  window.addEventListener('gm:job-done', onDone);
  main.addEventListener('focusout', onBlur);
  return () => {
    window.removeEventListener('gm:job', onJob); window.removeEventListener('gm:job-done', onDone);
    window.removeEventListener('gm:job-started', onStarted); main.removeEventListener('focusout', onBlur);
  };
}
