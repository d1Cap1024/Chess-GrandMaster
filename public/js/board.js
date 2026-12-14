// chessground + chess.js glue.
import { Chessground } from 'chessground';
import { Chess } from 'chess.js';
import { h, swipeStep, isTyping, registerShortcuts } from './dom.js';
import { cue, cueForSan } from './feedback.js';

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
 * A pawn reaching the last rank becomes a queen, unless `askPromotion` is set: then four buttons over the
 * board let you pick queen, rook, bishop or knight (tap outside them to take the move back).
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

export function createBoard({ orientation = 'w', onMove, askPromotion = false } = {}) {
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
  let shown = null; // the last show(), to put the position back when a promotion is cancelled
  let picker = null;
  let heard = null; // the position whose move last made a sound, so a view re-showing it stays quiet
  function show(fen, opts = {}) {
    if (destroyed) return; // its page is gone (a timer or a late reply can still call this)
    picker?.remove();
    picker = null;
    const before = shown?.[0];
    shown = [fen, opts];
    chess = new Chess(fen);
    // A new position with a move on it makes the move's sound (not the first position a board shows: that's
    // a page opening, not a move being played)
    if (before && fen !== before && opts.lastMove && fen !== heard) moveSound(before, opts.lastMove);
    heard = fen;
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
    // applied, so this goes first, straight into its state: a set() here would queue a redraw of the old board
    // that marks the new arrows as drawn, and the rebuilt board would keep the old ones. Look-only is applied
    // again right after.
    if (cg) { cg.state.viewOnly = false; cg.set(config); }
    else cg = Chessground(el, { ...base, ...config, movable: { ...base.movable, ...config.movable } });
    lookOnly(!opts.movable);
    cg.setAutoShapes(opts.shapes ?? []);
  }

  function handleMove(orig, dest) {
    const piece = chess.get(orig);
    const promoting = piece?.type === 'p' && (dest[1] === '8' || dest[1] === '1');
    if (promoting && askPromotion) {
      lookOnly(true);
      pickPromotion(piece.color, (promo) => (promo ? finish(orig, dest, promo) : show(...shown)));
      return;
    }
    finish(orig, dest, promoting ? 'q' : undefined);
  }

  const GLYPH = { w: { q: '♕', r: '♖', b: '♗', n: '♘' }, b: { q: '♛', r: '♜', b: '♝', n: '♞' } };
  const NAME = { q: 'Queen', r: 'Rook', b: 'Bishop', n: 'Knight' };
  function pickPromotion(color, done) {
    picker?.remove();
    const close = (promo) => { picker?.remove(); picker = null; done(promo); };
    const opened = performance.now(); // the tap that dropped the pawn mustn't count as a tap outside
    picker = h('div', {
      role: 'dialog', 'aria-label': 'Promote to',
      style: 'position:absolute;inset:0;z-index:20;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;background:rgba(0,0,0,.5)',
      onclick: (e) => { if (e.target === picker && performance.now() - opened > 400) close(null); }, // tap outside the buttons: take the move back
    },
    h('div', { style: 'color:#fff;font-weight:600' }, 'Promote to'),
    h('div', { style: 'display:flex;gap:8px' }, ['q', 'r', 'b', 'n'].map((t) => h('button.btn', {
      type: 'button', title: NAME[t], 'aria-label': NAME[t],
      style: 'min-width:56px;min-height:56px;font-size:2rem;line-height:1;display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px',
      onclick: (e) => { e.stopPropagation(); close(t); },
    }, GLYPH[color][t], h('span', { style: 'font-size:.7rem' }, NAME[t])))));
    el.append(picker);
  }

  function finish(orig, dest, promo) {
    const move = chess.move({ from: orig, to: dest, promotion: promo });
    const uci = orig + dest + (promo ?? '');
    heard = chess.fen();
    cue(cueForSan(move.san));
    cg.set({ fen: chess.fen(), turnColor: side(chess.turn()), check: chess.inCheck() ? side(chess.turn()) : false, movable: { color: undefined, dests: new Map() } });
    lookOnly(true); // until the view lets you move again
    onMove?.(uci, move.san, chess);
  }

  // A board you can only look at lets a swipe scroll the page, even one starting on a piece: chessground
  // stops touches (to drag) unless it's view-only, and touch-action stays pan-y (style.css). It is built
  // interactive (so its touch handlers exist) and switched, since view-only is checked on every touch.
  // Sound for a move shown by show(): a check, a capture (the target square was taken, or a pawn moved
  // sideways: en passant) or a plain move. `before` may not be the position just before the move (jumping
  // through a game), so this looks only at what it can see.
  function moveSound(before, uci) {
    let kind = 'move';
    try {
      const from = uci.slice(0, 2), to = uci.slice(2, 4);
      const moved = chess.get(to);
      const taken = new Chess(before).get(to);
      if (chess.inCheck()) kind = 'check';
      else if ((taken && taken.color !== moved?.color) || (moved?.type === 'p' && from[0] !== to[0])) kind = 'capture';
    } catch { /* a board set up by hand: a plain move sound */ }
    cue(kind);
  }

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

/**
 * Step through moves with a swipe across `el`: fn(-1) for a swipe to the left (back, like ←), fn(+1) to the
 * right. Only on a board you can't move pieces on (a drag there is a move). Returns a function that stops it.
 */
export function onSwipe(el, fn) {
  let start = null;
  const down = (e) => {
    const t = e.touches?.[0];
    start = t && e.touches.length === 1 && !el.classList.contains('movable') ? { x: t.clientX, y: t.clientY, at: performance.now() } : null;
  };
  const up = (e) => {
    const t = e.changedTouches?.[0];
    if (!start || !t) return;
    const step = swipeStep(t.clientX - start.x, t.clientY - start.y, performance.now() - start.at);
    start = null;
    if (step) fn(step);
  };
  el.addEventListener('touchstart', down, { passive: true });
  el.addEventListener('touchend', up, { passive: true });
  return () => { el.removeEventListener('touchstart', down); el.removeEventListener('touchend', up); };
}

// Line players on the page, the one used most recently last. ← and → (and a swipe on the board) drive the
// last one that is still on the page and in view, so two lines under one board don't both move.
const players = [];
const onScreen = (el) => {
  if (!el.isConnected) return false;
  const r = el.getBoundingClientRect();
  return r.bottom > 0 && r.top < innerHeight && r.width > 0;
};
function activePlayer(board) {
  for (let i = players.length - 1; i >= 0; i--) {
    const p = players[i];
    if (!p.el.isConnected) { players.splice(i, 1); continue; }
    if (board ? p.board === board : onScreen(p.el) || onScreen(p.board.el)) return p;
  }
  return null;
}
const touch = (p) => { players.splice(players.indexOf(p), 1); players.push(p); };
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => {
    if (isTyping(e) || e.defaultPrevented || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    const p = activePlayer();
    if (!p) return;
    e.preventDefault();
    p.step(e.key === 'ArrowLeft' ? -1 : 1);
  });
}
const swiping = new WeakSet(); // one swipe listener per board, whatever number of lines it plays

