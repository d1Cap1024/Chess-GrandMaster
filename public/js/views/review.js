// Step through one game with the engine's verdict on every move.
import { api } from '../api.js';
import { h, mount, pct, fmtDate, moveNumber, SYMBOL, CLOCK_LABEL, plural, registerShortcuts, isTyping } from '../dom.js';
import { createBoard, arrow, Chess, onSwipe } from '../board.js';
import { evalGraph } from '../charts.js';
import { winPercent } from '../eval.js';
import { askPanel } from '../ask.js';
import { sharePuzzleButton } from '../share.js';

export async function render(main, { rest, params }) {
  const id = decodeURIComponent(rest[0] ?? '');
  const { game, moves: rows, selfReview } = await api(`/games/${encodeURIComponent(id)}`);

  const chess = new Chess();
  chess.loadPgn(game.pgn);
  const history = chess.history({ verbose: true });
  const fens = [history[0]?.before ?? chess.fen(), ...history.map((m) => m.after)];
  const byPly = new Map(rows.map((r) => [r.ply, r]));
  const analysed = rows.length > 0;
  const n = history.length;
  // "Find your mistakes first": the engine's verdict stays hidden until you've flagged the moves you suspect
  const guessing = analysed && params.get('guess') === '1';
  const flagged = new Set(); // a retry starts from scratch
  const isMine = (ply) => (ply % 2 === 0) === (game.user_color === 'w');

  let idx = Math.min(n, Math.max(0, Number(params.get('ply') ?? -1) + 1));
  const board = createBoard({ orientation: game.user_color });
  const info = h('div.card.stack.review-info'); // a steady height on phones, so the move list below doesn't jump
  let ask = null;
  const buttons = [];
  const list = h('div.moves');
  for (let ply = 0; ply < n; ply++) {
    if (ply % 2 === 0) list.append(h('span.num', `${ply / 2 + 1}.`));
    const r = guessing ? null : byPly.get(ply);
    const sym = r && SYMBOL[r.classification];
    const btn = h('button', { onclick: () => go(ply + 1) }, history[ply].san,
      sym ? h(`span.sym.cls.${r.classification}`, sym) : null, flagged.has(ply) ? ' 🚩' : null);
    if (r?.is_user && sym && r.classification !== 'inaccuracy') btn.style.fontWeight = '600';
    buttons.push(btn);
    list.append(btn);
  }

  const win = analysed && !guessing
    ? fens.map((_, i) => winPercent(i < n ? byPly.get(i)?.eval_before : byPly.get(n - 1)?.eval_after) ?? 50)
    : null;
  const graph = win ? evalGraph(win, { onClick: (i) => go(i), current: idx }) : null;

  const opp = game.user_color === 'w' ? game.black : game.white;
  // compact on phones: the title, then result and accuracy on one line, then the details in small print
  const header = h('div.review-head',
    h('h1', `vs ${opp}`),
    h('div.row.small',
      h(`span.badge.${game.result}`, `${game.result} · ${game.result_detail}`),
      analysed ? h('span', { style: 'white-space:nowrap' }, `Accuracy ${pct(game.user_accuracy, 1)} `,
        h('span.muted', `(opponent ${pct(game.opp_accuracy, 1)})`)) : null),
    h('p.small.muted',
      `${fmtDate(game.end_time)} · ${game.time_class} ${game.time_control} · ${game.opening}`,
      game.url ? [' · ', h('a', { href: game.url, target: '_blank', rel: 'noopener' }, game.url.includes('lichess') ? 'Lichess ↗' : 'Chess.com ↗')] : null));

  const analyseBtn = analysed ? null : h('div.card.stack',
    h('p.muted', 'This game has not been analysed yet.'),
    h('button.btn.primary', {
      onclick: async (e) => {
        e.target.disabled = true;
        try { await api('/analyze', { gameId: game.id }); e.target.textContent = 'Analysing… this page refreshes when done'; }
        catch (err) { e.target.textContent = err.message; }
      },
    }, 'Analyse this game'));

  mount(main, h('div.stack', header,
    h('div.board-layout',
      h('div.stack', board.el, graph?.el,
        h('div.nav-buttons',
          h('button.btn', { onclick: () => go(0), 'aria-label': 'Start' }, '⏮'),
          h('button.btn', { onclick: () => go(idx - 1), 'aria-label': 'Back' }, '◀'),
          h('button.btn', { onclick: () => go(idx + 1), 'aria-label': 'Forward' }, '▶'),
          h('button.btn', { onclick: () => go(n), 'aria-label': 'End' }, '⏭'),
          h('span.small.muted.hide-sm', h('kbd.kbd', '←'), ' ', h('kbd.kbd', '→'), ' keys · ', h('kbd.kbd', '?'), ' all shortcuts'),
          h('span.small.muted.only-sm.swipe-hint', 'Tip: swipe across the board to step through the moves.'))),
      h('div.side', analyseBtn, guessing ? null : resultCard(), info,
        ask = analysed && !guessing ? askPanel(() => {
          const next = history[idx];
          const r = next ? byPly.get(idx) : null;
          const bad = r && ['mistake', 'blunder', 'inaccuracy'].includes(r.classification);
          return {
            fen: fens[idx], played: next ? next.from + next.to + (next.promotion ?? '') : null,
            suggestions: [...(next ? [bad ? `Why is ${next.san} a ${r.classification}?` : `Was ${next.san} good?`] : []), 'What should I do here?', 'What is my opponent threatening?'],
          };
        }) : null,
        h('div.card', list)))));

  /** How your own search went, once you've done it. */
  function resultCard() {
    if (!selfReview) return null;
    const { score, found, near, missed, extra } = selfReview;
    const link = (ply, text) => h('button.btn', { type: 'button', onclick: () => go(ply + 1) }, text ?? `${moveNumber(ply)} ${history[ply]?.san ?? ''}`);
    return h('div.card.stack',
      h('h3', { style: 'margin:0' }, score.total ? `You found ${score.found} of ${plural(score.total, 'mistake')} yourself` : 'The engine found no mistakes or blunders in this game'),
      found.length || near.length ? h('div.stack', { style: 'gap:4px' },
        h('p.small.ok', { style: 'margin:0' }, '✓ Found'),
        h('div.row', found.map((p) => link(p)), near.map((p) => link(p, `${moveNumber(p)} ${history[p]?.san} (one move off)`)))) : null,
      missed.length ? h('div.stack', { style: 'gap:4px' },
        h('p.small.cls.blunder', { style: 'margin:0' }, '✗ Missed: look at these again'),
        h('div.row', missed.map((p) => link(p)))) : null,
      extra.length ? h('p.small.muted', { style: 'margin:0' }, `Also flagged: ${extra.map((x) => `${moveNumber(x.ply)} ${x.san} (${x.classification === 'inaccuracy' ? 'only an inaccuracy' : 'fine'})`).join(', ')}.`) : null,
      h('div.row', h('a.btn', { href: `#/game/${encodeURIComponent(game.id)}?guess=1` }, 'Try again')));
  }

  function guessPanel() {
    const last = idx > 0 ? idx - 1 : null;
    const mineLast = last != null && isMine(last);
    const flags = [...flagged].sort((a, b) => a - b);
    mount(info,
      h('p', { style: 'margin:0' }, h('strong', 'Find your mistakes first. '), 'Step through the game and flag the moves where you think you went wrong. The engine\'s verdict stays hidden until you check.'),
      // the same shape at the start as on every move, so the card doesn't change height on the first step
      h('div.row', last == null ? [h('strong', 'Start position'), h('span.badge', 'step with ▶')]
        : [h('strong', `${moveNumber(last)} ${history[last].san}`), h('span.badge', mineLast ? 'you' : 'opponent')]),
      // always there (greyed out on their moves) so the card keeps its height as you step through the game
      h(`button.btn${mineLast && flagged.has(last) ? '.primary' : ''}`, { type: 'button', disabled: !mineLast, style: 'align-self:flex-start', onclick: () => toggleFlag(last) },
        !mineLast ? '🚩 Only your own moves can be flagged' : flagged.has(last) ? '🚩 Flagged: tap to unflag' : '🚩 I think this was a mistake'),
      h('p.small.muted', { style: 'margin:0' }, flags.length ? `Your flags: ${flags.map((p) => `${moveNumber(p)} ${history[p].san}`).join(', ')}` : 'No flags yet.'),
      h('button.btn.primary', { type: 'button', onclick: submit, style: 'align-self:flex-start' }, flags.length ? 'Check my answers' : 'I found no mistakes: check'));
  }
  function toggleFlag(ply) {
    if (flagged.has(ply)) flagged.delete(ply); else flagged.add(ply);
    buttons[ply].textContent = `${history[ply].san}${flagged.has(ply) ? ' 🚩' : ''}`;
    guessPanel();
  }
  async function submit(e) {
    e.target.disabled = true;
    const r = await api(`/games/${encodeURIComponent(game.id)}/self-review`, { picks: [...flagged] });
    const first = [...r.missed, ...r.found, ...r.near].sort((a, b) => a - b)[0];
    location.hash = `#/game/${encodeURIComponent(game.id)}${first != null ? `?ply=${first}` : ''}`;
  }

  // Follow the current move inside the move list only. scrollIntoView would also scroll the page to the list,
  // which on a phone sits below the board: every arrow tap would move the board out of view.
  function keepInList(el) {
    const list = el?.closest('.moves');
    if (!list) return;
    const a = list.getBoundingClientRect(), r = el.getBoundingClientRect();
    if (r.top < a.top) list.scrollTop -= a.top - r.top;
    else if (r.bottom > a.bottom) list.scrollTop += r.bottom - a.bottom;
  }

  function go(i) {
    idx = Math.max(0, Math.min(n, i));
    const last = idx > 0 ? history[idx - 1] : null;
    const here = byPly.get(idx); // engine view of the position on the board
    const shapes = here?.best_uci && !guessing ? [arrow(here.best_uci, 'blue')] : [];
    board.show(fens[idx], { lastMove: last ? last.from + last.to : undefined, shapes });
    buttons.forEach((b, j) => b.classList.toggle('current', j === idx - 1));
    if (idx === 0) list.scrollTop = 0; else keepInList(buttons[idx - 1]);
    ask?.refresh(); // its suggestions are about the move on the board
    graph?.setCurrent(idx);

    if (guessing) return guessPanel();
    const prev = byPly.get(idx - 1);
    if (!last) {
      mount(info, h('p.muted', 'Start position. Step through with the arrows or click a move.'));
    } else if (!prev) {
      mount(info, h('p', h('strong', `${moveNumber(idx - 1)} ${last.san}`)));
    } else {
      const bad = prev.classification !== 'good';
      mount(info,
        h('div.row', h('strong', `${moveNumber(idx - 1)} ${last.san}`),
          bad ? h(`span.cls.${prev.classification}`, `${SYMBOL[prev.classification]} ${prev.classification}`) : h('span.cls.good', '✓ fine'),
          prev.is_user ? h('span.badge', 'you') : h('span.badge', 'opponent')),
        h('p.small.muted', `Winning chances for the mover: ${pct(prev.win_before)} → ${pct(prev.win_after)}` +
          (prev.clock != null ? ` · ${Math.round(prev.clock)}s left${prev.clock_bucket ? ` (${CLOCK_LABEL[prev.clock_bucket].toLowerCase()})` : ''}` : '')),
        bad && prev.best_san ? h('p', 'Better was ', h('strong', prev.best_san), '.') : null,
        here?.best_san ? h('p.small.muted', `Blue arrow: engine's best move now (${here.best_san}).`) : null,
        // your move with a better one available: a friend can look for it (ply = the move you played)
        prev.is_user && bad && prev.best_uci && prev.best_uci !== prev.uci && prev.fen_before
          ? sharePuzzleButton({ kind: 'game', gameId: game.id, ply: idx - 1 }) : null);
    }
  }
  go(idx);

  const onKey = (e) => {
    if (isTyping(e)) return;
    if (e.key === 'ArrowLeft') go(idx - 1);
    else if (e.key === 'ArrowRight') go(idx + 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(n);
    else return;
    e.preventDefault();
  };
  const onDone = () => { if (!analysed) window.dispatchEvent(new HashChangeEvent('hashchange')); };
  window.addEventListener('keydown', onKey);
  window.addEventListener('gm:job-done', onDone);
  const unswipe = onSwipe(board.el, (d) => go(idx + d));
  registerShortcuts('Game review', [
    { key: '←', label: 'Back one move (or swipe left on the board)' }, { key: '→', label: 'Forward one move (or swipe right)' },
    { key: 'Home', label: 'Start of the game' }, { key: 'End', label: 'End of the game' }]);
  return () => {
    unswipe(); window.removeEventListener('keydown', onKey); window.removeEventListener('gm:job-done', onDone); };
}
