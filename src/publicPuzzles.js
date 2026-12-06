// Extra puzzles from the Lichess puzzle database (CC0): https://database.lichess.org/#puzzles
// We stream the ~300 MB file once and keep a quality sample spread evenly across ratings.
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { spawn, spawnSync } from 'node:child_process';
import * as zlib from 'node:zlib';
import { Chess } from 'chess.js';

export const PUZZLE_DB_URL = 'https://database.lichess.org/lichess_db_puzzle.csv.zst';
const HEADERS = { 'User-Agent': 'gm-chess-trainer/0.1 (local personal tool)' };

/** Lichess themes that train each kind of mistake GM finds in your games. */
export const TAG_THEMES = {
  'missed-capture': ['hangingPiece', 'capturingDefender', 'trappedPiece'],
  'allowed-capture': ['hangingPiece', 'defensiveMove'],
  'missed-mate': ['mateIn1', 'mateIn2', 'backRankMate'],
  'allowed-mate': ['defensiveMove', 'mateIn2'],
  'missed-check': ['fork', 'skewer', 'discoveredAttack'],
  'threw-away-win': ['advantage', 'crushing'],
  collapsed: ['defensiveMove', 'hangingPiece'],
  'bad-capture': ['intermezzo', 'defensiveMove'],
};

/** Parse one CSV row; null for the header or rows below our quality bar. */
export function parseRow(line) {
  const [id, fen, moves, rating, deviation, popularity, plays, themes, url] = line.split(',');
  if (id === 'PuzzleId' || !moves) return null;
  if (Number(popularity) < 85 || Number(plays) < 300 || Number(deviation) > 90) return null;
  return { id, fen, moves, rating: Number(rating), themes, popularity: Number(popularity), url };
}

/**
 * Download the database and return a sample: up to `perBand` puzzles for every 100 rating points
 * (reservoir sampling, so every qualifying puzzle has the same chance). `onProgress(bytes, total)`.
 */
export async function downloadPuzzleSample({ perBand = 1100, onProgress = () => {}, shouldStop = () => false } = {}) {
  const res = await fetch(PUZZLE_DB_URL, { headers: HEADERS });
  if (!res.ok) throw new Error(`Lichess puzzle database returned ${res.status}`);
  const total = Number(res.headers.get('content-length')) || null;
  let bytes = 0;
  const counted = res.body.pipeThrough(new TransformStream({
    transform(chunk, ctl) { bytes += chunk.byteLength; ctl.enqueue(chunk); },
  }));
  const { stream: text, stop } = decompress(Readable.fromWeb(counted));
  const bands = new Map(); // band -> { seen, kept: [] }
  let n = 0;
  try {
    for await (const line of linesOf(text)) {
      if (++n % 50_000 === 0) { onProgress(bytes, total); if (shouldStop()) break; }
      keep(parseRow(line));
    }
  } finally { stop(); }
  onProgress(bytes, total);
  return [...bands.values()].flatMap((b) => b.kept);

  function keep(p) {
    if (!p) return;
    const band = Math.floor(p.rating / 100);
    let b = bands.get(band);
    if (!b) bands.set(band, (b = { seen: 0, kept: [] }));
    b.seen++;
    if (b.kept.length < perBand) b.kept.push(p);
    else {
      const j = Math.floor(Math.random() * b.seen);
      if (j < perBand) b.kept[j] = p;
    }
  }
}

const HAS_ZSTD_CLI = (() => { try { return spawnSync('zstd', ['--version']).status === 0; } catch { return false; } })();

/**
 * Decompress a .zst stream. The Lichess file starts with a skippable frame that Node's built-in
 * decoder rejects, so the zstd command-line tool is used when it's installed.
 */
function decompress(input) {
  if (HAS_ZSTD_CLI) {
    const child = spawn('zstd', ['-dcq'], { stdio: ['pipe', 'pipe', 'ignore'] });
    pipeline(input, child.stdin).catch(() => {}); // a stop() or a zstd failure ends this early
    child.on('close', (code, signal) => {
      if (code && !signal) child.stdout.destroy(new Error(`zstd failed (exit ${code})`));
    });
    return { stream: child.stdout, stop: () => { input.destroy(); child.kill(); } };
  }
  if (!zlib.createZstdDecompress) throw new Error('Installing the puzzle set needs the zstd program (or Node 22.15+).');
  const z = zlib.createZstdDecompress();
  pipeline(input, z).catch((e) => z.destroy(e));
  return { stream: z, stop: () => { input.destroy(); z.destroy(); } };
}

/** Lines of a byte stream; errors from the stream reject the loop instead of crashing the process. */
async function* linesOf(stream) {
  let rest = '';
  for await (const chunk of stream) {
    const parts = (rest + chunk.toString('utf8')).split('\n');
    rest = parts.pop();
    yield* parts;
  }
  if (rest) yield rest;
}

/**
 * Turn a stored Lichess puzzle into the shape Train uses. Lichess gives the position before the
 * opponent's move; that move is played first, then the solver's moves alternate with replies.
 */
export function toTrainPuzzle(row) {
  const uci = row.moves.split(' ');
  const chess = new Chess(row.fen);
  const mv = (u) => chess.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
  mv(uci[0]);
  const fen = chess.fen();
  const san = uci.slice(1).map((u) => mv(u).san);
  return {
    kind: 'public',
    id: `L-${row.id}`,
    fen,
    color: new Chess(fen).turn(),
    last_move: uci[0],
    solutions: [uci[1]],
    best_line: { uci: uci.slice(1), san },
    rating: row.rating,
    themes: row.themes.split(' '),
    game_url: row.url,
    reps: row.reps ?? 0,
    tags: [],
  };
}
