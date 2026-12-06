// Opening prep from what you actually face: follow the moves you usually play, and at each of your opponent's
// turns list what players at your level really play there (Lichess open database) and what your own opponents
// played, with the engine's answer, the replies that are mistakes to punish, and the traps: places where the
// answer most players at your level choose is a mistake.
import { Chess } from 'chess.js';
import { loadRatingOpenings } from './baselines.js';
import { moverWin } from './evaluate.js';

const fen4 = (fen) => fen.split(' ').slice(0, 4).join(' ');
const winFor = (cp, color) => moverWin(cp, color);
const sanOf = (fen, uci) => { try { return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; } catch { return null; } };

/** Your games as `color`: fen4 -> Map(san -> { n, points }) for both sides' moves in the first plies. */
function ownTree(store, username, color, plies = 16) {
  const tree = new Map();
  for (const g of store.all('SELECT pgn, result FROM games WHERE username = ? AND user_color = ?', username, color)) {
    const chess = new Chess();
    try { chess.loadPgn(g.pgn); } catch { continue; }
    const points = g.result === 'win' ? 1 : g.result === 'draw' ? 0.5 : 0;
    for (const m of chess.history({ verbose: true }).slice(0, plies)) {
      const at = tree.get(fen4(m.before)) ?? new Map();
      const e = at.get(m.san) ?? { n: 0, points: 0 };
      e.n++; e.points += points;
      at.set(m.san, e);
      tree.set(fen4(m.before), at);
    }
  }
  return tree;
}

const top = (map) => [...(map ?? new Map())].sort((a, b) => b[1].n - a[1].n)[0]?.[0] ?? null;

/**
 * The prep for one colour. `analyse(fen)` resolves { cp (White's view), best (uci) }.
 * Returns { color, band, nodes: [{ line: [san], fen, replies: [...] }] }.
 */
export async function prepReport(store, username, { color = 'w', band = 0, analyse, maxNodes = 5, maxReplies = 4 } = {}) {
  const book = loadRatingOpenings()?.positions ?? {};
  const own = ownTree(store, username, color);
  const bandAt = (fen) => {
    const moves = book[fen4(fen)]?.[band] ?? {};
    const total = Object.values(moves).reduce((a, s) => a + s[0], 0);
    return Object.entries(moves).map(([san, s]) => ({ san, n: s[0], share: s[0] / total }));
  };
  const chess = new Chess();
  const line = [];
  const nodes = [];
  for (let ply = 0; ply < 12 && nodes.length < maxNodes; ply++) {
    const fen = chess.fen();
    if (chess.turn() === color) {
      // your move: what you usually play here, else what most players at your level play
      const san = top(own.get(fen4(fen))) ?? bandAt(fen).sort((a, b) => b.n - a.n)[0]?.san;
      if (!san) break;
      chess.move(san);
      line.push(san);
      continue;
    }
    const faced = own.get(fen4(fen)) ?? new Map();
    const common = bandAt(fen).filter((m) => m.share >= 0.07).sort((a, b) => b.n - a.n).slice(0, maxReplies);
    const sans = [...new Set([...common.map((m) => m.san), ...[...faced].sort((a, b) => b[1].n - a[1].n).slice(0, 2).map(([s]) => s)])];
    if (!sans.length) break;
    const replies = [];
    for (const san of sans) {
      const after = new Chess(fen);
      try { after.move(san); } catch { continue; }
      const ev = await analyse(after.fen());
      const you = winFor(ev.cp, color);
      const answers = bandAt(after.fen()).sort((a, b) => b.n - a.n);
      const usual = answers[0];
      const best = ev.best ? sanOf(after.fen(), ev.best) : null;
      let trap = null;
      if (usual && best && usual.san !== best) {
        const next = new Chess(after.fen());
        next.move(usual.san);
        const ev2 = await analyse(next.fen());
        const drop = you - winFor(ev2.cp, color);
        if (drop >= 15) trap = { san: usual.san, share: usual.share, refute: ev2.best ? sanOf(next.fen(), ev2.best) : null, drop: Math.round(drop) };
      }
      const f = faced.get(san);
      const yours = top(own.get(fen4(after.fen())));
      replies.push({
        san,
        share: common.find((m) => m.san === san)?.share ?? null,
        faced: f?.n ?? 0,
        yourScore: f ? f.points / f.n : null,
        win: Math.round(you),
        best,
        punish: you >= 65, // their move is a mistake: you should be clearly better
        trap,
        yourAnswer: yours,
        fen: after.fen(),
      });
    }
    nodes.push({ line: [...line], fen, replies });
    // carry on down the most common reply
    const main = common[0]?.san ?? sans[0];
    chess.move(main);
    line.push(main);
  }
  return { color, band, nodes };
}
