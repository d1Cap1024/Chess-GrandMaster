// Local web server: JSON API + static frontend. Run with `npm start`.
import { createServer } from 'node:http';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { openDb } from './db.js';
import { fetchRecentGames } from './chesscom.js';
import { fetchLichessGames, lichessKey } from './lichess.js';
import { analyseGame, DEFAULTS } from './analysis.js';
import { Engine, EnginePool } from './engine.js';
import { schedule } from './srs.js';
import { computeInsights } from './insights.js';
import { repertoireReport } from './repertoire.js';
import { openingNode } from './openings.js';
import { scoreToCp, moverWin } from './evaluate.js';
import { ALL_LESSON_IDS } from '../public/js/curriculum.js';
import { downloadPuzzleSample, toTrainPuzzle, TAG_THEMES } from './publicPuzzles.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.env.PORT ?? 5177);
const HOST = process.env.HOST ?? '127.0.0.1';
const WORKERS = Number(process.env.GM_WORKERS ?? Math.max(1, Math.min(8, availableParallelism() - 2)));

const store = openDb(process.env.GM_DB ?? join(ROOT, 'data', 'gm.sqlite'));
let pool = null;
let checker = null; // dedicated engine for interactive puzzle checks

/** The one background job (import or analysis) and its progress. */
let job = { kind: null, status: 'idle', done: 0, total: 0, message: '', error: null };
let cancelRequested = false;
const DEFAULT_CLASSES = ['blitz', 'rapid', 'classical', 'daily']; // bullet is too fast to learn much from
const SYNC_HOURS = Number(process.env.GM_SYNC_HOURS ?? 6); // 0 turns automatic syncing off

function startJob(kind, total, run) {
  if (job.status === 'running') throw httpError(409, `A ${job.kind} job is already running`);
  cancelRequested = false;
  job = { kind, status: 'running', done: 0, total, message: '', error: null, startedAt: Date.now() };
  run()
    .then(() => { job.status = cancelRequested ? 'cancelled' : 'done'; })
    .catch((e) => { job.status = 'error'; job.error = e.message; console.error(e); });
}

// ---- players and PINs ----
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

