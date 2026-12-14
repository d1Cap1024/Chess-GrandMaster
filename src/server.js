// Local web server: JSON API + static frontend. Run with `npm start`.
import { createServer } from 'node:http';
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { readFile, readdir, stat, mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';
import { openDb } from './db.js';
import { fetchRecentGames } from './chesscom.js';
import { fetchLichessGames, lichessKey } from './lichess.js';
import { analyseGame, DEFAULTS } from './analysis.js';
import { Engine, EnginePool } from './engine.js';
import { schedule } from './srs.js';
import { computeInsights, biggestLeak } from './insights.js';
import { repertoireReport } from './repertoire.js';
import { openingNode } from './openings.js';
import { scoreToCp, moverWin } from './evaluate.js';
import { ALL_LESSON_IDS, levelFor } from '../public/js/curriculum.js';
import { downloadPuzzleSample, toTrainPuzzle, TAG_THEMES } from './publicPuzzles.js';
import {
  streakRating, nextStreakPuzzle, bestStreak, finishStreak, startStreakRun, attemptTime, offlineQueue, STREAK_LIVES,
  noteOfflineIssued, offlineHandouts, attemptIdOf,
} from './puzzles.js';
import { todayReport, streak, dayKey, startOfDay } from './today.js';
import { vapidKeys, sendPush, isPushEndpoint } from './push.js';
import { copyDatabase, dailyBackup, gamesPgn, puzzlesPgn } from './backup.js';
import { passFen, material } from '../public/js/why.js';
import { hungReport, gradeSelfReview } from './habits.js';
import { skillReport, mistakeStory } from './skills.js';
import { safetySet } from './safety.js';
import { bookMoves, knownPositions } from './sparring.js';
import { prepReport } from './prep.js';
import { habitBand } from './skills.js';
import { llmConfig, llmStatus, movesIn, buildFacts, prompt, askModel, unverifiedMoves } from './ask.js';
import { bandOf, BANDS, loadRatingOpenings } from './baselines.js';
import { coachOverview, studentHomework, students, withProgress, HOMEWORK } from './coach.js';
import { plural } from '../public/js/text.js';
import { friends, sendShare, shareFor, sharesFor, answerShare, createRace, openRace, raceFor, startRace, answerRace, racesFor } from './social.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const PORT = Number(process.env.PORT ?? 5177);
const HOST = process.env.HOST ?? '127.0.0.1';
const WORKERS = Number(process.env.GM_WORKERS ?? Math.max(1, Math.min(8, availableParallelism() - 2)));

const DB_PATH = process.env.GM_DB ?? join(ROOT, 'data', 'gm.sqlite');
const store = openDb(DB_PATH);
const BACKUPS = Number(process.env.GM_BACKUPS ?? 7); // daily copies kept in data/backups; 0 turns them off
let pool = null;
let checker = null; // dedicated engine for interactive puzzle checks

/**
 * The one background job (import or analysis) and its progress. `username`: the player it is for (null for
 * everyone, like the puzzle download); `quiet`: an automatic sync that found nothing new, not worth a word.
 */
let job = { kind: null, status: 'idle', done: 0, total: 0, message: '', error: null };
let cancelRequested = false;
const DEFAULT_CLASSES = ['blitz', 'rapid', 'classical', 'daily']; // bullet is too fast to learn much from
const SYNC_HOURS = Number(process.env.GM_SYNC_HOURS ?? 6); // 0 turns automatic syncing off

function startJob(kind, total, run, username = null) {
  if (job.status === 'running') throw httpError(409, `A ${job.kind} job is already running`);
  cancelRequested = false;
  job = { kind, status: 'running', done: 0, total, message: '', error: null, startedAt: Date.now(), username, quiet: false };
  run()
    .then(() => { job.status = cancelRequested ? 'cancelled' : 'done'; job.finishedAt = Date.now(); })
    .catch((e) => { job.status = 'error'; job.error = e.message; job.finishedAt = Date.now(); console.error(e); });
}
/** The job as pages see it: how long ago it finished (ms, by the server's clock) so they can put it away. */
const jobState = () => ({ ...job, finishedAgo: job.finishedAt ? Date.now() - job.finishedAt : null });

/** Unanalysed games by time control: { blitz: 3, bullet: 34 }. */
const waitingByClass = (u) => Object.fromEntries(store.all(`SELECT time_class AS tc, COUNT(*) AS n FROM games
  WHERE username = ? AND analyzed_at IS NULL GROUP BY time_class`, u).map((r) => [r.tc ?? 'unknown', r.n]));

/** Why nothing matched the chosen time controls: "All 34 waiting games are bullet: tick Bullet to analyse them." */
function skippedNote(u, timeClasses) {
  const left = Object.entries(waitingByClass(u)).filter(([tc]) => !timeClasses.includes(tc));
  const n = left.reduce((a, [, k]) => a + k, 0);
  if (!n) return null;
  const names = left.map(([tc]) => tc);
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0];
  const tick = names.map((x) => x[0].toUpperCase() + x.slice(1)).join(' and ');
  return { n, list, tick, text: `${n === 1 ? 'The 1 waiting game is' : `All ${n} waiting games are`} ${list}: tick ${tick} to analyse ${n === 1 ? 'it' : 'them'}.` };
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

/** The time control the player uses most: { base, inc } in seconds, or null. */
function usualClock(u) {
  const r = store.get(`SELECT base_seconds AS base, COALESCE(increment, 0) AS inc FROM games
    WHERE username = ? AND base_seconds > 0 GROUP BY base_seconds, increment ORDER BY COUNT(*) DESC LIMIT 1`, u);
  return r ? { base: r.base, inc: r.inc } : null;
}

function httpError(status, message) { return Object.assign(new Error(message), { status }); }

/** A file download instead of JSON. */
class Download {
  constructor(body, type, filename) { Object.assign(this, { body, type, filename }); }
}
const fileStamp = () => dayKey(Date.now()); // local date, like the backups
const safeName = (u) => u.replace(/[^a-z0-9_-]+/gi, '-');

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
    job: jobState(),
    workers: WORKERS,
    counts: u ? store.puzzleCounts(u) : null,
    games: u ? { ...store.get(`SELECT COUNT(*) AS total, SUM(analyzed_at IS NOT NULL) AS analyzed FROM games WHERE username = ?`, u), waiting: waitingByClass(u) } : null,
    rating: u ? currentRating(u) : null,
    usualClock: u ? usualClock(u) : null,
    publicPuzzles: { total: store.publicCount() },
    lan: !!req.gmLan, // full backups are only offered on this computer and the tailnet, not to the whole Wi-Fi
    backups: DB_PATH !== ':memory:' && BACKUPS ? { keep: BACKUPS, dir: join(dirname(DB_PATH), 'backups') } : null,
  };
});

