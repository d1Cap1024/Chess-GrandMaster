// SQLite storage (node:sqlite). One file under data/ holds everything.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { isRepeat } from './puzzles.js';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY, username TEXT NOT NULL, url TEXT, pgn TEXT NOT NULL,
  white TEXT, black TEXT, white_elo INT, black_elo INT, user_color TEXT, user_elo INT,
  result TEXT, result_detail TEXT, time_class TEXT, time_control TEXT,
  base_seconds INT, increment INT, rated INT, end_time INT,
  eco TEXT, opening TEXT, opening_family TEXT,
  analyzed_at INT, user_accuracy REAL, opp_accuracy REAL
);
CREATE INDEX IF NOT EXISTS games_user_time ON games (username, end_time DESC);
CREATE TABLE IF NOT EXISTS moves (
  game_id TEXT NOT NULL, ply INT NOT NULL, color TEXT, is_user INT, san TEXT, uci TEXT,
  fen_before TEXT, eval_before INT, eval_after INT, best_uci TEXT, best_san TEXT, pv TEXT,
  win_before REAL, win_after REAL, win_drop REAL, accuracy REAL, classification TEXT,
  phase TEXT, clock REAL, clock_bucket TEXT,
  PRIMARY KEY (game_id, ply)
);
CREATE TABLE IF NOT EXISTS puzzles (
  id INTEGER PRIMARY KEY AUTOINCREMENT, game_id TEXT NOT NULL, ply INT NOT NULL,
  fen TEXT NOT NULL, color TEXT, played_san TEXT, played_uci TEXT, solutions TEXT,
  best_line TEXT, refutation TEXT, win_before REAL, win_after_played REAL, win_after_best REAL,
  classification TEXT, phase TEXT, clock_bucket TEXT, tags TEXT,
  due_at INT, interval_days REAL DEFAULT 0, ease REAL DEFAULT 2.5, reps INT DEFAULT 0,
  lapses INT DEFAULT 0, last_result TEXT, created_at INT,
  UNIQUE (game_id, ply)
);
CREATE TABLE IF NOT EXISTS profiles (
  username TEXT PRIMARY KEY, created_at INT, site TEXT DEFAULT 'chesscom', handle TEXT, pin_hash TEXT, last_sync_at INT
);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, username TEXT NOT NULL, created_at INT);
CREATE TABLE IF NOT EXISTS public_puzzles (
  id TEXT PRIMARY KEY, fen TEXT NOT NULL, moves TEXT NOT NULL, rating INT, themes TEXT, popularity INT, url TEXT
);
CREATE INDEX IF NOT EXISTS public_puzzles_rating ON public_puzzles (rating);
CREATE TABLE IF NOT EXISTS public_progress (
  username TEXT NOT NULL, puzzle_id TEXT NOT NULL, due_at INT, interval_days REAL DEFAULT 0, ease REAL DEFAULT 2.5,
  reps INT DEFAULT 0, lapses INT DEFAULT 0, last_result TEXT, PRIMARY KEY (username, puzzle_id)
);
CREATE TABLE IF NOT EXISTS public_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, puzzle_id TEXT NOT NULL, at INT NOT NULL,
  correct INT NOT NULL, ms INT
);
CREATE TABLE IF NOT EXISTS lessons (
  username TEXT NOT NULL, id TEXT NOT NULL, due_at INT, interval_days REAL DEFAULT 0, ease REAL DEFAULT 2.5,
  reps INT DEFAULT 0, lapses INT DEFAULT 0, last_result TEXT, best INT, completed_at INT,
  PRIMARY KEY (username, id)
);
CREATE TABLE IF NOT EXISTS attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, puzzle_id INT NOT NULL, at INT NOT NULL,
  correct INT NOT NULL, ms INT, move_uci TEXT
);
CREATE TABLE IF NOT EXISTS activity (username TEXT NOT NULL, at INT NOT NULL, kind TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS activity_user_time ON activity (username, at);
CREATE TABLE IF NOT EXISTS drill_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, at INT NOT NULL, kind TEXT NOT NULL,
  correct INT NOT NULL, ms INT, ref TEXT
);
CREATE INDEX IF NOT EXISTS drill_attempts_user_time ON drill_attempts (username, at);
CREATE TABLE IF NOT EXISTS homework (
  id INTEGER PRIMARY KEY AUTOINCREMENT, coach TEXT NOT NULL, student TEXT NOT NULL, kind TEXT NOT NULL, ref TEXT,
  goal INT NOT NULL DEFAULT 1, note TEXT, created_at INT NOT NULL, done_at INT
);
CREATE TABLE IF NOT EXISTS conversions (
  id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL, puzzle_id INT NOT NULL, at INT NOT NULL, result TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS self_reviews (
  username TEXT NOT NULL, game_id TEXT NOT NULL, picks TEXT NOT NULL, found INT, total INT, at INT,
  PRIMARY KEY (username, game_id)
);
CREATE TABLE IF NOT EXISTS attempt_ids (
  username TEXT NOT NULL, id TEXT NOT NULL, at INT NOT NULL, result TEXT NOT NULL, PRIMARY KEY (username, id)
);
CREATE INDEX IF NOT EXISTS attempt_ids_at ON attempt_ids (at);
CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY, username TEXT NOT NULL, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
  hour INT NOT NULL DEFAULT 19, created_at INT, last_sent_day TEXT
);
`;

export function openDb(path) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  db.exec(SCHEMA);
  migrate(db);
  const store = new Store(db);
  store.dropRepeatPuzzles();
  return store;
}

/** Bring databases from the single-player version up to date. */
function migrate(db) {
  const owner = db.prepare("SELECT value FROM settings WHERE key = 'username'").get()?.value ?? null;
  // lesson progress used to be global; it belonged to the one player there was
  if (!db.prepare("SELECT 1 FROM pragma_table_info('lessons') WHERE name = 'username'").get()) {
    db.exec('BEGIN');
    db.exec(`ALTER TABLE lessons RENAME TO lessons_old;
      CREATE TABLE lessons (
        username TEXT NOT NULL, id TEXT NOT NULL, due_at INT, interval_days REAL DEFAULT 0, ease REAL DEFAULT 2.5,
        reps INT DEFAULT 0, lapses INT DEFAULT 0, last_result TEXT, best INT, completed_at INT,
        PRIMARY KEY (username, id));`);
    if (owner) {
      db.prepare(`INSERT INTO lessons SELECT ?, id, due_at, interval_days, ease, reps, lapses, last_result, best, completed_at
        FROM lessons_old`).run(owner);
    }
    db.exec('DROP TABLE lessons_old; COMMIT');
  }
  // profiles gained a site (Chess.com or Lichess), a PIN and a sync time
  // and later a choice to appear in the weekly comparison; attempts record how they were made (timed, drill)
  const addColumn = (table, col, type) => {
    if (!db.prepare('SELECT 1 FROM pragma_table_info(?) WHERE name = ?').get(table, col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${type}`);
  };
  for (const [col, type] of [['site', "TEXT DEFAULT 'chesscom'"], ['handle', 'TEXT'], ['pin_hash', 'TEXT'], ['last_sync_at', 'INT'], ['share_stats', 'INT DEFAULT 1'],
    ['coach', 'INT DEFAULT 0'], ['share_coach', 'INT DEFAULT 1']]) {
    addColumn('profiles', col, type);
  }
  addColumn('attempts', 'mode', 'TEXT');
  addColumn('public_attempts', 'mode', 'TEXT');
  addColumn('public_attempts', 'for_puzzle', 'INT'); // a fresh position practising a puzzle you missed
  addColumn('activity', 'ref', 'TEXT'); // which lesson, for homework
  // everyone with games, plus the old single player, has a profile
  const now = Date.now();
  if (owner) db.prepare('INSERT OR IGNORE INTO profiles (username, created_at) VALUES (?, ?)').run(owner, now);
  db.prepare('INSERT OR IGNORE INTO profiles (username, created_at) SELECT DISTINCT username, ? FROM games').run(now);
  db.exec(`UPDATE profiles SET site = CASE WHEN username LIKE '%@lichess' THEN 'lichess' ELSE 'chesscom' END,
    handle = REPLACE(username, '@lichess', '') WHERE handle IS NULL`);
}