function hashPin(pin) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${scryptSync(pin, salt, 32).toString('hex')}`;
}
function pinMatches(pin, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(scryptSync(pin, salt, 32), Buffer.from(hash, 'hex'));
}

/** The player a request names in X-GM-User, and whether it may act as them (PIN-protected players need a token). */
function identify(req) {
  const u = String(req.headers['x-gm-user'] ?? '').trim().toLowerCase();
  const p = u ? store.profile(u) : null;
  if (!p) return { user: null, locked: false };
  if (!p.pin_hash) return { user: u, locked: false };
  const token = String(req.headers['x-gm-token'] ?? '');
  return token && store.hasSession(u, sha256(token)) ? { user: u, locked: false } : { user: null, locked: u };
}
const playerOf = (req) => identify(req).user;

// Five wrong PINs lock that player for ten minutes.
const failures = new Map();
function checkLockout(u) {
  const f = failures.get(u);
  if (f && f.count >= 5 && Date.now() - f.at < 10 * 60_000) throw httpError(429, 'Too many wrong PINs. Try again in 10 minutes.');
}
function noteFailure(u) {
  const f = failures.get(u);
  failures.set(u, { count: f && Date.now() - f.at < 10 * 60_000 ? f.count + 1 : 1, at: Date.now() });
}

function need(user) {
  if (!user) throw httpError(400, 'Choose who is playing in Setup first');
  return user;
}

/** Current rating in the time control the player uses most (suggests levels and puzzle difficulty). */
function currentRating(u) {
  return store.get(`SELECT user_elo FROM games WHERE username = ? AND rated = 1 AND time_class = (
      SELECT time_class FROM games WHERE username = ? AND rated = 1 GROUP BY time_class ORDER BY COUNT(*) DESC LIMIT 1)
    ORDER BY end_time DESC LIMIT 1`, u, u)?.user_elo ?? null;
}

function httpError(status, message) { return Object.assign(new Error(message), { status }); }

const routes = [];
const route = (method, pattern, handler) => routes.push({ method, pattern, handler });

/** Newest modification time in public/, so open pages can tell they're running old code. */
async function frontendVersion() {
  const files = await readdir(join(ROOT, 'public'), { recursive: true });
  const times = await Promise.all(files.map((f) => stat(join(ROOT, 'public', f)).then((s) => s.mtimeMs, () => 0)));
  return String(Math.round(Math.max(0, ...times)));
}

route('GET', /^\/api\/state$/, async (_, __, ___, u, req) => {
  return {
    locked: identify(req).locked || null,
    syncHours: SYNC_HOURS,
    version: await frontendVersion(),
    username: u,
    profiles: store.profiles(),
    job,
    workers: WORKERS,
    counts: u ? store.puzzleCounts(u) : null,
    games: u ? store.get(`SELECT COUNT(*) AS total, SUM(analyzed_at IS NOT NULL) AS analyzed FROM games WHERE username = ?`, u) : null,
    rating: u ? currentRating(u) : null,
    publicPuzzles: { total: store.publicCount() },
  };
});

/** Fetch a player's recent games from their site, then analyse the new ones. Runs inside the current job. */
async function importAndAnalyse(key, { months, analyse = true }) {
  const p = store.profile(key);
  const label = p.site === 'lichess' ? `${p.handle} (Lichess)` : p.handle;
  store.markSynced(key);
  job.message = `Fetching ${months} month(s) of games for ${label}…`;
  const games = p.site === 'lichess'
    ? await fetchLichessGames(p.handle, { months, onGame: (n) => { job.done = n; job.total = n; } })
    : await fetchRecentGames(p.handle, { months, onMonth: (done, total) => { job.done = done; job.total = total; } });
  const added = store.insertGames(games);
  job.message = `Imported ${added} new game(s) for ${label} (${games.length} found).`;
  // Go straight on to analysing them, so one tap gets you puzzles and insights.
  const rows = analyse ? store.unanalyzedGames(key, { limit: 50, timeClasses: DEFAULT_CLASSES }) : [];
  if (rows.length && !cancelRequested) {
    Object.assign(job, { kind: 'analysis', done: 0, total: rows.length });
    await analyseRows(rows, DEFAULTS.nodes);
  }
}

route('POST', /^\/api\/import$/, async (_, body, __, user) => {
  const site = body.site === 'lichess' ? 'lichess' : 'chesscom';
  const name = String(body.username ?? '').trim();
  if (!/^[A-Za-z0-9_-]{2,40}$/.test(name)) throw httpError(400, `That does not look like a ${site === 'lichess' ? 'Lichess' : 'Chess.com'} username`);
  const key = site === 'lichess' ? lichessKey(name) : name.toLowerCase();
  const existing = store.profile(key);
  if (existing?.pin_hash && user !== key) throw httpError(403, `${key} is protected with a PIN. Choose them in "Who's playing?" first.`);
  const months = Math.max(1, Math.min(120, Number(body.months ?? 3)));
  store.addProfile(key, { site, handle: name });
  startJob('import', months, () => importAndAnalyse(key, { months, analyse: body.analyse !== false }));
  return { ok: true, username: key };
});

// ---- automatic sync: every few hours, fetch and analyse each player's new games ----
function syncDue() {
  if (!SYNC_HOURS || job.status === 'running') return;
  const cutoff = Date.now() - SYNC_HOURS * 3_600_000;
  const next = store.profiles().find((p) => (p.last_sync_at ?? 0) < cutoff);
  if (!next) return;
  // two months, so a sync just after the 1st still sees the end of last month
  try { startJob('sync', 2, () => importAndAnalyse(next.username, { months: 2 })); } catch { /* a job started meanwhile */ }
}
if (SYNC_HOURS) {
  setTimeout(syncDue, 60_000).unref();
  setInterval(syncDue, 10 * 60_000).unref();
}

route('POST', /^\/api\/profiles\/unlock$/, (_, body) => {
  const u = String(body.username ?? '').toLowerCase();
  const p = store.profile(u);
  if (!p?.pin_hash) throw httpError(404, 'No PIN is set for that player');
  checkLockout(u);
  if (!pinMatches(String(body.pin ?? ''), p.pin_hash)) { noteFailure(u); throw httpError(403, 'Wrong PIN'); }
  failures.delete(u);
  const token = randomBytes(24).toString('hex');
  store.addSession(u, sha256(token));
  return { token };
});

route('POST', /^\/api\/profiles\/pin$/, (_, body, __, user) => {
  const u = need(user);
  if (body.pin == null || body.pin === '') { store.setPinHash(u, null); return { ok: true, token: null }; }
  const pin = String(body.pin);
  if (!/^\d{4,8}$/.test(pin)) throw httpError(400, 'Use 4 to 8 digits');
  store.setPinHash(u, hashPin(pin));
  const token = randomBytes(24).toString('hex'); // keep this device signed in
  store.addSession(u, sha256(token));
  return { ok: true, token };
});

route('POST', /^\/api\/analyze$/, async (_, body, __, user) => {
  const u = need(user);
  const limit = Math.max(1, Math.min(1000, Number(body.limit ?? 50)));
  const timeClasses = Array.isArray(body.timeClasses) && body.timeClasses.length ? body.timeClasses : null;
  const rows = body.gameId
    ? [store.get('SELECT * FROM games WHERE id = ? AND username = ?', String(body.gameId), u)].filter(Boolean)
    : store.unanalyzedGames(u, { limit, timeClasses });
  if (!rows.length) throw httpError(400, 'No unanalysed games match. Import more games first.');
  const nodes = Number(body.nodes ?? DEFAULTS.nodes);
  startJob('analysis', rows.length, () => analyseRows(rows, nodes));
  return { ok: true };
});

/** Analyse games inside the running job, updating its progress. */
async function analyseRows(rows, nodes) {
  pool ??= new EnginePool(WORKERS);
  job.message = `Analysing ${rows.length} game(s) with ${WORKERS} engine(s)…`;
  await Promise.all(rows.map((row) => pool.withEngine(async (engine) => {
    if (cancelRequested) return;
    const result = await analyseGame(store.gameForAnalysis(row), engine, { nodes });
    store.saveAnalysis(row.id, result);
    job.done++;
  })));
  job.message = `Analysed ${job.done} game(s).`;
}

route('POST', /^\/api\/job\/cancel$/, () => { cancelRequested = true; return { ok: true }; });

route('GET', /^\/api\/insights$/, (_, __, ___, u) => computeInsights(store, need(u)));

route('GET', /^\/api\/games$/, (_, __, ___, u) => store.listGames(need(u)));

route('GET', /^\/api\/games\/([^/]+)$/, (m, _, __, u) => {
  const g = store.getGame(decodeURIComponent(m[1]));
  if (!g || g.game.username !== need(u)) throw httpError(404, 'Game not found');
  return g;
});

route('GET', /^\/api\/puzzles\/next$/, (_, __, query, u) => {
  const filter = { phase: query.get('phase'), tag: query.get('tag'), opening: query.get('opening') };
  const own = store.nextPuzzle(need(u), { filter });
  const counts = store.puzzleCounts(u);
  if (own || filter.phase || filter.opening) return { puzzle: own, counts };
  // Nothing of your own due: a Lichess puzzle that trains your most common mistakes.
  const tags = filter.tag ? [filter.tag] : store.all(`SELECT t.value AS tag, COUNT(*) AS n
    FROM puzzles p JOIN games g ON g.id = p.game_id, json_each(p.tags) t WHERE g.username = ?
    GROUP BY t.value ORDER BY n DESC LIMIT 3`, u).map((r) => r.tag);
  const themes = [...new Set(tags.flatMap((t) => TAG_THEMES[t] ?? []))];
  // a little above your rating; Lichess puzzle ratings run higher than game ratings at the bottom
  const rating = (currentRating(u) ?? 1000) + 300;
  const row = store.publicCount() ? store.nextPublic(u, { rating, themes }) : null;
  return { puzzle: row ? toTrainPuzzle(row) : null, counts, publicInstalled: store.publicCount() > 0 };
});

route('POST', /^\/api\/public\/([\w-]+)\/attempt$/, async (m, body, _, user) => {
  const u = need(user);
  const row = store.getPublic(u, m[1].replace(/^L-/, ''));
  if (!row) throw httpError(404, 'Puzzle not found');
  const p = toTrainPuzzle(row);
  let verdict;
  if (body.giveUp) verdict = { correct: false, how: 'gave-up' };
  else {
    const uci = String(body.uci ?? '');
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw httpError(400, 'Bad move');
    verdict = await judgePublic(p, uci);
  }
  if (body.retry) return verdict;
  const next = schedule(row, verdict.correct);
  store.recordPublicAttempt(u, row.id, { correct: verdict.correct, ms: body.ms, schedule: next });
  return { ...verdict, schedule: next };
});

/** Lichess puzzles accept only their move (or any mate in one). Wrong moves still get the engine's view. */
async function judgePublic(p, uci) {
  if (p.solutions.includes(uci)) return { correct: true, how: 'solution' };
  const chess = new Chess(p.fen);
  let move;
  try { move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); }
  catch { throw httpError(400, 'Illegal move'); }
  if (chess.isCheckmate()) return { correct: true, how: 'mate' };
  checker ??= await new Engine().init();
  const r = await checker.analyse(chess.fen(), { nodes: 300_000 });
  const score = r.lines[0]?.score ?? { cp: 0 };
  const win = moverWin(scoreToCp(score), p.color);
  const matedIn = score.mate != null && win < 50 ? Math.abs(score.mate) : null;
  return { correct: false, how: 'engine', winAfter: win, san: move.san, captured: move.captured ?? null, matedIn,
    reply: describeReply(chess.fen(), r.lines[0]?.pv?.[0]) };
}

route('POST', /^\/api\/public-puzzles\/install$/, () => {
  startJob('puzzles', 100, async () => {
    job.message = 'Downloading the Lichess puzzle database…';
    const rows = await downloadPuzzleSample({
      onProgress: (bytes, total) => {
        job.done = total ? Math.round((100 * bytes) / total) : 0;
        job.message = `Downloading Lichess puzzles: ${Math.round(bytes / 1e6)}${total ? ` of ${Math.round(total / 1e6)}` : ''} MB`;
      },
      shouldStop: () => cancelRequested,
    });
    if (cancelRequested) return;
    store.replacePublicPuzzles(rows);
    job.done = 100;
    job.message = `Installed ${rows.length.toLocaleString()} Lichess puzzles.`;
  });
  return { ok: true };
});

route('GET', /^\/api\/puzzles\/(\d+)$/, (m, _, __, u) => {
  const p = store.getPuzzle(Number(m[1]));
  if (!p || p.owner !== need(u)) throw httpError(404, 'Puzzle not found');
  return p;
});

/** Is `uci` a good answer to puzzle `p`? Unknown moves are checked with the engine. */
/** The opponent's reply `uci` in `fen`, described for feedback. */
function describeReply(fen, uci) {
  if (!uci) return null;
  try {
    const chess = new Chess(fen);
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return { uci, san: m.san, captured: m.captured ?? null, check: chess.inCheck(), mate: chess.isCheckmate() };
  } catch { return null; }
}

async function judgeMove(p, uci) {
  if (p.solutions.includes(uci)) return { correct: true, how: 'solution' };
  const chess = new Chess(p.fen);
  let move;
  try { move = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }); }
  catch { throw httpError(400, 'Illegal move'); }
  if (chess.isCheckmate()) return { correct: true, how: 'mate' };
  const mine = { san: move.san, captured: move.captured ?? null };
  if (uci === p.played_uci) {
    return { correct: false, how: 'repeated-game-move', ...mine, winAfter: p.win_after_played, reply: describeReply(chess.fen(), p.refutation?.uci?.[0]) };
  }
  checker ??= await new Engine().init();
  const r = await checker.analyse(chess.fen(), { nodes: DEFAULTS.puzzleNodes });
  const score = r.lines[0]?.score ?? { cp: 0 };
  const win = moverWin(scoreToCp(score), p.color);
  const correct = win >= p.win_after_best - 5;
  const matedIn = score.mate != null && win < 50 ? Math.abs(score.mate) : null;
  return { correct, how: 'engine', winAfter: win, ...mine, matedIn, reply: describeReply(chess.fen(), r.lines[0]?.pv?.[0]) };
}

route('POST', /^\/api\/puzzles\/(\d+)\/attempt$/, async (m, body, _, u) => {
  const p = store.getPuzzle(Number(m[1]));
  if (!p || p.owner !== need(u)) throw httpError(404, 'Puzzle not found');
  const uci = String(body.uci ?? '');
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw httpError(400, 'Bad move');
  const verdict = await judgeMove(p, uci);
  // Retries after a miss are judged but not recorded: the first try decides the schedule.
  if (body.retry) return verdict;
  const next = schedule(p, verdict.correct);
  store.recordAttempt(p.id, { correct: verdict.correct, ms: body.ms, moveUci: uci, schedule: next });
  return { ...verdict, schedule: next, counts: store.puzzleCounts(u) };
});

route('GET', /^\/api\/lessons$/, (_, __, ___, u) => store.lessonProgress(need(u)));

route('GET', /^\/api\/repertoire$/, (_, __, ___, u) => repertoireReport(store, need(u)));

route('POST', /^\/api\/lessons\/([\w-]+)$/, (m, body, _, user) => {
  const u = need(user);
  const id = m[1];
  if (!ALL_LESSON_IDS.includes(id)) throw httpError(404, 'No such lesson');
  const result = String(body.result);
  const prev = store.lessonProgress(u)[id] ?? {};
  const now = Date.now();
  if (result === 'learned') {
    // walked through once: drill it from memory in 10 minutes
    return store.saveLesson(u, id, { result, schedule: { dueAt: now + 10 * 60_000, intervalDays: 0, ease: prev.ease ?? 2.5, reps: prev.reps ?? 0, lapses: prev.lapses ?? 0 } });
  }
  if (result === 'pass' || result === 'fail') return store.saveLesson(u, id, { result, schedule: schedule(prev, result === 'pass', now) });
  if (result === 'solved' || result === 'failed') {
    const best = result === 'solved' && Number.isFinite(Number(body.moves)) ? Number(body.moves) : null;
    return store.saveLesson(u, id, { result, best });
  }
  throw httpError(400, 'Unknown result');
});

route('GET', /^\/api\/openings$/, (_, __, query, u) => {
  const color = query.get('color') === 'b' ? 'b' : 'w';
  const line = (query.get('line') ?? '').split(' ').filter(Boolean);
  return openingNode(store, need(u), color, line);
});

// ---- static files ----

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.wasm': 'application/wasm', '.json': 'application/json', '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};
const STATIC = [
  ['/vendor/chessground/', join(ROOT, 'node_modules/chessground/dist')],
  ['/vendor/chessground-assets/', join(ROOT, 'node_modules/chessground/assets')],
  ['/vendor/chess.js/', join(ROOT, 'node_modules/chess.js/dist/esm')],
  ['/vendor/stockfish/', join(ROOT, 'node_modules/stockfish/bin')],
  ['/assets/', join(ROOT, 'assets')],
  ['/', join(ROOT, 'public')],
];

async function serveStatic(pathname, res) {
  for (const [prefix, dir] of STATIC) {
    if (!pathname.startsWith(prefix)) continue;
    const rel = pathname.slice(prefix.length) || 'index.html';
    const file = normalize(join(dir, rel));
    if (!file.startsWith(dir + sep)) continue;
    try {
      if (!(await stat(file)).isFile()) continue;
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' });
      res.end(await readFile(file));
      return true;
    } catch { /* try next mount */ }
  }
  return false;
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw httpError(400, 'Invalid JSON'); }
}

async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  try {
    if (url.pathname.startsWith('/api/')) {
      const r = routes.find((r) => r.method === req.method && r.pattern.test(url.pathname));
      if (!r) throw httpError(404, 'Not found');
      // Only JSON POSTs: a cross-site page can't send these without a CORS preflight, which we never answer.
      if (req.method === 'POST' && !String(req.headers['content-type']).startsWith('application/json')) {
        throw httpError(415, 'Expected application/json');
      }
      const body = req.method === 'POST' ? await readBody(req) : {};
      const data = await r.handler(url.pathname.match(r.pattern), body, url.searchParams, playerOf(req), req);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
      return;
    }
    if (await serveStatic(url.pathname, res)) return;
    res.writeHead(404).end('Not found');
  } catch (e) {
    if (!e.status) console.error(e);
    res.writeHead(e.status ?? 500, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: e.message }));
  }
}

const server = createServer(handle);
server.listen(PORT, HOST, () => console.log(`GM running at http://${HOST}:${PORT}`));
// Optional: also open GM to the local network (e.g. home Wi-Fi) on its own port. No login: anyone on
// that network can use it.
const LAN_PORT = Number(process.env.LAN_PORT ?? 0);
if (LAN_PORT) createServer(handle).listen(LAN_PORT, '0.0.0.0', () => console.log(`GM open to the local network on port ${LAN_PORT}`));

function shutdown() {
  pool?.close();
  checker?.quit();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
