// Engine review of one game: per-move evals, classifications, accuracy and puzzle candidates.
import { Chess } from 'chess.js';
import { parseMoves, uciLineToSan } from './games.js';
import {
  scoreToCp, moverWin, moveAccuracy, gameAccuracy, classify, phaseOf, clockBucket,
} from './evaluate.js';
import { isRepeat } from './puzzles.js';

export const DEFAULTS = {
  nodes: 150000, // per position on the first pass
  puzzleNodes: 600000, // deeper multi-PV check of the user's mistakes
  solutionTolerance: 3, // win% within best that still counts as a solution
  minImprovement: 10, // best move must beat the played move by this many win% points
};

const DRAWN_ENDINGS = new Set(['stalemate', 'repetition', 'insufficient', '50move', 'timevsinsufficient']);

function terminalScore(fen, resultDetail) {
  const chess = new Chess(fen);
  if (chess.isCheckmate()) return { cp: chess.turn() === 'w' ? -10000 : 10000 };
  if (chess.isStalemate() || chess.isInsufficientMaterial()) return { cp: 0 };
  if (DRAWN_ENDINGS.has(resultDetail)) return { cp: 0 };
  return null;
}

/** Tags describing what kind of mistake a puzzle captures. */
export function tagMistake({ color, played, bestLine, bestScore, afterScore, refutationUci, fenAfter, winBefore, winAfter }) {
  const tags = [];
  const mine = (s) => s?.mate != null && (color === 'w' ? s.mate > 0 : s.mate < 0);
  const theirs = (s) => s?.mate != null && (color === 'w' ? s.mate < 0 : s.mate > 0);
  if (mine(bestScore)) tags.push('missed-mate');
  if (theirs(afterScore)) tags.push('allowed-mate');
  if (bestLine.san[0]?.includes('x')) tags.push('missed-capture');
  if (/[+#]/.test(bestLine.san[0] ?? '')) tags.push('missed-check');
  if (refutationUci) {
    const reply = uciLineToSan(fenAfter, [refutationUci])[0] ?? '';
    if (reply.includes('x')) tags.push('allowed-capture');
  }
  if (winBefore >= 70 && winAfter < 60) tags.push('threw-away-win');
  if (winBefore >= 40 && winBefore < 70 && winAfter < 30) tags.push('collapsed');
  if (played.capture) tags.push('bad-capture');
  return tags;
}

/**
 * Analyse a normalized game with an Engine. Returns { moves, userAccuracy, oppAccuracy, puzzles }.
 * `onProgress(done, total)` is called after each position.
 */
export async function analyseGame(game, engine, opts = {}, onProgress = () => {}) {
  const o = { ...DEFAULTS, ...opts };
  const plies = parseMoves(game.pgn);
  const fens = plies.map((p) => p.fenBefore);
  fens.push(plies.length ? plies.at(-1).fenAfter : new Chess().fen());

  engine.newGame();
  const evals = [];
  for (let i = 0; i < fens.length; i++) {
    const terminal = i === fens.length - 1 ? terminalScore(fens[i], game.resultDetail) : null;
    if (terminal) {
      evals.push({ score: terminal, best: null, pv: [] });
    } else {
      const r = await engine.analyse(fens[i], { nodes: o.nodes });
      const line = r.lines[0] ?? { score: { cp: 0 }, pv: [] };
      evals.push({ score: line.score, best: r.bestmove, pv: line.pv });
    }
    onProgress(i + 1, fens.length);
  }

  const moves = [];
  const accuracy = { w: [], b: [] };
  for (const p of plies) {
    const before = evals[p.ply];
    const after = evals[p.ply + 1];
    const cpBefore = scoreToCp(before.score);
    const cpAfter = scoreToCp(after.score);
    const winBefore = moverWin(cpBefore, p.color);
    let winAfter = moverWin(cpAfter, p.color);
    if (p.uci === before.best) winAfter = Math.max(winAfter, winBefore); // engine noise between depths
    const drop = Math.max(0, winBefore - winAfter);
    const acc = moveAccuracy(winBefore, winAfter);
    accuracy[p.color].push(acc);
    moves.push({
      ...p,
      isUser: p.color === game.userColor,
      evalBefore: cpBefore,
      evalAfter: cpAfter,
      bestUci: before.best,
      bestSan: before.best ? uciLineToSan(p.fenBefore, [before.best])[0] ?? null : null,
      pv: before.pv.slice(0, 10),
      winBefore,
      winAfter,
      winDrop: drop,
      accuracy: acc,
      classification: classify(drop),
      phase: phaseOf(p.fenBefore, p.ply),
      clockBucket: clockBucket(p.clock, game.baseSeconds),
    });
  }

  const puzzles = [];
  const kept = [];
  for (const m of o.puzzles === false ? [] : moves) { // puzzles: false skips the deep pass (rating baselines)
    if (!m.isUser || (m.classification !== 'mistake' && m.classification !== 'blunder')) continue;
    const deep = await engine.analyse(m.fenBefore, { nodes: o.puzzleNodes, multipv: 3 });
    if (!deep.lines.length) continue;
    const best = deep.lines[0];
    const bestWin = moverWin(scoreToCp(best.score), m.color);
    if (bestWin - m.winAfter < o.minImprovement) continue; // deeper look says it wasn't that bad
    const solutions = deep.lines
      .filter((l) => l.pv[0] && l.pv[0] !== m.uci)
      .filter((l) => moverWin(scoreToCp(l.score), m.color) >= bestWin - o.solutionTolerance)
      .map((l) => l.pv[0]);
    if (!solutions.length) continue;
    if (isRepeat(kept, { ply: m.ply, best: best.pv[0] })) continue;
    kept.push({ ply: m.ply, best: best.pv[0] });
    const bestLine = { uci: best.pv.slice(0, 8), san: uciLineToSan(m.fenBefore, best.pv.slice(0, 8)) };
    const next = evals[m.ply + 1];
    const refutation = { uci: next.pv.slice(0, 6), san: uciLineToSan(m.fenAfter, next.pv.slice(0, 6)) };
    puzzles.push({
      gameId: game.id,
      ply: m.ply,
      fen: m.fenBefore,
      color: m.color,
      playedSan: m.san,
      playedUci: m.uci,
      solutions,
      bestLine,
      refutation,
      winBefore: m.winBefore,
      winAfterPlayed: m.winAfter,
      winAfterBest: bestWin,
      classification: m.classification,
      phase: m.phase,
      clockBucket: m.clockBucket,
      tags: tagMistake({
        color: m.color, played: m, bestLine, bestScore: best.score, afterScore: next.score,
        refutationUci: next.pv[0], fenAfter: m.fenAfter, winBefore: m.winBefore, winAfter: m.winAfter,
      }),
    });
  }

  return {
    moves,
    userAccuracy: gameAccuracy(accuracy[game.userColor]),
    oppAccuracy: gameAccuracy(accuracy[game.userColor === 'w' ? 'b' : 'w']),
    puzzles,
  };
}
