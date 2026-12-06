import { api } from '../api.js';
import { h, mount, pct, fmtDate } from '../dom.js';

export async function render(main) {
  const games = await api('/games');
  mount(main, h('div.stack',
    h('h1', 'Games'),
    games.length ? h('div.card.table-scroll', h('table',
      h('thead', h('tr', h('th', 'Date'), h('th', 'Opponent'), h('th', 'Result'), h('th.hide-sm', 'Type'), h('th.hide-sm', 'Opening'),
        h('th', 'Acc.'), h('th.hide-sm', 'Mistakes'), h('th.hide-sm', 'Blunders'))),
      h('tbody', games.map((g) => {
        const opp = g.user_color === 'w' ? `${g.black} (${g.black_elo})` : `${g.white} (${g.white_elo})`;
        return h('tr.link', { onclick: () => { location.hash = `#/game/${encodeURIComponent(g.id)}`; } },
          h('td.small', fmtDate(g.end_time)),
          h('td', `${g.user_color === 'w' ? '⚪' : '⚫'} ${opp}`),
          h('td', h(`span.badge.${g.result}`, g.result), h('span.small.muted.hide-sm', ` ${g.result_detail}`)),
          h('td.hide-sm', `${g.time_class} ${g.time_control}`),
          h('td.small.hide-sm', g.opening),
          h('td', g.analyzed_at ? pct(g.user_accuracy, 1) : h('span.muted', '—')),
          h('td.hide-sm', g.analyzed_at ? g.mistakes : ''),
          h('td.hide-sm', g.analyzed_at ? g.blunders : ''));
      })))) : h('div.card.empty.stack', h('p.muted', 'No games imported yet.'), h('a.btn.primary', { href: '#/setup' }, 'Import games')),
  ));
}