route('GET', /^\/api\/today$/, (_, __, ___, u) => todayReport(store, need(u), { rating: currentRating(u) }));

// Games against the coach happen in the browser; they still count toward the streak.
route('POST', /^\/api\/activity$/, (_, body, __, user) => {
  if (!['play', 'principles', 'prep'].includes(body.kind)) throw httpError(400, 'Unknown activity');
  store.logActivity(need(user), body.kind);
  return { ok: true };
});

route('POST', /^\/api\/profiles\/share$/, (_, body, __, user) => {
  store.setShareStats(need(user), !!body.share);
  return { ok: true };
});

/** Fetch a player's recent games from their site, then analyse the new ones. Runs inside the current job. */
async function importAndAnalyse(key, { months, analyse = true }) {
  const p = store.profile(key);
  const label = p.site === 'lichess' ? `${p.handle} (Lichess)` : p.handle;
  store.markSynced(key);
  const auto = job.kind === 'sync';
  job.message = `Fetching ${plural(months, 'month')} of games for ${label}…`;
  const games = p.site === 'lichess'
    ? await fetchLichessGames(p.handle, { months, onGame: (n) => { job.done = n; job.total = n; } })
    : await fetchRecentGames(p.handle, { months, onMonth: (done, total) => { job.done = done; job.total = total; } });
  const added = store.insertGames(games);
  job.message = `Imported ${plural(added, 'new game')} for ${label} (${games.length} found).`;
  // Go straight on to analysing them, so one tap gets you puzzles and insights.
  const rows = analyse ? store.unanalyzedGames(key, { limit: 50, timeClasses: DEFAULT_CLASSES }) : [];
  const skipped = analyse && !rows.length ? skippedNote(key, DEFAULT_CLASSES) : null;
  if (skipped && added) job.message += ` ${plural(skipped.n, `${skipped.list} game`)} not analysed: tick ${skipped.tick} in Setup to analyse ${skipped.n === 1 ? 'it' : 'them'}.`;
  // an automatic sync that found nothing new isn't news
  if (auto && !added && !rows.length) job.quiet = true;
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
  startJob('import', months, () => importAndAnalyse(key, { months, analyse: body.analyse !== false }), key);
  return { ok: true, username: key };
});

// ---- automatic sync: every few hours, fetch and analyse each player's new games ----
function syncDue() {
  if (!SYNC_HOURS || job.status === 'running') return;
  const cutoff = Date.now() - SYNC_HOURS * 3_600_000;
  const next = store.profiles().find((p) => (p.last_sync_at ?? 0) < cutoff);
  if (!next) return;
  // two months, so a sync just after the 1st still sees the end of last month
  try { startJob('sync', 2, () => importAndAnalyse(next.username, { months: 2 }), next.username); } catch { /* a job started meanwhile */ }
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
  if (!rows.length) {
    if (body.gameId) throw httpError(404, 'Game not found');
    const why = timeClasses ? skippedNote(u, timeClasses) : null;
    throw httpError(400, why ? why.text : 'Every imported game is analysed already. Import more games first.');
  }
  const nodes = Number(body.nodes ?? DEFAULTS.nodes);
  startJob('analysis', rows.length, () => analyseRows(rows, nodes), u);
  return { ok: true };
});