const json = (v) => JSON.stringify(v);
const parse = (v) => (v == null ? null : JSON.parse(v));

function puzzleRow(r) {
  if (!r) return null;
  return {
    ...r,
    solutions: parse(r.solutions),
    best_line: parse(r.best_line),
    refutation: parse(r.refutation),
    tags: parse(r.tags),
  };
}

export class Store {
  constructor(db) { this.db = db; }

  tx(fn) {
    this.db.exec('BEGIN');
    try { const r = fn(); this.db.exec('COMMIT'); return r; }
    catch (e) { this.db.exec('ROLLBACK'); throw e; }
  }

  getSetting(key, fallback = null) {
    return this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key)?.value ?? fallback;
  }
  setSetting(key, value) {
    this.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(key, String(value));
  }

  /** Insert games, ignoring ones already stored. Returns how many were new. */
  insertGames(games) {
    const stmt = this.db.prepare(`INSERT OR IGNORE INTO games
      (id, username, url, pgn, white, black, white_elo, black_elo, user_color, user_elo, result, result_detail,
       time_class, time_control, base_seconds, increment, rated, end_time, eco, opening, opening_family)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    return this.tx(() => {
      let added = 0;
      const owner = this.db.prepare('SELECT username FROM games WHERE id = ?');
      for (const g of games) {
        // two players here may have played each other: each keeps their own copy of the game
        const taken = owner.get(g.id);
        const id = taken && taken.username !== g.username ? `${g.id}~${g.username}` : g.id;
        added += Number(stmt.run(id, g.username, g.url, g.pgn, g.white, g.black, g.whiteElo, g.blackElo,
          g.userColor, g.userElo, g.result, g.resultDetail, g.timeClass, g.timeControl, g.baseSeconds,
          g.increment, g.rated, g.endTime, g.eco, g.opening, g.openingFamily).changes);
      }
      return added;
    });
  }

  /** Rehydrate a stored game into the shape analyseGame expects. */
  gameForAnalysis(row) {
    return {
      id: row.id, pgn: row.pgn, userColor: row.user_color,
      baseSeconds: row.base_seconds, resultDetail: row.result_detail,
    };
  }

  unanalyzedGames(username, { limit = 50, timeClasses = null } = {}) {
    const rows = this.db.prepare(
      'SELECT * FROM games WHERE username = ? AND analyzed_at IS NULL ORDER BY end_time DESC',
    ).all(username);
    return rows.filter((r) => !timeClasses || timeClasses.includes(r.time_class)).slice(0, limit);
  }

  saveAnalysis(gameId, result) {
    const mstmt = this.db.prepare(`INSERT OR REPLACE INTO moves
      (game_id, ply, color, is_user, san, uci, fen_before, eval_before, eval_after, best_uci, best_san, pv,
       win_before, win_after, win_drop, accuracy, classification, phase, clock, clock_bucket)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const pstmt = this.db.prepare(`INSERT OR IGNORE INTO puzzles
      (game_id, ply, fen, color, played_san, played_uci, solutions, best_line, refutation,
       win_before, win_after_played, win_after_best, classification, phase, clock_bucket, tags, due_at, created_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    const now = Date.now();
    this.tx(() => {
      for (const m of result.moves) {
        mstmt.run(gameId, m.ply, m.color, m.isUser ? 1 : 0, m.san, m.uci, m.fenBefore, m.evalBefore, m.evalAfter,
          m.bestUci, m.bestSan, m.pv.join(' '), m.winBefore, m.winAfter, m.winDrop, m.accuracy,
          m.classification, m.phase, m.clock, m.clockBucket);
      }
      for (const p of result.puzzles) {
        pstmt.run(p.gameId, p.ply, p.fen, p.color, p.playedSan, p.playedUci, json(p.solutions), json(p.bestLine),
          json(p.refutation), p.winBefore, p.winAfterPlayed, p.winAfterBest, p.classification, p.phase,
          p.clockBucket, json(p.tags), now, now);
      }
      this.db.prepare('UPDATE games SET analyzed_at = ?, user_accuracy = ?, opp_accuracy = ? WHERE id = ?')
        .run(now, result.userAccuracy, result.oppAccuracy, gameId);
    });
  }

  listGames(username, { limit = 200 } = {}) {
    return this.db.prepare(`SELECT g.id, g.url, g.white, g.black, g.white_elo, g.black_elo, g.user_color, g.result,
        g.result_detail, g.time_class, g.time_control, g.end_time, g.opening, g.analyzed_at, g.user_accuracy,
        g.opp_accuracy,
        (SELECT COUNT(*) FROM moves m WHERE m.game_id = g.id AND m.is_user = 1 AND m.classification = 'blunder') AS blunders,
        (SELECT COUNT(*) FROM moves m WHERE m.game_id = g.id AND m.is_user = 1 AND m.classification = 'mistake') AS mistakes
      FROM games g WHERE g.username = ? ORDER BY g.end_time DESC LIMIT ?`).all(username, limit);
  }

  getGame(id) {
    const game = this.db.prepare('SELECT * FROM games WHERE id = ?').get(id);
    if (!game) return null;
    const moves = this.db.prepare('SELECT * FROM moves WHERE game_id = ? ORDER BY ply').all(id);
    const puzzles = this.db.prepare('SELECT id, ply FROM puzzles WHERE game_id = ?').all(id);
    return { game, moves, puzzles };
  }

  getPuzzle(id) {
    // clock_before: what the player had left when they had to find this move (their clock after the
    // previous move, plus the increment), for the time-trouble drill
    return puzzleRow(this.db.prepare(`SELECT p.*, g.username AS owner, g.url AS game_url, g.opening, g.white, g.black, g.time_class,
        g.base_seconds, g.increment,
        CASE WHEN p.ply < 2 THEN g.base_seconds ELSE (SELECT m.clock + COALESCE(g.increment, 0) FROM moves m
          WHERE m.game_id = p.game_id AND m.ply = p.ply - 2) END AS clock_before
      FROM puzzles p JOIN games g ON g.id = p.game_id WHERE p.id = ?`).get(id));
  }

  /** Delete puzzles that repeat an earlier puzzle of the same game (see puzzles.js), with their attempts. */
  dropRepeatPuzzles() {
    const rows = this.db.prepare(`SELECT id, game_id, ply, json_extract(best_line, '$.uci[0]') AS best
      FROM puzzles ORDER BY game_id, ply`).all();
    const drop = [];
    let game = null;
    let kept = [];
    for (const r of rows) {
      if (r.game_id !== game) { game = r.game_id; kept = []; }
      if (isRepeat(kept, r)) drop.push(r.id); else kept.push(r);
    }
    if (!drop.length) return 0;
    this.tx(() => {
      for (const id of drop) {
        this.db.prepare('DELETE FROM attempts WHERE puzzle_id = ?').run(id);
        this.db.prepare('DELETE FROM puzzles WHERE id = ?').run(id);
      }
    });
    return drop.length;
  }

  /**
   * Next puzzle to drill. Order: spaced reviews that are due, then puzzles you missed recently
   * (once they're due again), then new ones (newest games first). A puzzle you tried in the last
   * few attempts is held back so the same one doesn't keep coming round.
   * filter: phase, tag, opening, game (one game's puzzles), drill: 'clock' (positions with clock data,
   * the ones you reached short of time first).
   */
  nextPuzzle(username, { now = Date.now(), filter = {}, spacing = 6 } = {}) {
    const where = ['g.username = ?', 'p.due_at <= ?'];
    const args = [username, now];
    if (filter.phase) { where.push('p.phase = ?'); args.push(filter.phase); }
    if (filter.tag) { where.push('EXISTS (SELECT 1 FROM json_each(p.tags) WHERE value = ?)'); args.push(filter.tag); }
    if (filter.opening) { where.push('g.opening_family = ?'); args.push(filter.opening); }
    if (filter.game) { where.push('p.game_id = ?'); args.push(filter.game); }
    if (filter.drill === 'clock') where.push('p.clock_bucket IS NOT NULL');
    const first = filter.drill === 'clock' ? "CASE WHEN p.clock_bucket IN ('low', 'time-trouble') THEN 0 ELSE 1 END," : '';
    const pick = (holdBack) => this.db.prepare(`SELECT p.id FROM puzzles p JOIN games g ON g.id = p.game_id
      WHERE ${where.join(' AND ')}
        AND p.id NOT IN (SELECT a.puzzle_id FROM attempts a JOIN puzzles p2 ON p2.id = a.puzzle_id
          JOIN games g2 ON g2.id = p2.game_id WHERE g2.username = g.username ORDER BY a.id DESC LIMIT ?)
      ORDER BY ${first} CASE WHEN p.reps = 0 THEN 2 WHEN p.interval_days >= 1 THEN 0 ELSE 1 END,
        CASE WHEN p.reps = 0 THEN 0 ELSE p.due_at END, g.end_time DESC, p.ply LIMIT 1`).get(...args, holdBack);
    // with only a few puzzles left, relax the spacing, but never repeat the one just tried if there's another
    const row = pick(spacing) ?? pick(1) ?? pick(0);
    return row ? this.getPuzzle(row.id) : null;
  }

  puzzleCounts(username, now = Date.now()) {
    return this.db.prepare(`SELECT
        COUNT(*) AS total,
        SUM(p.reps = 0) AS fresh,
        SUM(p.reps > 0 AND p.due_at <= ?) AS due,
        SUM(p.reps > 0 AND p.interval_days >= 21) AS mastered
      FROM puzzles p JOIN games g ON g.id = p.game_id WHERE g.username = ?`).get(now, username);
  }

  /**
   * Record an answer to one of your puzzles. An answer older than the latest one recorded (sent late from
   * a device that was offline) is kept for the history but doesn't overwrite the newer schedule.
   */
  recordAttempt(puzzleId, { correct, ms, moveUci, schedule, mode = null, now = Date.now() }) {
    this.tx(() => {
      const latest = this.db.prepare('SELECT MAX(at) AS at FROM attempts WHERE puzzle_id = ?').get(puzzleId)?.at;
      this.db.prepare('INSERT INTO attempts (puzzle_id, at, correct, ms, move_uci, mode) VALUES (?,?,?,?,?,?)')
        .run(puzzleId, now, correct ? 1 : 0, ms ?? null, moveUci ?? null, mode);
      if (latest != null && latest > now) return; // stale replay
      this.db.prepare(`UPDATE puzzles SET due_at = ?, interval_days = ?, ease = ?, reps = ?, lapses = ?, last_result = ?
        WHERE id = ?`).run(schedule.dueAt, schedule.intervalDays, schedule.ease, schedule.reps, schedule.lapses,
        correct ? 'pass' : 'fail', puzzleId);
    });
  }

  /** The judgement already given for a client's answer id, or null if this answer is new. */
  answeredAttempt(username, id) {
    const r = id ? this.db.prepare('SELECT result FROM attempt_ids WHERE username = ? AND id = ?').get(username, id) : null;
    return r ? JSON.parse(r.result) : null;
  }
  /** Remember an answer id with its judgement (kept 30 days, so a late replay of it counts once). */
  rememberAttempt(username, id, result, now = Date.now()) {
    if (!id) return;
    this.db.prepare('DELETE FROM attempt_ids WHERE at < ?').run(now - 30 * 86_400_000);
    this.db.prepare('INSERT OR IGNORE INTO attempt_ids (username, id, at, result) VALUES (?, ?, ?, ?)').run(username, id, now, JSON.stringify(result));
  }

  /** Everyone who uses this GM (no secrets: `pin` only says whether one is set). */
  profiles() {
    return this.db.prepare(`SELECT p.username, p.site, p.handle, p.pin_hash IS NOT NULL AS pin, p.last_sync_at, p.share_stats,
        p.coach, p.share_coach, (SELECT COUNT(*) FROM games g WHERE g.username = p.username) AS games
      FROM profiles p ORDER BY p.created_at, p.rowid`).all()
      .map((p) => ({ ...p, pin: !!p.pin, share_stats: p.share_stats !== 0, coach: !!p.coach, share_coach: p.share_coach !== 0 }));
  }
  profile(username) { return this.db.prepare('SELECT * FROM profiles WHERE username = ?').get(username) ?? null; }
  hasProfile(username) { return !!this.profile(username); }
  addProfile(username, { site = 'chesscom', handle = username } = {}) {
    this.db.prepare('INSERT OR IGNORE INTO profiles (username, created_at, site, handle) VALUES (?, ?, ?, ?)')
      .run(username, Date.now(), site, handle);
  }
  setPinHash(username, pinHash) {
    this.tx(() => {
      this.db.prepare('UPDATE profiles SET pin_hash = ? WHERE username = ?').run(pinHash, username);
      this.db.prepare('DELETE FROM sessions WHERE username = ?').run(username); // sign out every device
    });
  }
  addSession(username, tokenHash) {
    this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?)').run(tokenHash, username, Date.now());
  }
  hasSession(username, tokenHash) {
    return !!this.db.prepare('SELECT 1 FROM sessions WHERE token_hash = ? AND username = ?').get(tokenHash, username);
  }
  markSynced(username, at = Date.now()) { this.db.prepare('UPDATE profiles SET last_sync_at = ? WHERE username = ?').run(at, username); }
  setShareStats(username, share) { this.db.prepare('UPDATE profiles SET share_stats = ? WHERE username = ?').run(share ? 1 : 0, username); }

  /** Training that leaves no other trace (lessons, games against the coach), for streaks. */
  logActivity(username, kind, at = Date.now(), ref = null) {
    this.db.prepare('INSERT INTO activity (username, at, kind, ref) VALUES (?, ?, ?, ?)').run(username, at, kind, ref);
  }

  // ---- daily reminders (web push) ----
  savePushSub(username, { endpoint, p256dh, auth, hour, lastSentDay = null }) {
    this.db.prepare(`INSERT INTO push_subs (endpoint, username, p256dh, auth, hour, created_at, last_sent_day) VALUES (?,?,?,?,?,?,?)
      ON CONFLICT(endpoint) DO UPDATE SET username = excluded.username, p256dh = excluded.p256dh, auth = excluded.auth,
      hour = excluded.hour, last_sent_day = excluded.last_sent_day`).run(endpoint, username, p256dh, auth, hour, Date.now(), lastSentDay);
  }
  pushSub(endpoint) { return this.db.prepare('SELECT * FROM push_subs WHERE endpoint = ?').get(endpoint) ?? null; }
  pushSubs() { return this.db.prepare('SELECT * FROM push_subs').all(); }
  deletePushSub(endpoint) { this.db.prepare('DELETE FROM push_subs WHERE endpoint = ?').run(endpoint); }
  markReminded(endpoint, day) { this.db.prepare('UPDATE push_subs SET last_sent_day = ? WHERE endpoint = ?').run(day, endpoint); }

  lessonProgress(username) {
    return Object.fromEntries(this.db.prepare('SELECT * FROM lessons WHERE username = ?').all(username).map((r) => [r.id, r]));
  }

  /** Record a lesson result: 'learned' (walked through), 'pass'/'fail' (recall drill), or a position score. */
  saveLesson(username, id, { result, schedule, best, now = Date.now() }) {
    const prev = this.db.prepare('SELECT * FROM lessons WHERE username = ? AND id = ?').get(username, id);
    const s = schedule ?? { dueAt: now, intervalDays: 0, ease: prev?.ease ?? 2.5, reps: prev?.reps ?? 0, lapses: prev?.lapses ?? 0 };
    const newBest = best == null ? prev?.best ?? null : Math.min(best, prev?.best ?? Infinity);
    this.db.prepare(`INSERT INTO lessons (username, id, due_at, interval_days, ease, reps, lapses, last_result, best, completed_at)
      VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(username, id) DO UPDATE SET due_at = excluded.due_at, interval_days = excluded.interval_days,
      ease = excluded.ease, reps = excluded.reps, lapses = excluded.lapses, last_result = excluded.last_result,
      best = excluded.best, completed_at = COALESCE(excluded.completed_at, lessons.completed_at)`)
      .run(username, id, s.dueAt, s.intervalDays, s.ease, s.reps, s.lapses, result, newBest,
        result === 'pass' || result === 'solved' ? now : null);
    return this.db.prepare('SELECT * FROM lessons WHERE username = ? AND id = ?').get(username, id);
  }

  // ---- Lichess puzzle set ----
  replacePublicPuzzles(rows) {
    const ins = this.db.prepare('INSERT INTO public_puzzles VALUES (?,?,?,?,?,?,?)');
    this.tx(() => {
      this.db.exec('DELETE FROM public_puzzles');
      for (const r of rows) ins.run(r.id, r.fen, r.moves, r.rating, r.themes, r.popularity, r.url);
    });
  }
  publicCount() { return this.db.prepare('SELECT COUNT(*) AS n FROM public_puzzles').get().n; }

  getPublic(username, id) {
    return this.db.prepare(`SELECT q.*, pr.reps, pr.ease, pr.interval_days, pr.lapses, pr.last_result
      FROM public_puzzles q LEFT JOIN public_progress pr ON pr.puzzle_id = q.id AND pr.username = ?
      WHERE q.id = ?`).get(username, id) ?? null;
  }

  /**
   * Next Lichess puzzle: a due review first, else a new one near `rating`, preferring `themes`
   * (whatever your own games say you need). Recently tried puzzles are held back.
   */
  nextPublic(username, { rating, themes = [], strict = false, freshOnly = false, now = Date.now() } = {}) {
    const recent = `SELECT puzzle_id FROM public_attempts WHERE username = ? ORDER BY id DESC LIMIT 6`;
    // strict: only these themes (practising one theme), reviews included
    const only = strict && themes.length ? `AND (${themes.map(() => "(' ' || q.themes || ' ') LIKE ?").join(' OR ')})` : '';
    const onlyArgs = only ? themes.map((t) => `% ${t} %`) : [];
    const due = this.db.prepare(`SELECT q.id FROM public_progress pr JOIN public_puzzles q ON q.id = pr.puzzle_id
      WHERE pr.username = ? AND pr.due_at <= ? AND q.id NOT IN (${recent}) ${only} ORDER BY pr.due_at LIMIT 1`).get(username, now, username, ...onlyArgs);
    if (due && !freshOnly) return this.getPublic(username, due.id);
    const fresh = (lo, hi, theme) => this.db.prepare(`SELECT q.id FROM public_puzzles q
      WHERE q.rating BETWEEN ? AND ? ${theme ? 'AND (\' \' || q.themes || \' \') LIKE ?' : ''}
        AND NOT EXISTS (SELECT 1 FROM public_progress pr WHERE pr.username = ? AND pr.puzzle_id = q.id)
      ORDER BY random() LIMIT 1`).get(...[lo, hi, ...(theme ? [`% ${theme} %`] : []), username]);
    const target = Math.max(500, Math.min(2800, rating ?? 1200));
    for (const theme of strict ? themes : [...themes, null]) {
      const row = fresh(target - 200, target + 200, theme) ?? fresh(target - 500, target + 500, theme) ?? (strict ? fresh(0, 9999, theme) : null);
      if (row) return this.getPublic(username, row.id);
    }
    return null;
  }

  recordPublicAttempt(username, id, { correct, ms, schedule, mode = null, forPuzzle = null, now = Date.now() }) {
    this.tx(() => {
      const latest = this.db.prepare('SELECT MAX(at) AS at FROM public_attempts WHERE username = ? AND puzzle_id = ?').get(username, id)?.at;
      this.db.prepare('INSERT INTO public_attempts (username, puzzle_id, at, correct, ms, mode, for_puzzle) VALUES (?,?,?,?,?,?,?)')
        .run(username, id, now, correct ? 1 : 0, ms ?? null, mode, forPuzzle);
      if (latest != null && latest > now) return; // stale replay: keep the newer schedule
      this.db.prepare(`INSERT INTO public_progress (username, puzzle_id, due_at, interval_days, ease, reps, lapses, last_result)
        VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(username, puzzle_id) DO UPDATE SET due_at = excluded.due_at,
        interval_days = excluded.interval_days, ease = excluded.ease, reps = excluded.reps, lapses = excluded.lapses,
        last_result = excluded.last_result`)
        .run(username, id, schedule.dueAt, schedule.intervalDays, schedule.ease, schedule.reps, schedule.lapses, correct ? 'pass' : 'fail');
    });
  }

  /**
   * Should a missed puzzle be practised with a fresh position first? Yes when you missed it last time
   * and haven't tried a "same idea" Lichess puzzle for it since.
   */
  wantsTransfer(username, puzzle) {
    if (!puzzle || puzzle.last_result !== 'fail' || !puzzle.reps) return false;
    const last = this.db.prepare('SELECT MAX(at) AS at FROM attempts WHERE puzzle_id = ?').get(puzzle.id).at ?? 0;
    return !this.db.prepare('SELECT 1 FROM public_attempts WHERE username = ? AND for_puzzle = ? AND at > ?').get(username, puzzle.id, last);
  }

  // ---- won positions from your games, played out until you win ----
  /** Positions where you were winning and then went wrong, with how often you've played them out and won. */
  wonPositions(username) {
    return this.db.prepare(`SELECT p.id, p.game_id, p.ply, p.fen, p.color, p.win_before, g.white, g.black, g.time_class, g.end_time,
        (SELECT COUNT(*) FROM conversions c WHERE c.puzzle_id = p.id AND c.username = ?) AS tries,
        (SELECT COUNT(*) FROM conversions c WHERE c.puzzle_id = p.id AND c.username = ? AND c.result = 'win') AS wins,
        (SELECT MAX(at) FROM conversions c WHERE c.puzzle_id = p.id AND c.username = ?) AS last_at
      FROM puzzles p JOIN games g ON g.id = p.game_id, json_each(p.tags) t
      WHERE g.username = ? AND t.value = 'threw-away-win'
      ORDER BY g.end_time DESC, p.ply`).all(username, username, username, username);
  }
  /**
   * The next won position to play out: ones you haven't won yet (fewest tries, then the first slip in each
   * game before later ones from the same game, then the most winning), then ones won longest ago.
   * `skip`: the one you just played.
   */
  nextWonPosition(username, { skip = null } = {}) {
    const all = this.wonPositions(username);
    const rank = new Map();
    for (const p of [...all].sort((a, b) => a.ply - b.ply)) {
      const n = [...rank.keys()].filter((q) => q.game_id === p.game_id).length;
      rank.set(p, n);
    }
    const pool = all.filter((p) => p.id !== skip);
    const open = pool.filter((p) => !p.wins).sort((a, b) => a.tries - b.tries || rank.get(a) - rank.get(b) || b.win_before - a.win_before);
    const next = open[0] ?? pool.sort((a, b) => (a.last_at ?? 0) - (b.last_at ?? 0))[0] ?? all[0] ?? null;
    return { position: next, total: all.length, won: all.filter((p) => p.wins).length };
  }
  recordConversion(username, puzzleId, result, at = Date.now()) {
    this.db.prepare('INSERT INTO conversions (username, puzzle_id, at, result) VALUES (?, ?, ?, ?)').run(username, puzzleId, at, result);
  }

  // ---- quick drills ("Is it safe?") ----
  recordDrill(username, kind, { correct, ms = null, ref = null }, at = Date.now()) {
    this.db.prepare('INSERT INTO drill_attempts (username, at, kind, correct, ms, ref) VALUES (?, ?, ?, ?, ?, ?)')
      .run(username, at, kind, correct ? 1 : 0, ms, ref);
  }
  /** Answers, accuracy and average speed for a drill since `since` (ms). */
  drillStats(username, kind, since = 0) {
    return this.db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(correct), 0) AS correct, AVG(ms) AS ms FROM drill_attempts
      WHERE username = ? AND kind = ? AND at >= ?`).get(username, kind, since);
  }

  // ---- coaches and homework ----
  setCoach(username, coach) { this.db.prepare('UPDATE profiles SET coach = ? WHERE username = ?').run(coach ? 1 : 0, username); }
  setShareCoach(username, share) { this.db.prepare('UPDATE profiles SET share_coach = ? WHERE username = ?').run(share ? 1 : 0, username); }
  addHomework(coach, student, { kind, ref = null, goal = 1, note = null }, at = Date.now()) {
    return Number(this.db.prepare(`INSERT INTO homework (coach, student, kind, ref, goal, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(coach, student, kind, ref, goal, note, at).lastInsertRowid);
  }
  homeworkFor(student) { return this.db.prepare('SELECT * FROM homework WHERE student = ? ORDER BY created_at DESC').all(student); }
  homeworkBy(coach) { return this.db.prepare('SELECT * FROM homework WHERE coach = ? ORDER BY created_at DESC').all(coach); }
  homework(id) { return this.db.prepare('SELECT * FROM homework WHERE id = ?').get(id) ?? null; }
  deleteHomework(id) { this.db.prepare('DELETE FROM homework WHERE id = ?').run(id); }
  markHomeworkDone(id, at = Date.now()) { this.db.prepare('UPDATE homework SET done_at = ? WHERE id = ? AND done_at IS NULL').run(at, id); }

  // ---- finding your own mistakes before the engine shows them ----
  selfReview(username, gameId) {
    const r = this.db.prepare('SELECT * FROM self_reviews WHERE username = ? AND game_id = ?').get(username, gameId);
    return r ? { ...r, picks: parse(r.picks) } : null;
  }
  saveSelfReview(username, gameId, { picks, found, total }, at = Date.now()) {
    this.db.prepare(`INSERT INTO self_reviews (username, game_id, picks, found, total, at) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(username, game_id) DO UPDATE SET picks = excluded.picks, found = excluded.found, total = excluded.total, at = excluded.at`)
      .run(username, gameId, json(picks), found, total, at);
  }

  all(sql, ...args) { return this.db.prepare(sql).all(...args); }
  get(sql, ...args) { return this.db.prepare(sql).get(...args); }
}
