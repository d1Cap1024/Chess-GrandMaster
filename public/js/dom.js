// Tiny DOM helpers: h('div.card', {onclick}, children...)
export function h(tag, attrs = {}, ...children) {
  if (attrs === null || typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs)) {
    children.unshift(attrs);
    attrs = {};
  }
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += ' ' + v;
    else if (k === 'html') el.innerHTML = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
}

export function mount(el, ...children) {
  el.replaceChildren();
  append(el, children);
}

export const pct = (x, d = 0) => (x == null ? '—' : `${Number(x).toFixed(d)}%`);
export const fmtDate = (unix) => new Date(unix * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
export const moveNumber = (ply) => `${Math.floor(ply / 2) + 1}${ply % 2 === 0 ? '.' : '…'}`;
export const colorName = (c) => (c === 'w' ? 'White' : 'Black');
export const SYMBOL = { inaccuracy: '?!', mistake: '?', blunder: '??' };
export const TAG_LABEL = {
  'missed-mate': 'Missed mate', 'allowed-mate': 'Allowed mate', 'missed-capture': 'Missed capture',
  'missed-check': 'Missed check', 'allowed-capture': 'Hung material', 'threw-away-win': 'Threw away a win',
  collapsed: 'Collapsed', 'bad-capture': 'Bad capture',
};
export const CLOCK_LABEL = { comfortable: 'Plenty of time', low: 'Low on time', 'time-trouble': 'Time trouble' };

/** Where the sticky header ends: anything above this line is hidden under it. */
export const headerBottom = () => document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0;
