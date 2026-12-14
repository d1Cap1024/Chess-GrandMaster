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
  'missed-check': 'Missed check', 'allowed-capture': 'Pieces left hanging', 'threw-away-win': 'Threw away a win',
  collapsed: 'Collapsed', 'bad-capture': 'Bad capture',
};
export const CLOCK_LABEL = { comfortable: 'Plenty of time', low: 'Low on time', 'time-trouble': 'Time trouble' };

/** Where the sticky header ends: anything above this line is hidden under it. */
export const headerBottom = () => document.querySelector('header.top')?.getBoundingClientRect().bottom ?? 0;

export { plural, meaningfulChange } from './text.js';

// ---- keyboard shortcuts: views list theirs so the "?" overlay (app.js) can show them ----
const shortcuts = new Map();
/**
 * List a view's keyboard shortcuts in the "?" help overlay: registerShortcuts('Review', [{ key: '←', label: 'Back' }]).
 * Only lists them: the view still handles the keys itself. Registering the same name again replaces the list;
 * the router clears every list when you change page. Returns a function that removes the list.
 */
export function registerShortcuts(viewName, list) {
  shortcuts.set(viewName, list);
  return () => { if (shortcuts.get(viewName) === list) shortcuts.delete(viewName); };
}
export const allShortcuts = () => [...shortcuts];
export const clearShortcuts = () => shortcuts.clear();

/** True while the user is typing somewhere, when single-key shortcuts must stay out of the way. */
export const isTyping = (e) => !!(e.target?.closest?.('input, select, textarea, [contenteditable=""], [contenteditable="true"]')
  || e.metaKey || e.ctrlKey || e.altKey);

/**
 * A horizontal swipe as a step through moves: -1 back (finger moves left, like ←), +1 forward, 0 not a swipe.
 * It has to be mostly sideways, long enough and quick, so taps, drags and page scrolls don't count.
 */
export function swipeStep(dx, dy, ms) {
  if (ms > 700 || Math.abs(dx) < 40 || Math.abs(dx) < 1.5 * Math.abs(dy)) return 0;
  return dx < 0 ? -1 : 1;
}
