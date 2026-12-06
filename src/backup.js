// Backups and exports: a daily copy of the database next to it, a full copy on request, and each
// player's games and puzzles as PGN (which any chess program, Lichess or Chess.com can open).
import { mkdirSync, readdirSync, unlinkSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { Chess } from 'chess.js';
import { dayKey } from './today.js';

const sqlString = (s) => `'${String(s).replaceAll("'", "''")}'`;

/** A consistent copy of the whole database in `file` (safe while GM is running). */
export function copyDatabase(store, file) {
  store.db.exec(`VACUUM INTO ${sqlString(file)}`);
}

/**
 * Today's backup in `dir` (gm-YYYY-MM-DD.sqlite), unless it exists; then keep only the newest `keep`.
 * Returns the new file, or null.
 */
export function dailyBackup(store, dir, { keep = 7, now = Date.now() } = {}) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `gm-${dayKey(now)}.sqlite`);
  let made = null;
  if (!existsSync(file)) { copyDatabase(store, file); made = file; }
  const all = readdirSync(dir).filter((f) => /^gm-\d{4}-\d{2}-\d{2}\.sqlite$/.test(f)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - keep))) unlinkSync(join(dir, old));
  return made;
}

/** Every imported game of a player, newest first, as one PGN file. */
export function gamesPgn(store, username) {
  return store.all('SELECT pgn FROM games WHERE username = ? ORDER BY end_time DESC', username)
    .map((g) => g.pgn.trim()).join('\n\n') + '\n';
}

/**
 * The player's puzzles as PGN: the position, the best line, and what was played in the game as a
 * comment, so they can be studied anywhere (e.g. imported into a Lichess study).
 */
export function puzzlesPgn(store, username) {
  const rows = store.all(`SELECT p.fen, p.ply, p.played_san, p.best_line, p.classification, p.phase, g.url, g.white, g.black, g.end_time
    FROM puzzles p JOIN games g ON g.id = p.game_id WHERE g.username = ? ORDER BY g.end_time DESC, p.ply`, username);
  return rows.map((r, i) => {
    const chess = new Chess(r.fen);
    const date = new Date(r.end_time * 1000).toISOString().slice(0, 10).replaceAll('-', '.');
    chess.setHeader('Event', `GM puzzle ${i + 1}: ${r.classification} in the ${r.phase}`);
    chess.setHeader('Site', r.url ?? '?');
    chess.setHeader('Date', date);
    chess.setHeader('White', r.white ?? '?');
    chess.setHeader('Black', r.black ?? '?');
    chess.setHeader('Result', '*');
    chess.setComment(`In the game ${r.played_san} was played. Find the best move.`); // on the starting position
    for (const u of JSON.parse(r.best_line).uci) {
      try { chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { break; }
    }
    return chess.pgn();
  }).join('\n\n') + '\n';
}
