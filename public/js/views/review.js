// Step through one game with the engine's verdict on every move.
import { api } from '../api.js';
import { h, mount, pct, fmtDate, moveNumber, SYMBOL, CLOCK_LABEL } from '../dom.js';
import { createBoard, arrow, Chess } from '../board.js';
import { evalGraph } from '../charts.js';
import { winPercent } from '../eval.js';

export async function render(main, { rest, params }) {
  const id = decodeURIComponent(rest[0] ?? '');
  const { game, moves: rows } = await api(`/games/${encodeURIComponent(id)}`);

  const chess = new Chess();
  chess.loadPgn(game.pgn);
  const history = chess.history({ verbose: true });
  const fens = [history[0]?.before ?? chess.fen(), ...history.map((m) => m.after)];
  const byPly = new Map(rows.map((r) => [r.ply, r]));
  const analysed = rows.length > 0;
  const n = history.length;

  let idx = Math.min(n, Math.max(0, Number(params.get('ply') ?? -1) + 1));
  const board = createBoard({ orientation: game.user_color });
  const info = h('div.card.stack');
  const buttons = [];
  const list = h('div.moves');
  for (let ply = 0; ply < n; ply++) {
    if (ply % 2 === 0) list.append(h('span.num', `${ply / 2 + 1}.`));
    const r = byPly.get(ply);
    const sym = r && SYMBOL[r.classification];
    const btn = h('button', { onclick: () => go(ply + 1) }, history[ply].san,
      sym ? h(`span.sym.cls.${r.classification}`, sym) : null);
    if (r?.is_user && sym && r.classification !== 'inaccuracy') btn.style.fontWeight = '600';
    buttons.push(btn);
    list.append(btn);
  }

  const win = analysed
    ? fens.map((_, i) => winPercent(i < n ? byPly.get(i)?.eval_before : byPly.get(n - 1)?.eval_after) ?? 50)
    : null;
  const graph = win ? evalGraph(win, { onClick: (i) => go(i), current: idx }) : null;

  const opp = game.user_color === 'w' ? game.black : game.white;
  const header = h('div.stack',
    h('h1', `vs ${opp}`),
    h('div.row.small.muted',
      h(`span.badge.${game.result}`, `${game.result} · ${game.result_detail}`),
      h('span', `${fmtDate(game.end_time)} · ${game.time_class} ${game.time_control} · ${game.opening}`),
      game.url ? h('a', { href: game.url, target: '_blank', rel: 'noopener' }, game.url.includes('lichess') ? 'Lichess ↗' : 'Chess.com ↗') : null),
    analysed ? h('div.row.small',
      h('span', `Your accuracy ${pct(game.user_accuracy, 1)}`), h('span.muted', `· opponent ${pct(game.opp_accuracy, 1)}`)) : null);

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
          h('span.small.muted.hide-sm', '← → keys'))),
      h('div.side', analyseBtn, info, h('div.card', list)))));

  function go(i) {
    idx = Math.max(0, Math.min(n, i));
    const last = idx > 0 ? history[idx - 1] : null;
    const here = byPly.get(idx); // engine view of the position on the board
    const shapes = here?.best_uci ? [arrow(here.best_uci, 'blue')] : [];
    board.show(fens[idx], { lastMove: last ? last.from + last.to : undefined, shapes });
    buttons.forEach((b, j) => b.classList.toggle('current', j === idx - 1));
    buttons[idx - 1]?.scrollIntoView({ block: 'nearest' });
    graph?.setCurrent(idx);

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
        here?.best_san ? h('p.small.muted', `Blue arrow: engine's best move now (${here.best_san}).`) : null);
    }
  }
  go(idx);

  const onKey = (e) => {
    if (e.target.closest?.('input,select,textarea')) return;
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
  return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('gm:job-done', onDone); };
}
