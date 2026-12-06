#!/usr/bin/env node
// Build the rating baselines GM compares you with, from the Lichess open database (CC0):
//   src/data/baselines.json        habits per rating band (hung pieces, clock, converting wins, …)
//   src/data/rating-openings.json  what players in each band play in the first moves, and how it scores
// It streams the start of one monthly file (no full download), keeps rated rapid games where both
// players are in the same band, and analyses a sample of them with Stockfish exactly like your own games.
//
//   node scripts/baselines.js [--month 2026-11] [--per-band 150] [--tree-per-band 3000] [--nodes 60000] [--workers 16]
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { Chess } from 'chess.js';
import { analyseGame } from '../src/analysis.js';
import { EnginePool } from '../src/engine.js';
import { sideMetrics, aggregate } from '../src/metrics.js';
import { BANDS, bandOf } from '../src/baselines.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const lastMonth = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1); return d.toISOString().slice(0, 7); };
const MONTH = arg('month', lastMonth());
const PER_BAND = Number(arg('per-band', 150));
const TREE_PER_BAND = Number(arg('tree-per-band', 3000));
const NODES = Number(arg('nodes', 60000));
const WORKERS = Number(arg('workers', 16));
const MAX_GAMES = Number(arg('max-games', 8_000_000)); // stop scanning after this many games, filled or not
const TREE_PLIES = 12;
const OUT = join(ROOT, 'src', 'data');
const URL_ = `https://database.lichess.org/standard/lichess_db_standard_rated_${MONTH}.pgn.zst`;

const fen4 = (fen) => fen.split(' ').slice(0, 4).join(' ');
const log = (...a) => console.error(new Date().toISOString().slice(11, 19), ...a);

/** Stream games ({ headers, moves }) from the monthly file until `stop()` says enough. */
async function* games(signal) {
  const res = await fetch(URL_, { signal, headers: { 'user-agent': 'GM chess trainer (rating baselines)' } });
  if (!res.ok) throw new Error(`Lichess database returned ${res.status} for ${URL_}`);
  const zstd = spawn('zstd', ['-dcq'], { stdio: ['pipe', 'pipe', 'ignore'] });
  const body = Readable.fromWeb(res.body);
  body.on('error', () => {}); // aborting the download once we have enough is expected
  zstd.stdout.on('error', () => {});
  body.pipe(zstd.stdin).on('error', () => {});
  signal.addEventListener('abort', () => zstd.kill());
  let headers = {};
  let moves = '';
  for await (const line of createInterface({ input: zstd.stdout })) {
    if (line.startsWith('[')) {
      if (moves) { yield { headers, moves }; headers = {}; moves = ''; }
      const m = line.match(/^\[(\w+) "(.*)"\]$/);
      if (m) headers[m[1]] = m[2];
    } else if (line.trim()) moves += `${line} `;
  }
}

/** Rated rapid (8–20 minutes), standard, both players in one band. Returns the band index or -1. */
function bandFor(h) {
  if (!/Rated Rapid/.test(h.Event ?? '')) return -1;
  const [base] = (h.TimeControl ?? '').split('+').map(Number);
  if (!(base >= 480 && base <= 1200)) return -1;
  if (!['Normal', 'Time forfeit'].includes(h.Termination)) return -1;
  const w = Number(h.WhiteElo), b = Number(h.BlackElo);
  if (!w || !b || Math.abs(w - b) > 150) return -1;
  return bandOf((w + b) / 2);
}

const sanTokens = (movetext) => movetext.replace(/\{[^}]*\}/g, ' ').replace(/\d+\.(\.\.)?/g, ' ')
  .split(/\s+/).filter((t) => t && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t) && !t.startsWith('$'));