/** Analyse games inside the running job, updating its progress. */
async function analyseRows(rows, nodes) {
  pool ??= new EnginePool(WORKERS);
  job.message = `Analysing ${plural(rows.length, 'game')} with ${plural(WORKERS, 'engine')}…`;
  await Promise.all(rows.map((row) => pool.withEngine(async (engine) => {
    if (cancelRequested) return;
    const result = await analyseGame(store.gameForAnalysis(row), engine, { nodes });
    store.saveAnalysis(row.id, result);
    job.done++;
  })));
  job.message = `Analysed ${plural(job.done, 'game')}.`;
}

route('POST', /^\/api\/job\/cancel$/, () => { cancelRequested = true; return { ok: true }; });

route('GET', /^\/api\/insights$/, (_, __, ___, u) => {
  const d = computeInsights(store, need(u));
  const skills = skillReport(store, u);
  // lead with one fix; the rest of the advice without repeating it; one story of what changed lately
  const { leak, others } = biggestLeak(skills, d.recommendations);
  return { ...d, hung: hungReport(store, u), skills, leak, others, story: mistakeStory(store, u) };
});

route('GET', /^\/api\/games$/, (_, __, ___, u) => store.listGames(need(u)));

route('GET', /^\/api\/games\/([^/]+)$/, (m, _, __, u) => {
  const g = store.getGame(decodeURIComponent(m[1]));
  if (!g || g.game.username !== need(u)) throw httpError(404, 'Game not found');
  const mine = store.selfReview(u, g.game.id);
  return { ...g, selfReview: mine ? gradeSelfReview(g.moves, mine.picks) : null };
});

// Find your own mistakes first: the moves you flagged, against the engine's verdict.
route('POST', /^\/api\/games\/([^/]+)\/self-review$/, (m, body, __, user) => {
  const u = need(user);
  const g = store.getGame(decodeURIComponent(m[1]));
  if (!g || g.game.username !== u) throw httpError(404, 'Game not found');
  if (!g.moves.length) throw httpError(400, 'This game has not been analysed yet');
  const picks = Array.isArray(body.picks) ? body.picks.filter(Number.isInteger).slice(0, 200) : [];
  const graded = gradeSelfReview(g.moves, picks);
  store.saveSelfReview(u, g.game.id, { picks: graded.picks, ...graded.score });
  store.logActivity(u, 'review');
  return graded;
});

// The coach: a level per skill against players at each rating, and what to train first.
route('GET', /^\/api\/skills$/, (_, __, ___, u) => ({
  ...skillReport(store, need(u)),
  safe: { today: store.drillStats(u, 'safe', startOfDay(Date.now())), week: store.drillStats(u, 'safe', Date.now() - 7 * 86_400_000) },
}));

// The sparring partner's book for one position: your opponents' moves, and what players at `elo` play.
route('GET', /^\/api\/sparring\/book$/, (_, __, query, u) => {
  const fen = query.get('fen') ?? '';
  try { new Chess(fen); } catch { throw httpError(400, 'Bad position'); }
  const elo = Number(query.get('elo')) || 1000;
  return bookMoves(store, need(u), fen, Math.max(0, bandOf(Math.max(400, Math.min(3000, elo)))));
});

// Play: positions where you blundered before (your puzzles), fetched once per game so the coach can warn you.
route('GET', /^\/api\/play\/known-positions$/, (_, __, ___, u) => knownPositions(store, need(u)));

// A few engines for quick on-demand checks (opening prep, Ask GM), separate from the analysis pool.
let helpers = null;
const quickCache = new Map();
/** Evaluate a position: { cp (White's view), best (uci), lines }. Cached. */
async function quickEval(fen, nodes = 150_000) {
  const key = `${fen}|${nodes}`;
  if (quickCache.has(key)) return quickCache.get(key);
  helpers ??= new EnginePool(Math.max(1, Math.min(3, WORKERS)));
  const r = await helpers.withEngine((e) => e.analyse(fen, { nodes, multipv: 3 }));
  const out = { cp: scoreToCp(r.lines[0]?.score ?? { cp: 0 }), best: r.bestmove ?? null, lines: r.lines };
  if (quickCache.size > 2000) quickCache.delete(quickCache.keys().next().value);
  quickCache.set(key, out);
  return out;
}

// Opening prep from what you face, for your colour, at the band your habits match.
const prepCache = new Map();
route('GET', /^\/api\/prep$/, async (_, __, query, user) => {
  const u = need(user);
  const color = query.get('color') === 'b' ? 'b' : 'w';
  const band = query.has('band') ? Math.max(0, Math.min(8, Number(query.get('band')) || 0)) : habitBand(skillReport(store, u));
  const games = store.get('SELECT COUNT(*) AS n FROM games WHERE username = ?', u).n;
  const key = `${u}|${color}|${band}|${games}`;
  if (!prepCache.has(key)) {
    prepCache.set(key, prepReport(store, u, { color, band, analyse: (fen) => quickEval(fen) }).catch((e) => { prepCache.delete(key); throw e; }));
  }
  return { ...(await prepCache.get(key)), bands: BANDS.map((b) => b.label), hasData: !!loadRatingOpenings() };
});

