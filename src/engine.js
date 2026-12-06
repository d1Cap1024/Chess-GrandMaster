// Stockfish (WASM, run under Node) behind a small async UCI wrapper and a worker pool.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { findEngine } = require('stockfish');

/** Parse one UCI "info" line into { multipv, depth, score, pv, bound } or null. */
export function parseInfo(line) {
  if (!line.startsWith('info ') || !line.includes(' score ')) return null;
  const t = line.split(' ');
  const out = { multipv: 1, depth: 0, score: null, pv: [], bound: false };
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case 'depth': out.depth = Number(t[++i]); break;
      case 'multipv': out.multipv = Number(t[++i]); break;
      case 'score': {
        const kind = t[++i];
        const value = Number(t[++i]);
        out.score = kind === 'mate' ? { mate: value } : { cp: value };
        break;
      }
      case 'lowerbound': case 'upperbound': out.bound = true; break;
      case 'pv': out.pv = t.slice(i + 1); i = t.length; break;
    }
  }
  return out.score ? out : null;
}

/** Convert a side-to-move score to White's point of view. */
export function toWhitePov(score, sideToMove) {
  if (score.mate === 0) return { cp: sideToMove === 'w' ? -10000 : 10000 }; // side to move is mated
  const sign = sideToMove === 'w' ? 1 : -1;
  return score.mate != null ? { mate: sign * score.mate } : { cp: sign * score.cp };
}

export class Engine {
  constructor(flavor = 'single') {
    this.proc = spawn(process.execPath, [findEngine(flavor)], { stdio: ['pipe', 'pipe', 'ignore'] });
    this.waiters = [];
    this.listener = null;
    createInterface({ input: this.proc.stdout }).on('line', (line) => this.#onLine(line));
    this.queue = Promise.resolve();
  }

  #onLine(line) {
    this.listener?.(line);
    const i = this.waiters.findIndex((w) => line.startsWith(w.prefix));
    if (i >= 0) this.waiters.splice(i, 1)[0].resolve(line);
  }

  #send(cmd) { this.proc.stdin.write(cmd + '\n'); }

  #waitFor(prefix) {
    return new Promise((resolve) => this.waiters.push({ prefix, resolve }));
  }

  async init({ hashMb = 32 } = {}) {
    const ok = this.#waitFor('uciok');
    this.#send('uci');
    await ok;
    this.#send(`setoption name Hash value ${hashMb}`);
    await this.ready();
    return this;
  }

  async ready() {
    const ok = this.#waitFor('readyok');
    this.#send('isready');
    await ok;
  }

  /** Analyse a FEN. Resolves to { bestmove, lines: [{ score (White POV), pv, depth }] } best-first. */
  analyse(fen, { nodes = 150000, multipv = 1 } = {}) {
    const run = async () => {
      const sideToMove = fen.split(' ')[1];
      const lines = new Map();
      this.listener = (line) => {
        const info = parseInfo(line);
        if (!info) return;
        const prev = lines.get(info.multipv);
        if (info.bound && prev) return; // keep the last exact score
        lines.set(info.multipv, info);
      };
      this.#send(`setoption name MultiPV value ${multipv}`);
      this.#send(`position fen ${fen}`);
      const done = this.#waitFor('bestmove');
      this.#send(`go nodes ${nodes}`);
      const best = (await done).split(' ')[1];
      this.listener = null;
      return {
        bestmove: best === '(none)' ? null : best,
        // when the node limit stops a search mid-depth, a lower line can still hold an older copy of a move
        // that has since moved up: keep each first move once, at its best rank
        lines: [...lines.values()]
          .sort((a, b) => a.multipv - b.multipv)
          .filter((l, i, all) => !l.pv[0] || all.findIndex((x) => x.pv[0] === l.pv[0]) === i)
          .map((l) => ({ score: toWhitePov(l.score, sideToMove), pv: l.pv, depth: l.depth })),
      };
    };
    const result = this.queue.then(run);
    this.queue = result.catch(() => {});
    return result;
  }

  newGame() { this.#send('ucinewgame'); }

  quit() {
    try { this.#send('quit'); } catch {}
    this.proc.kill();
  }
}

/** A fixed set of engines handed out one job at a time. */
export class EnginePool {
  constructor(size, flavor = 'single') {
    this.size = size;
    this.flavor = flavor;
    this.idle = [];
    this.all = [];
    this.waiting = [];
    this.started = null;
  }

  async #start() {
    this.started ??= Promise.all(
      Array.from({ length: this.size }, () => new Engine(this.flavor).init()),
    ).then((engines) => { this.all = engines; this.idle.push(...engines); });
    return this.started;
  }

  async withEngine(fn) {
    await this.#start();
    const engine = this.idle.pop() ?? (await new Promise((r) => this.waiting.push(r)));
    try {
      return await fn(engine);
    } finally {
      const next = this.waiting.shift();
      if (next) next(engine);
      else this.idle.push(engine);
    }
  }

  close() {
    for (const e of this.all) e.quit();
    this.all = [];
    this.idle = [];
    this.started = null;
  }
}