async function collect() {
  const tree = BANDS.map(() => new Map()); // fen4 -> Map(san -> [n, white wins, draws, black wins])
  const treeCount = BANDS.map(() => 0);
  const sample = BANDS.map(() => []);
  const ctl = new AbortController();
  let scanned = 0;
  try {
    for await (const g of games(ctl.signal)) {
      if (++scanned % 200_000 === 0) log(`scanned ${scanned}; tree`, treeCount.join('/'), 'sample', sample.map((s) => s.length).join('/'));
      const band = bandFor(g.headers);
      if (band < 0) { if (scanned >= MAX_GAMES) break; continue; }
      const sans = sanTokens(g.moves);
      if (sans.length < 10) continue;
      const result = g.headers.Result;
      if (treeCount[band] < TREE_PER_BAND) {
        treeCount[band]++;
        const chess = new Chess();
        for (const san of sans.slice(0, TREE_PLIES)) {
          const key = fen4(chess.fen());
          let m;
          try { m = chess.move(san); } catch { break; }
          const at = tree[band].get(key) ?? new Map();
          const s = at.get(m.san) ?? [0, 0, 0, 0];
          s[0]++; s[result === '1-0' ? 1 : result === '0-1' ? 3 : 2]++;
          at.set(m.san, s);
          tree[band].set(key, at);
        }
      }
      if (sample[band].length < PER_BAND) {
        sample[band].push({ id: g.headers.Site, pgn: g.moves, headers: g.headers });
      }
      const done = treeCount.every((n) => n >= TREE_PER_BAND) && sample.every((s) => s.length >= PER_BAND);
      if (done || scanned >= MAX_GAMES) break;
    }
  } finally { ctl.abort(); }
  log(`scanned ${scanned} games`);
  return { tree, treeCount, sample, scanned };
}

async function analyse(sample) {
  const pool = new EnginePool(WORKERS);
  const total = sample.reduce((a, s) => a + s.length, 0);
  let done = 0;
  const perBand = await Promise.all(sample.map((games) => Promise.all(games.map((g) => pool.withEngine(async (engine) => {
    const [base, inc] = g.headers.TimeControl.split('+').map(Number);
    const result = g.headers.Result;
    const drawn = result === '1/2-1/2';
    const game = { id: g.id, pgn: g.pgn, userColor: 'w', resultDetail: drawn ? 'agreed' : null, baseSeconds: base };
    let analysed;
    try { analysed = await analyseGame(game, engine, { nodes: NODES, puzzles: false }); } catch { return []; }
    if (++done % 50 === 0) log(`analysed ${done}/${total}`);
    const onTime = g.headers.Termination === 'Time forfeit';
    return ['w', 'b'].map((color) => sideMetrics({
      moves: analysed.moves, color, baseSeconds: base, increment: inc,
      result: drawn ? 'draw' : (result === '1-0') === (color === 'w') ? 'win' : 'loss',
      lostOnTime: onTime,
    }));
  })))));
  pool.close();
  return perBand.map((games) => games.flat());
}

const round = (x, d = 2) => (x == null ? null : Math.round(x * 10 ** d) / 10 ** d);

async function main() {
  log(`reading ${URL_}`);
  const { tree, treeCount, sample, scanned } = await collect();
  log('analysing', sample.map((s) => s.length).join('/'), `games at ${NODES} nodes with ${WORKERS} engines`);
  const metrics = await analyse(sample);
  const bands = BANDS.map((b, i) => {
    const a = aggregate(metrics[i]);
    return { ...b, sampleGames: sample[i].length, treeGames: treeCount[i],
      ...Object.fromEntries(Object.entries(a).map(([k, v]) => [k, round(v, 3)])) };
  });
  mkdirSync(OUT, { recursive: true });
  const source = { name: 'Lichess open database', url: URL_, license: 'CC0', month: MONTH, speed: 'rapid (8-20 minutes)', scanned, nodes: NODES };
  writeFileSync(join(OUT, 'baselines.json'), `${JSON.stringify({ source, generatedAt: new Date().toISOString().slice(0, 10), bands }, null, 1)}\n`);

  // the opening tree: positions seen at least 20 times in a band, moves played at least 3 times
  const positions = {};
  tree.forEach((t, i) => {
    for (const [key, moves] of t) {
      const total = [...moves.values()].reduce((a, s) => a + s[0], 0);
      if (total < 20) continue;
      const kept = Object.fromEntries([...moves].filter(([, s]) => s[0] >= 3).sort((a, b) => b[1][0] - a[1][0]));
      (positions[key] ??= {})[i] = kept;
    }
  });
  writeFileSync(join(OUT, 'rating-openings.json'), JSON.stringify({ source, plies: TREE_PLIES, bands: BANDS, positions }));
  log('wrote', join(OUT, 'baselines.json'), 'and rating-openings.json with', Object.keys(positions).length, 'positions');
  for (const b of bands) log(b.label, `games ${b.games}`, `hung ${b.hungPerGame}`, `timeouts ${b.timeoutShare}`, `convert ${b.convertRate}`, `opening ${b.openingSeconds}s`);
}

main().catch((e) => { console.error(e); process.exit(1); });