// "Is it safe?": positions from your games with a move to judge.
route('GET', /^\/api\/safe\/set$/, (_, __, query, u) => {
  const n = Math.max(4, Math.min(40, Number(query.get('n')) || 20));
  return { items: safetySet(store, need(u), { n }) };
});
route('POST', /^\/api\/safe\/answer$/, (_, body, __, user) => {
  store.recordDrill(need(user), 'safe', { correct: !!body.correct, ms: Number.isFinite(body.ms) ? Math.round(body.ms) : null, ref: body.ref ? String(body.ref).slice(0, 80) : null });
  return { ok: true };
});

// ---- coach mode ----
function needCoach(user) {
  const u = need(user);
  if (!store.profile(u)?.coach) throw httpError(403, 'Turn on coach mode for this profile in Setup first');
  return u;
}
function needStudent(coach, name) {
  const s = students(store, coach).find((p) => p.username === name);
  if (!s) throw httpError(404, 'No such student (or they don\'t share their progress with coaches)');
  return s.username;
}
route('POST', /^\/api\/profiles\/coach$/, (_, body, __, user) => {
  const u = need(user);
  if ('coach' in body) store.setCoach(u, !!body.coach);
  if ('shareCoach' in body) store.setShareCoach(u, !!body.shareCoach);
  return { ok: true };
});
route('GET', /^\/api\/coach$/, (_, __, ___, user) => ({ students: coachOverview(store, needCoach(user)), kinds: Object.keys(HOMEWORK) }));
route('GET', /^\/api\/coach\/students\/([^/]+)$/, (m, _, __, user) => {
  const coach = needCoach(user);
  const s = needStudent(coach, decodeURIComponent(m[1]));
  return {
    username: s,
    skills: skillReport(store, s),
    hung: hungReport(store, s),
    today: todayReport(store, s, { rating: currentRating(s) }),
    homework: store.homeworkBy(coach).filter((h) => h.student === s).map((h) => withProgress(store, h)).filter(Boolean),
    puzzleTags: store.all(`SELECT t.value AS tag, COUNT(*) AS n FROM puzzles p JOIN games g ON g.id = p.game_id, json_each(p.tags) t
      WHERE g.username = ? GROUP BY t.value ORDER BY n DESC`, s),
  };
});
route('POST', /^\/api\/coach\/homework$/, (_, body, __, user) => {
  const coach = needCoach(user);
  const student = needStudent(coach, String(body.student ?? ''));
  if (!HOMEWORK[body.kind]) throw httpError(400, 'Unknown homework');
  const goal = Math.max(1, Math.min(100, Number(body.goal) || 1));
  if (body.kind === 'line' && !ALL_LESSON_IDS.includes(body.ref)) throw httpError(400, 'Unknown lesson');
  const ref = body.ref ? String(body.ref).slice(0, 60) : null;
  // the same homework still open: keep it rather than setting it twice
  const open = store.homeworkBy(coach).map((h) => withProgress(store, h))
    .find((h) => h && !h.done && h.student === student && h.kind === body.kind && (h.ref ?? null) === ref);
  if (open) return open;
  const id = store.addHomework(coach, student, { kind: body.kind, ref, goal, note: body.note ? String(body.note).slice(0, 300) : null });
  return withProgress(store, store.homework(id));
});
route('POST', /^\/api\/coach\/homework\/(\d+)\/delete$/, (m, _, __, user) => {
  const coach = needCoach(user);
  const hw = store.homework(Number(m[1]));
  if (!hw || hw.coach !== coach) throw httpError(404, 'No such homework');
  store.deleteHomework(hw.id);
  return { ok: true };
});
route('GET', /^\/api\/homework$/, (_, __, ___, u) => studentHomework(store, need(u)));

// ---- friends on this GM: shared puzzles and puzzle races ----
/** A friendly nudge on the friend's phone, if they turned reminders on (best effort). */
function notify(u, message) {
  if (!store.pushSubs) return;
  for (const sub of store.pushSubs().filter((x) => x.username === u)) {
    sendPush(sub, { tag: 'gm-friends', ...message }, pushKeys()).catch(() => {});
  }
}
route('GET', /^\/api\/share\/players$/, (_, __, ___, u) => friends(store, need(u)));
route('GET', /^\/api\/share$/, (_, __, ___, u) => sharesFor(store, need(u)));
route('POST', /^\/api\/share$/, (_, body, __, user) => {
  const u = need(user);
  const share = sendShare(store, u, body.to, body.source ?? {}, { note: body.note });
  // an already-open duplicate was nudged about when it was first sent
  if (share.created) notify(share.recipient, { title: `${u.replace(/@lichess$/, '')} sent you a puzzle`, body: 'Can you find the move?', url: `/#/friends/puzzle/${share.id}` });
  return share;
});
route('GET', /^\/api\/share\/(\d+)$/, (m, _, __, u) => shareFor(store, m[1], need(u)));
route('POST', /^\/api\/share\/(\d+)\/attempt$/, (m, body, __, u) => answerShare(store, m[1], need(u), String(body.uci ?? ''), body.ms));
route('GET', /^\/api\/races$/, (_, __, ___, u) => racesFor(store, need(u)));
route('POST', /^\/api\/races$/, (_, body, __, user) => {
  const u = need(user);
  const them = String(body.opponent ?? '').trim().toLowerCase();
  // both players' level, like Train: a little above the rating (Lichess puzzle ratings run high at the bottom)
  const ratings = [currentRating(u), currentRating(them)].filter((r) => r != null);
  const rating = (ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : 1000) + 300;
  // one open race per pair: a second Challenge (or a double tap) returns the one they have, without a second nudge
  const open = openRace(store, u, them);
  if (open != null) return raceFor(store, open, u);
  const id = createRace(store, u, them, { rating: Math.round(rating) });
  notify(them, { title: `${u.replace(/@lichess$/, '')} challenged you to a puzzle race`, body: 'Ten puzzles, in your own time. Most solved wins.', url: `/#/friends/race/${id}` });
  return raceFor(store, id, u);
});
route('GET', /^\/api\/races\/(\d+)$/, (m, _, __, u) => raceFor(store, m[1], need(u)));
route('POST', /^\/api\/races\/(\d+)\/start$/, (m, _, __, u) => startRace(store, m[1], need(u)));
// the time is measured on the server (from /start to here): body.ms is ignored
route('POST', /^\/api\/races\/(\d+)\/answer$/, (m, body, __, u) => answerRace(store, m[1], need(u), Number(body.index), String(body.uci ?? '')));

