// chessground + chess.js glue.
import { Chessground } from 'chessground';
import { Chess } from 'chess.js';
import { h } from './dom.js';

export { Chess };

export function destsOf(chess) {
  const dests = new Map();
  for (const m of chess.moves({ verbose: true })) {
    if (!dests.has(m.from)) dests.set(m.from, []);
    dests.get(m.from).push(m.to);
  }
  return dests;
}

const side = (c) => (c === 'w' ? 'white' : 'black');

/**
 * A board element. `show(fen, { lastMove, orientation, movable, shapes })`.
 * When `movable` is true the side to move can play; `onMove(uci, san, chess)` fires after a legal move.
 */
// Boards still in use. Chessground adds listeners to the whole document; a board that's left the page is
// destroyed so they don't pile up over a long session.
const live = new Set();
export function destroyDetachedBoards() {
  for (const b of live) {
    if (b.el.isConnected) continue;
    b.destroy();
    live.delete(b);
  }
}

export function createBoard({ orientation = 'w', onMove } = {}) {
  const el = h('div.board-wrap');
  const base = {
    orientation: side(orientation),
    coordinates: true,
    animation: { enabled: true, duration: 180 },
    movable: { free: false, showDests: true },
    premovable: { enabled: false },
    drawable: { enabled: true },
    highlight: { lastMove: true, check: true },
  };
  // Chessground measures its element when created, so it is built on the first show(),
  // after the view has put the element in the document.
  let cg = null;
  let chess = new Chess();

  let destroyed = false;
  function show(fen, opts = {}) {
    if (destroyed) return; // its page is gone (a timer or a late reply can still call this)
    chess = new Chess(fen);
    const turn = side(chess.turn());
    const config = {
      fen,
      turnColor: turn,
      check: chess.inCheck() ? turn : false,
      lastMove: opts.lastMove ? [opts.lastMove.slice(0, 2), opts.lastMove.slice(2, 4)] : undefined,
      movable: opts.movable
        ? { color: turn, dests: destsOf(chess), events: { after: handleMove } }
        : { color: undefined, dests: new Map() },
    };
    if (opts.orientation) config.orientation = side(opts.orientation);
    // Interactive while chessground (re)builds itself: it only attaches its touch handlers to a board that
    // isn't view-only at that moment. A flip of orientation rebuilds the board before the rest of a set() is
    // applied, so this goes first, on its own. Look-only is applied again right after.
    if (cg) { cg.set({ viewOnly: false }); cg.set(config); }
    else cg = Chessground(el, { ...base, ...config, movable: { ...base.movable, ...config.movable } });
    lookOnly(!opts.movable);
    cg.setAutoShapes(opts.shapes ?? []);
  }

  function handleMove(orig, dest) {
    const piece = chess.get(orig);
    const promo = piece?.type === 'p' && (dest[1] === '8' || dest[1] === '1') ? 'q' : undefined;
    const move = chess.move({ from: orig, to: dest, promotion: promo });
    const uci = orig + dest + (promo ?? '');
    cg.set({ fen: chess.fen(), turnColor: side(chess.turn()), check: chess.inCheck() ? side(chess.turn()) : false, movable: { color: undefined, dests: new Map() } });
    lookOnly(true); // until the view lets you move again
    onMove?.(uci, move.san, chess);
  }

  // A board you can only look at lets a swipe scroll the page, even one starting on a piece: chessground
  // stops touches (to drag) unless it's view-only, and touch-action stays pan-y (style.css). It is built
  // interactive (so its touch handlers exist) and switched, since view-only is checked on every touch.
  function lookOnly(yes) {
    el.classList.toggle('movable', !yes);
    cg?.set({ viewOnly: yes });
  }
  const board = { el, show, destroy: () => { destroyed = true; cg?.destroy(); cg = null; }, get cg() { return cg; }, get chess() { return chess; } };
  live.add(board);
  return board;
}

export const arrow = (uci, brush = 'green') => ({ orig: uci.slice(0, 2), dest: uci.slice(2, 4), brush });

/** Replay a list of UCI moves from a FEN, returning positions [{fen, uci, san}] (index 0 = start). */
export function replay(fen, ucis) {
  const chess = new Chess(fen);
  const out = [{ fen, uci: null, san: null }];
  for (const uci of ucis) {
    try {
      const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
      out.push({ fen: chess.fen(), uci, san: m.san });
    } catch { break; }
  }
  return out;
}

/** A clickable line of moves that drives `board`. Returns { el, go(i) }. */
export function linePlayer(board, fen, ucis, { startPly = 0, label } = {}) {
  const positions = replay(fen, ucis);
  let idx = 0;
  const buttons = [];
  const el = h('div.stack',
    label ? h('div.small.muted', label) : null,
    h('div.line', positions.slice(1).map((p, i) => {
      const ply = startPly + i;
      const btn = h('button', { onclick: () => go(i + 1) }, p.san);
      buttons.push(btn);
      return [ply % 2 === 0 || i === 0 ? h('span.num', `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? '.' : '…'}`) : null, btn];
    })),
    h('div.row',
      h('button.btn', { onclick: () => go(0), title: 'Start' }, '⏮'),
      h('button.btn', { onclick: () => go(Math.max(0, idx - 1)), title: 'Back' }, '◀'),
      h('button.btn', { onclick: () => go(Math.min(positions.length - 1, idx + 1)), title: 'Forward' }, '▶'),
      h('button.btn', { onclick: () => go(positions.length - 1), title: 'End' }, '⏭'),
    ),
  );
  function go(i) {
    idx = i;
    const p = positions[i];
    board.show(p.fen, { lastMove: p.uci });
    buttons.forEach((b, j) => b.classList.toggle('current', j === i - 1));
  }
  return { el, go, length: positions.length };
}