/** A clickable line of moves that drives `board`. Returns { el, go(i), length }. ← → keys and a swipe on the board step through it. */
export function linePlayer(board, fen, ucis, { startPly = 0, label } = {}) {
  const positions = replay(fen, ucis);
  let idx = 0;
  const buttons = [];
  const last = positions.length - 1;
  const el = h('div.stack',
    label ? h('div.small.muted', label) : null,
    h('div.line', positions.slice(1).map((p, i) => {
      const ply = startPly + i;
      const btn = h('button', { onclick: () => go(i + 1) }, p.san);
      buttons.push(btn);
      return [ply % 2 === 0 || i === 0 ? h('span.num', `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? '.' : '…'}`) : null, btn];
    })),
    h('div.row.line-nav',
      h('button.btn', { onclick: () => go(0), title: 'Start', 'aria-label': 'Start' }, '⏮'),
      h('button.btn', { onclick: () => go(Math.max(0, idx - 1)), title: 'Back (←)', 'aria-label': 'Back' }, '◀'),
      h('button.btn', { onclick: () => go(Math.min(last, idx + 1)), title: 'Forward (→)', 'aria-label': 'Forward' }, '▶'),
      h('button.btn', { onclick: () => go(last), title: 'End', 'aria-label': 'End' }, '⏭'),
    ),
  );
  function go(i) {
    idx = i;
    const p = positions[i];
    board.show(p.fen, { lastMove: p.uci });
    buttons.forEach((b, j) => b.classList.toggle('current', j === i - 1));
    touch(player);
  }
  const player = { el, board, step: (d) => go(Math.max(0, Math.min(last, idx + d))) };
  players.push(player);
  if (!swiping.has(board.el)) {
    swiping.add(board.el);
    onSwipe(board.el, (d) => activePlayer(board)?.step(d));
  }
  registerShortcuts('Move lines', [{ key: '← →', label: 'Step back and forward through the line' }]);
  return { el, go, length: positions.length };
}