// Won positions from your own games, played out against Stockfish until you win them.
route('GET', /^\/api\/convert\/next$/, (_, __, query, u) => {
  const skip = Number(query.get('skip')) || null;
  return store.nextWonPosition(need(u), { skip });
});
route('POST', /^\/api\/convert\/(\d+)$/, (m, body, __, user) => {
  const u = need(user);
  const id = Number(m[1]);
  if (!store.wonPositions(u).some((p) => p.id === id)) throw httpError(404, 'Position not found');
  const result = ['win', 'draw', 'loss'].includes(body.result) ? body.result : null;
  if (!result) throw httpError(400, 'Result must be win, draw or loss');
  store.recordConversion(u, id, result);
  store.logActivity(u, 'convert');
  return store.nextWonPosition(u, { skip: id });
});

route('GET', /^\/api\/puzzles\/next$/, (_, __, query, u) => {
  need(u);
  const counts = store.puzzleCounts(u);
  const publicInstalled = store.publicCount() > 0;
  // a little above your rating; Lichess puzzle ratings run higher than game ratings at the bottom
  const rating = (currentRating(u) ?? 1000) + 300;
  const theme = query.get('theme');
  if (theme) { // practising one Lichess theme
    if (!/^[A-Za-z0-9]{2,40}$/.test(theme)) throw httpError(400, 'Unknown theme');
    const row = publicInstalled ? store.nextPublic(u, { rating, themes: [theme], strict: true }) : null;
    return { puzzle: row ? toTrainPuzzle(row) : null, counts, publicInstalled };
  }
  const filter = { phase: query.get('phase'), tag: query.get('tag'), opening: query.get('opening'), game: query.get('game'), drill: query.get('drill') };
  const own = store.nextPuzzle(u, { filter });
  // Missed this one last time? First a fresh position with the same idea: finding the pattern somewhere
  // new shows you learned it, not just this position's answer.
  const plain = !filter.phase && !filter.opening && !filter.game && !filter.drill && !filter.tag;
  if (own && plain && publicInstalled && store.wantsTransfer(u, own)) {
    const themes = [...new Set((own.tags ?? []).flatMap((t) => TAG_THEMES[t] ?? []))];
    const row = themes.length ? store.nextPublic(u, { rating, themes, strict: true, freshOnly: true }) : null;
    if (row) {
      return { puzzle: { ...toTrainPuzzle(row), transfer: { for: own.id, opponent: own.color === 'w' ? own.black : own.white, tags: own.tags } }, counts, publicInstalled };
    }
  }
  if (own || filter.phase || filter.opening || filter.game || filter.drill) return { puzzle: own, counts, publicInstalled };
  // Nothing of your own due: a Lichess puzzle that trains your most common mistakes.
  const tags = filter.tag ? [filter.tag] : store.all(`SELECT t.value AS tag, COUNT(*) AS n
    FROM puzzles p JOIN games g ON g.id = p.game_id, json_each(p.tags) t WHERE g.username = ?
    GROUP BY t.value ORDER BY n DESC LIMIT 3`, u).map((r) => r.tag);
  const themes = [...new Set(tags.flatMap((t) => TAG_THEMES[t] ?? []))];
  const row = publicInstalled ? store.nextPublic(u, { rating, themes }) : null;
  return { puzzle: row ? toTrainPuzzle(row) : null, counts, publicInstalled };
});

// Puzzle streak: Lichess puzzles that get harder with every one you solve, until you miss three.
route('GET', /^\/api\/puzzles\/streak\/next$/, (_, __, query, u) => {
  need(u);
  const best = bestStreak(store, u);
  if (!store.publicCount()) return { puzzle: null, publicInstalled: false, best, lives: STREAK_LIVES };
  const solved = Math.max(0, Number(query.get('solved')) || 0);
  if (!solved && !query.get('skip')) startStreakRun(store, u); // a new run: only answers from now count toward it
  const target = streakRating(currentRating(u), solved);
  const skip = (query.get('skip') ?? '').split(',').map((s) => s.replace(/^L-/, '')).filter(Boolean);
  const row = nextStreakPuzzle(store, u, { target, skip });
  return { puzzle: row ? toTrainPuzzle(row) : null, publicInstalled: true, best, target, lives: STREAK_LIVES };
});
route('POST', /^\/api\/puzzles\/streak\/end$/, (_, body, __, user) => {
  return finishStreak(store, need(user), body.score); // capped by the streak puzzles really solved in this run
});

