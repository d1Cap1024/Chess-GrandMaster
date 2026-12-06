// Stockfish in a Web Worker (the small single-threaded build), with a promise-based search.
import { whiteCp } from './eval.js';

const ENGINE_URL = '/vendor/stockfish/stockfish-19-lite-single.js';

export class BrowserEngine {
  constructor() {
    this.worker = new Worker(ENGINE_URL);
    this.waiters = [];
    this.listener = null;
    this.queue = Promise.resolve();
    this.worker.onmessage = (e) => {
      const line = String(e.data);
      this.listener?.(line);
      const i = this.waiters.findIndex((w) => line.startsWith(w.prefix));
      if (i >= 0) this.waiters.splice(i, 1)[0].resolve(line);
    };
  }
  send(cmd) { this.worker.postMessage(cmd); }
  wait(prefix) { return new Promise((resolve) => this.waiters.push({ prefix, resolve })); }
  async init(options = {}) {
    const ok = this.wait('uciok'); this.send('uci'); await ok;
    for (const [k, v] of Object.entries(options)) this.send(`setoption name ${k} value ${v}`);
    const ready = this.wait('readyok'); this.send('isready'); await ready;
    return this;
  }
  /** Search a FEN. Resolves { bestmove, cp } with cp from White's point of view. */
  search(fen, go) {
    const run = async () => {
      const stm = fen.split(' ')[1];
      let score = { cp: 0 };
      this.listener = (line) => {
        if (!line.startsWith('info ') || /bound/.test(line) || / multipv (?!1 )/.test(line)) return;
        const m = line.match(/ score (cp|mate) (-?\d+)/);
        if (m) score = m[1] === 'mate' ? { mate: Number(m[2]) } : { cp: Number(m[2]) };
      };
      this.send(`position fen ${fen}`);
      const done = this.wait('bestmove');
      this.send(`go ${go}`);
      const best = (await done).split(' ')[1];
      this.listener = null;
      return { bestmove: best === '(none)' ? null : best, cp: whiteCp(score, stm) };
    };
    const p = this.queue.then(run);
    this.queue = p.catch(() => {});
    return p;
  }
  /**
   * The top `k` moves with scores for the side to move (centipawns; mates as ±(10000 − n)).
   * Resolves [{ uci, cp }] best first.
   */
  searchMulti(fen, go, k = 6) {
    const run = async () => {
      const lines = new Map();
      this.listener = (line) => {
        if (!line.startsWith('info ') || /bound/.test(line)) return;
        const pv = line.match(/ pv (\S+)/);
        const s = line.match(/ score (cp|mate) (-?\d+)/);
        if (!pv || !s) return;
        const idx = Number(line.match(/ multipv (\d+)/)?.[1] ?? 1);
        const v = Number(s[2]);
        lines.set(idx, { uci: pv[1], cp: s[1] === 'mate' ? Math.sign(v || 1) * (10000 - Math.abs(v)) : v });
      };
      this.send(`setoption name MultiPV value ${k}`);
      this.send(`position fen ${fen}`);
      const done = this.wait('bestmove');
      this.send(`go ${go}`);
      await done;
      this.listener = null;
      this.send('setoption name MultiPV value 1');
      // a lower line can still hold an older copy of a move that has since moved up: keep each move once
      return [...lines.entries()].sort((a, b) => a[0] - b[0]).map(([, l]) => l)
        .filter((l, i, all) => all.findIndex((x) => x.uci === l.uci) === i);
    };
    const p = this.queue.then(run);
    this.queue = p.catch(() => {});
    return p;
  }
  quit() { this.worker.terminate(); }
}
