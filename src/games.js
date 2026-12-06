// Turn Chess.com game records into normalized games and move lists.
import { Chess } from 'chess.js';

const STANDARD_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const DRAW_RESULTS = new Set([
  'agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient',
]);
const FAMILY_ENDINGS = new Set(['Opening', 'Game', 'Defense', 'Attack', 'Gambit', 'System']);

/** "Sicilian-Defense-Najdorf-Variation-6.Be3" -> { name, family } */
export function openingFromEcoUrl(ecoUrl) {
  if (!ecoUrl) return { name: 'Unknown', family: 'Unknown' };
  // The slug ends with the moves that define the line ("-6.Be3", "...7.Bb2-Bb7"); drop them.
  const slug = decodeURIComponent(ecoUrl.split('/openings/')[1] ?? '').replace(/(\.\.\.|-?\d+\.).*$/, '');
  const words = slug.split('-').filter(Boolean);
  if (words.length === 0) return { name: 'Unknown', family: 'Unknown' };
  const name = words.join(' ');
  const end = words.findIndex((w) => FAMILY_ENDINGS.has(w));
  const family = end >= 0 ? words.slice(0, end + 1).join(' ') : words.slice(0, 2).join(' ');
  return { name, family };
}

function parseTimeControl(tc) {
  if (!tc || tc.includes('/')) return { baseSeconds: null, increment: null }; // daily
  const [base, inc] = tc.split('+').map(Number);
  return { baseSeconds: base || null, increment: inc || 0 };
}

function outcome(side) {
  if (side.result === 'win') return 'win';
  if (DRAW_RESULTS.has(side.result)) return 'draw';
  return 'loss';
}

/** Normalize a raw Chess.com game for `username`. Returns null for games we skip. */
export function normalizeGame(raw, username) {
  if (raw.rules !== 'chess' || !raw.pgn) return null;
  if (raw.initial_setup && raw.initial_setup !== STANDARD_START) return null;
  const me = username.toLowerCase();
  const userColor =
    raw.white.username.toLowerCase() === me ? 'w' : raw.black.username.toLowerCase() === me ? 'b' : null;
  if (!userColor) return null;
  const mine = userColor === 'w' ? raw.white : raw.black;
  const ecoUrl = raw.eco ?? raw.pgn.match(/\[ECOUrl "([^"]+)"\]/)?.[1];
  const { name, family } = openingFromEcoUrl(ecoUrl);
  const { baseSeconds, increment } = parseTimeControl(raw.time_control);
  return {
    id: raw.uuid ?? raw.url,
    username: me,
    url: raw.url,
    pgn: raw.pgn,
    white: raw.white.username,
    black: raw.black.username,
    whiteElo: raw.white.rating,
    blackElo: raw.black.rating,
    userColor,
    userElo: mine.rating,
    result: outcome(mine),
    // How it ended: for a win, what happened to the opponent; otherwise what happened to us.
    resultDetail: mine.result === 'win' ? (userColor === 'w' ? raw.black : raw.white).result : mine.result,
    timeClass: raw.time_class,
    timeControl: raw.time_control,
    baseSeconds,
    increment,
    rated: raw.rated ? 1 : 0,
    endTime: raw.end_time,
    eco: raw.pgn.match(/\[ECO "([^"]+)"\]/)?.[1] ?? null,
    opening: name,
    openingFamily: family,
  };
}

function clockSeconds(text) {
  const m = text.match(/(\d+):(\d+):(\d+(?:\.\d+)?)/);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

/** Replay a PGN into per-ply records with FENs, UCI moves and remaining clocks. */
export function parseMoves(pgn) {
  const chess = new Chess();
  chess.loadPgn(pgn);
  const history = chess.history({ verbose: true });
  const clocks = [...pgn.matchAll(/\[%clk ([^\]]+)\]/g)].map((m) => clockSeconds(m[1]));
  const hasClocks = clocks.length === history.length;
  return history.map((m, ply) => ({
    ply,
    color: m.color,
    san: m.san,
    uci: m.from + m.to + (m.promotion ?? ''),
    fenBefore: m.before,
    fenAfter: m.after,
    capture: Boolean(m.captured),
    check: m.san.includes('+') || m.san.includes('#'),
    clock: hasClocks ? clocks[ply] : null,
  }));
}

/** Convert a UCI move list into SAN from a starting FEN (stops at the first illegal move). */
export function uciLineToSan(fen, uciMoves) {
  const chess = new Chess(fen);
  const out = [];
  for (const uci of uciMoves) {
    try {
      const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      out.push(m.san);
    } catch {
      break;
    }
  }
  return out;
}