// Puzzles to keep on the device in case the network drops (everything Train needs to show them).
route('GET', /^\/api\/puzzles\/offline$/, (_, __, ___, u) => {
  need(u);
  const { own, lichess } = offlineQueue(store, u, { rating: (currentRating(u) ?? 1000) + 300 });
  noteOfflineIssued(store, u); // answers to these may come back later with their own time
  return { puzzles: [...own, ...lichess.map((r) => toTrainPuzzle(r))], counts: store.puzzleCounts(u), at: Date.now() };
});

route('POST', /^\/api\/public\/([\w-]+)\/attempt$/, async (m, body, _, user) => {
  const u = need(user);
  const row = store.getPublic(u, m[1].replace(/^L-/, ''));
  if (!row) throw httpError(404, 'Puzzle not found');
  const attemptId = body.retry ? null : attemptIdOf(body);
  const seen = store.answeredAttempt(u, attemptId); // sent twice (a lost response, then a replay): counted once
  if (seen) return { ...seen, already: true };
  const p = toTrainPuzzle(row);
  let verdict;
  if (body.giveUp) verdict = { correct: false, how: 'gave-up' };
  else {
    const uci = String(body.uci ?? '');
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw httpError(400, 'Bad move');
    verdict = await judgePublic(p, uci);
  }
  if (body.retry) return verdict;
  const dup = store.answeredAttempt(u, attemptId); // the same answer arrived while this one was judged
  if (dup) return { ...dup, already: true };
  const at = attemptTime(body.at, Date.now(), offlineHandouts(store, u)); // answered offline: sent later with when it happened
  const next = schedule(row, verdict.correct, at, { hinted: !!body.hinted });
  const forPuzzle = Number.isInteger(body.forPuzzle) ? body.forPuzzle : null;
  store.recordPublicAttempt(u, row.id, { correct: verdict.correct, ms: body.ms, schedule: next, mode: attemptMode(body), forPuzzle, now: at });
  const result = { ...verdict, schedule: next };
  store.rememberAttempt(u, attemptId, result);
  return result;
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

// "What are they threatening?": the opponent's best move if you could pass, when it would cost you.
const threatCache = new Map();
route('POST', /^\/api\/threat$/, async (_, body, __, user) => {
  need(user);
  return threatFor(String(body.fen ?? ''));
});

/** What the opponent threatens in `fen` (as if you could pass): { inCheck, threat: { uci, line, cost } | null }. */
async function threatFor(fen) {
  let me;
  try { me = new Chess(fen).turn(); } catch { throw httpError(400, 'Bad position'); }
  if (threatCache.has(fen)) return threatCache.get(fen);
  const pass = passFen(fen);
  let result = { inCheck: true, threat: null };
  if (pass) {
    checker ??= await new Engine().init();
    const now = await checker.analyse(fen, { nodes: 120_000 });
    const after = await checker.analyse(pass, { nodes: 120_000 });
    const winNow = moverWin(scoreToCp(now.lines[0]?.score ?? { cp: 0 }), me);
    const winIfPass = moverWin(scoreToCp(after.lines[0]?.score ?? { cp: 0 }), me);
    const pv = after.lines[0]?.pv ?? [];
    // A threat is what you'd call one over the board: they mate you, or they win material. (Losing
    // winning chances alone isn't enough: passing also throws away your own chances, like a mate in one.)
    const mates = after.lines[0]?.score?.mate != null && winIfPass === 0;
    const real = pv[0] && winNow - winIfPass >= 10 && (mates || materialSwing(pass, pv.slice(0, 4)) >= 2);
    result = { inCheck: false, threat: real ? { uci: pv[0], line: pv.slice(0, 3), cost: Math.round(winNow - winIfPass) } : null };
  }
  if (threatCache.size > 500) threatCache.delete(threatCache.keys().next().value);
  threatCache.set(fen, result);
  return result;
}

// ---- Ask GM: Stockfish's facts, put into words by an optional local model ----
route('GET', /^\/api\/ask\/status$/, async () => ({ ...(await llmStatus()), url: llmConfig().url }));
route('POST', /^\/api\/ask$/, async (_, body, __, user) => {
  const u = need(user);
  const fen = String(body.fen ?? '');
  try { new Chess(fen); } catch { throw httpError(400, 'Bad position'); }
  const question = String(body.question ?? '').trim().slice(0, 500);
  if (!question) throw httpError(400, 'Ask a question');
  const played = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(body.played ?? '') ? body.played : null;
  const top = await quickEval(fen, 300_000);
  const lines = (top.lines ?? []).map((l) => ({ cp: scoreToCp(l.score), pv: l.pv }));
  const asked = movesIn(fen, question);
  if (played && !asked.some((a) => a.uci === played)) {
    try { const m = new Chess(fen).move({ from: played.slice(0, 2), to: played.slice(2, 4), promotion: played[4] }); asked.unshift({ uci: played, san: m.san }); } catch { /* not legal here */ }
  }
  for (const a of asked.slice(0, 3)) {
    const c = new Chess(fen);
    c.move(a.san);
    const terminal = c.isCheckmate() ? (c.turn() === 'w' ? -10000 : 10000) : c.isDraw() ? 0 : null;
    if (terminal != null) { a.cp = terminal; a.pv = []; continue; }
    const r = await quickEval(c.fen(), 200_000);
    a.cp = r.cp;
    a.pv = r.lines[0]?.pv ?? [];
  }
  // a threat check that fails or takes too long says nothing about threats (not "no threat")
  let timer;
  const checked = await Promise.race([threatFor(fen).catch(() => null), new Promise((r) => { timer = setTimeout(r, 10_000, null); })]);
  clearTimeout(timer);
  const { facts, sans } = buildFacts(fen, { lines, threat: checked?.threat ?? null, threatChecked: checked != null, asked: asked.slice(0, 3), played });
  const status = await llmStatus();
  if (!status.available) return { answer: null, facts, reason: status.reason };
  const level = { beginner: 'beginner', club: 'club-level', advanced: 'advanced' }[levelFor(currentRating(u))] ?? 'beginner';
  try {
    const answer = await askModel(prompt({ facts, question, level }));
    return { answer, facts, unverified: unverifiedMoves(answer, sans), model: status.model };
  } catch (e) {
    return { answer: null, facts, reason: e.message };
  }
});

/** Material the side to move in `fen` gains over `line` (pawn 1, knight/bishop 3, rook 5, queen 9). */
function materialSwing(fen, line) {
  const chess = new Chess(fen);
  const side = chess.turn();
  const before = material(chess, side) - material(chess, side === 'w' ? 'b' : 'w');
  for (const u of line) {
    try { chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { break; }
  }
  return material(chess, side) - material(chess, side === 'w' ? 'b' : 'w') - before;
}

route('GET', /^\/api\/puzzles\/(\d+)$/, (m, _, __, u) => {
  const p = store.getPuzzle(Number(m[1]));
  if (!p || p.owner !== need(u)) throw httpError(404, 'Puzzle not found');
  return p;
});

/** How a puzzle was tried: against a fixed clock ('timed'), in the time-trouble drill ('clock'), or normally. */
const attemptMode = (body) => (['timed', 'clock', 'streak'].includes(body.mode) ? body.mode : null);

/** The opponent's reply `uci` in `fen`, described for feedback. */
function describeReply(fen, uci) {
  if (!uci) return null;
  try {
    const chess = new Chess(fen);
    const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
    return { uci, san: m.san, captured: m.captured ?? null, check: chess.inCheck(), mate: chess.isCheckmate() };
  } catch { return null; }
}

/** Is `uci` a good answer to puzzle `p`? Unknown moves are checked with the engine. */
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
  const attemptId = body.retry ? null : attemptIdOf(body);
  const seen = store.answeredAttempt(u, attemptId); // sent twice (a lost response, then a replay): counted once
  if (seen) return { ...seen, already: true, counts: store.puzzleCounts(u) };
  const uci = String(body.uci ?? '');
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) throw httpError(400, 'Bad move');
  const verdict = await judgeMove(p, uci);
  // Retries after a miss are judged but not recorded: the first try decides the schedule.
  if (body.retry) return verdict;
  // a solve after a Hint isn't clean: it comes back tomorrow instead of in a few days
  const dup = store.answeredAttempt(u, attemptId); // the same answer arrived while this one was judged
  if (dup) return { ...dup, already: true, counts: store.puzzleCounts(u) };
  const at = attemptTime(body.at, Date.now(), offlineHandouts(store, u)); // answered offline: sent later with when it happened
  const next = schedule(p, verdict.correct, at, { hinted: !!body.hinted });
  store.recordAttempt(p.id, { correct: verdict.correct, ms: body.ms, moveUci: uci, schedule: next, mode: attemptMode(body), now: at });
  store.rememberAttempt(u, attemptId, { ...verdict, schedule: next });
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
  store.logActivity(u, 'lesson', now, id);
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

// ---- daily reminders (web push) ----
let keys = null;
const pushKeys = () => (keys ??= vapidKeys(store));

route('GET', /^\/api\/push\/key$/, () => ({ publicKey: pushKeys().publicKey }));

function subscription(body) {
  const sub = body.subscription ?? {};
  const out = { endpoint: String(sub.endpoint ?? ''), p256dh: String(sub.keys?.p256dh ?? ''), auth: String(sub.keys?.auth ?? '') };
  if (!isPushEndpoint(out.endpoint) || !out.p256dh || !out.auth) throw httpError(400, 'This browser gave GM a push address it does not recognise');
  return out;
}

route('POST', /^\/api\/push\/subscribe$/, (_, body, __, user) => {
  const u = need(user);
  const hour = Math.max(0, Math.min(23, Math.round(Number(body.hour ?? 19))));
  const now = Date.now();
  // turned on after today's reminder time: start tomorrow rather than buzzing straight away
  store.savePushSub(u, { ...subscription(body), hour, lastSentDay: new Date(now).getHours() >= hour ? dayKey(now) : null });
  return { ok: true, hour };
});

route('POST', /^\/api\/push\/status$/, (_, body, __, user) => {
  const s = store.pushSub(String(body.endpoint ?? ''));
  return s ? { on: true, hour: s.hour, mine: s.username === user, username: s.username } : { on: false };
});

route('POST', /^\/api\/push\/unsubscribe$/, (_, body) => {
  store.deletePushSub(String(body.endpoint ?? ''));
  return { ok: true };
});

route('POST', /^\/api\/push\/test$/, async (_, body, __, user) => {
  const u = need(user);
  const s = store.pushSub(String(body.endpoint ?? ''));
  if (!s || s.username !== u) throw httpError(404, 'Reminders are not on for this device');
  const status = await sendPush(s, reminderMessage(u), pushKeys());
  if (status >= 400) throw httpError(502, `The push service refused the message (${status})`);
  return { ok: true };
});

function reminderMessage(u, now = Date.now()) {
  const st = streak(store, u, now);
  const c = store.puzzleCounts(u, now);
  const own = (c.due ?? 0) + (c.fresh ?? 0);
  const parts = [];
  if (own) parts.push(`${own} puzzle${own === 1 ? '' : 's'} from your games`);
  else if (store.publicCount()) parts.push('fresh puzzles picked for your weak spots');
  return {
    title: st.current ? `Keep your ${st.current}-day streak going` : 'Ten minutes of chess training?',
    body: `${parts.length ? `${parts.join(' and ')} ${own === 1 ? 'is' : 'are'} waiting.` : 'Your routine is waiting.'} Ten minutes is enough.`,
    url: '/#/',
    tag: 'gm-daily',
  };
}

/** Once a day after each device's chosen hour, remind players who haven't trained yet today. */
function remindDue(now = Date.now()) {
  const hour = new Date(now).getHours();
  const day = dayKey(now);
  for (const s of store.pushSubs()) {
    if (hour < s.hour || s.last_sent_day === day) continue;
    store.markReminded(s.endpoint, day); // at most one try a day, even if the push service is down
    if (!store.hasProfile(s.username)) { store.deletePushSub(s.endpoint); continue; }
    if (streak(store, s.username, now).today) continue; // already trained today
    sendPush(s, reminderMessage(s.username, now), pushKeys())
      .then((status) => {
        if (status === 404 || status === 410) store.deletePushSub(s.endpoint); // the device unsubscribed
        else if (status >= 400) console.error(`push reminder for ${s.username} failed: ${status}`);
      })
      .catch((e) => console.error('push reminder failed:', e.message));
  }
}
setInterval(remindDue, 5 * 60_000).unref();

// ---- backups and exports ----
function backupDue() {
  if (DB_PATH === ':memory:' || !BACKUPS) return;
  try {
    const made = dailyBackup(store, join(dirname(DB_PATH), 'backups'), { keep: BACKUPS });
    if (made) console.log(`backup written: ${made}`);
  } catch (e) { console.error('daily backup failed:', e.message); }
}
setTimeout(backupDue, 30_000).unref();
setInterval(backupDue, 3_600_000).unref();

// The whole database: every player's data, so not offered to the whole home network.
route('GET', /^\/api\/backup$/, async (_, __, ___, ____, req) => {
  if (req.gmLan) throw httpError(403, 'Full backups can only be downloaded on this computer or over Tailscale');
  const dir = await mkdtemp(join(tmpdir(), 'gm-backup-'));
  try {
    const file = join(dir, 'gm.sqlite');
    copyDatabase(store, file);
    return new Download(await readFile(file), 'application/vnd.sqlite3', `gm-backup-${fileStamp()}.sqlite`);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

route('GET', /^\/api\/export\/games\.pgn$/, (_, __, ___, u) =>
  new Download(gamesPgn(store, need(u)), 'application/x-chess-pgn', `gm-games-${safeName(u)}-${fileStamp()}.pgn`));

route('GET', /^\/api\/export\/puzzles\.pgn$/, (_, __, ___, u) =>
  new Download(puzzlesPgn(store, need(u)), 'application/x-chess-pgn', `gm-puzzles-${safeName(u)}-${fileStamp()}.pgn`));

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
      if (data instanceof Download) {
        res.writeHead(200, { 'Content-Type': data.type, 'Content-Disposition': `attachment; filename="${data.filename}"`, 'Cache-Control': 'no-store' });
        res.end(data.body);
        return;
      }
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
// Optional: also open GM to the local network (e.g. home Wi-Fi) on its own port. Anyone on that network
// can open it; profiles with a PIN still need it.
const LAN_PORT = Number(process.env.LAN_PORT ?? 0);
if (LAN_PORT) createServer((req, res) => { req.gmLan = true; return handle(req, res); }).listen(LAN_PORT, '0.0.0.0', () => console.log(`GM open to the local network on port ${LAN_PORT}`));

function shutdown() {
  pool?.close();
  checker?.quit();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
