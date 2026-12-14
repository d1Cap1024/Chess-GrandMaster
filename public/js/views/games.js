// Your imported games, newest first, by day. Filters (result, time control) are remembered on this device.
import { api } from '../api.js';
import { h, mount, pct } from '../dom.js';
import { getPref, setPref } from '../prefs.js';
import { groupByDay, filterGames, timeClasses, RESULTS } from '../gamelist.js';

const RESULT_PILL = { win: 'Won', loss: 'Lost', draw: 'Draw' };

function row(g) {
  const opp = g.user_color === 'w' ? g.black : g.white;
  const oppElo = g.user_color === 'w' ? g.black_elo : g.white_elo;
  return h('a.game-row', { href: `#/game/${encodeURIComponent(g.id)}` },
    h(`span.badge.${g.result}`, RESULT_PILL[g.result] ?? g.result),
    h('div.game-main',
      h('div.game-opp', h('span.opp-side', { 'aria-label': g.user_color === 'w' ? 'you had white' : 'you had black' }, g.user_color === 'w' ? '⚪' : '⚫'), ' ', opp,
        oppElo ? h('span.small.muted', ` ${oppElo}`) : null),
      h('div.small.muted.game-sub', [g.opening && g.opening !== 'Unknown' ? g.opening : null, g.time_class].filter(Boolean).join(' · '))),
    h('div.game-acc',
      g.analyzed_at ? h('strong', pct(g.user_accuracy, 0)) : h('span.muted', '—'),
      g.analyzed_at && (g.blunders || g.mistakes) ? h('div.tiny', [g.blunders ? `${g.blunders}??` : null, g.mistakes ? `${g.mistakes}?` : null].filter(Boolean).join(' ')) : null));
}

export async function render(main) {
  const games = await api('/games');
  if (!games.length) {
    mount(main, h('div.stack', h('h1', 'Games'),
      h('div.card.empty.stack', h('p.muted', 'No games imported yet.'), h('a.btn.primary', { href: '#/setup', style: 'align-self:flex-start' }, 'Import games'))));
    return;
  }
  const tcs = timeClasses(games);
  const saved = getPref('games') ?? {};
  const f = { result: RESULTS[saved.result] ? saved.result : 'all', tc: tcs.includes(saved.tc) ? saved.tc : 'all' };
  const chips = h('div.chips.scroll');
  const list = h('div.stack');
  const draw = () => {
    const set = (k, v) => () => { f[k] = v; setPref('games', { ...f }); draw(); };
    mount(chips,
      Object.entries(RESULTS).map(([k, label]) => h(`button.chip${f.result === k ? '.on' : ''}`, { type: 'button', 'aria-pressed': String(f.result === k), onclick: set('result', k) }, label)),
      tcs.length > 1 ? [h('span.chips-label', '·'), ...['all', ...tcs].map((k) => h(`button.chip${f.tc === k ? '.on' : ''}`, { type: 'button', 'aria-pressed': String(f.tc === k), onclick: set('tc', k) }, k === 'all' ? 'Any speed' : k[0].toUpperCase() + k.slice(1)))] : null);
    const shown = filterGames(games, f);
    mount(list, shown.length
      ? groupByDay(shown).map((d) => h('section.card.game-day', h('h2.day-head', d.label, h('span.small.muted', ` · ${d.games.length}`)), d.games.map(row)))
      : h('div.card.empty.stack', h('p.muted', 'No games match these filters.'),
          h('button.btn', { type: 'button', style: 'align-self:flex-start', onclick: () => { f.result = 'all'; f.tc = 'all'; setPref('games', { ...f }); draw(); } }, 'Show all games')));
  };
  draw();
  mount(main, h('div.stack',
    h('div.row', { style: 'justify-content:space-between;align-items:baseline' }, h('h1', { style: 'margin:0' }, 'Games'), h('span.small.muted', `${games.length} imported`)),
    chips, list));
}
