// Small hand-rolled SVG charts: single-series line with hover, and labelled bar rows.
import { h } from './dom.js';

const NS = 'http://www.w3.org/2000/svg';
const s = (tag, attrs = {}) => {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  return el;
};

/**
 * Line chart. points: [{ y, tip }] in order. Hover shows `tip` for the nearest point.
 * opts: { yMin, yMax, yTicks, height, onClick(i), markers: [{ i, label }] (dashed vertical lines) }
 */
export function lineChart(points, { yMin = 0, yMax = 100, yTicks = [0, 25, 50, 75, 100], height = 200, yFormat = (v) => v, onClick, markers = [] } = {}) {
  const W = 640, H = height, L = 36, R = 12, T = 10, B = 22;
  const x = (i) => L + (points.length <= 1 ? (W - L - R) / 2 : (i / (points.length - 1)) * (W - L - R));
  const y = (v) => T + (1 - (v - yMin) / (yMax - yMin)) * (H - T - B);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart', role: 'img' });
  for (const t of yTicks) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), class: 'gridline' }));
    const label = s('text', { x: L - 6, y: y(t) + 4, 'text-anchor': 'end' });
    label.textContent = yFormat(t);
    svg.append(label);
  }
  for (const m of markers) {
    if (m.i == null || m.i < 0 || m.i >= points.length) continue;
    svg.append(s('line', { x1: x(m.i), x2: x(m.i), y1: T, y2: H - B, class: 'marker' }));
    const label = s('text', { x: x(m.i) + (x(m.i) > W * 0.7 ? -4 : 4), y: T + 10, class: 'marker-label', 'text-anchor': x(m.i) > W * 0.7 ? 'end' : 'start' });
    label.textContent = m.label;
    svg.append(label);
  }
  if (points.length) {
    const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join('');
    svg.append(s('path', { d, class: 'series', 'stroke-linejoin': 'round', 'stroke-linecap': 'round' }));
    if (points.length <= 60) for (const [i, p] of points.entries()) svg.append(s('circle', { cx: x(i), cy: y(p.y), r: 4, class: 'dot' }));
  }
  const cross = s('line', { y1: T, y2: H - B, class: 'gridline', visibility: 'hidden' });
  const marker = s('circle', { r: 5, class: 'dot', visibility: 'hidden' });
  svg.append(cross, marker);
  const tip = h('div.tooltip', { hidden: true });
  const wrap = h('div.chart-wrap', svg, tip);

  const nearest = (evt) => {
    const box = svg.getBoundingClientRect();
    const px = ((evt.clientX - box.left) / box.width) * W;
    const i = Math.round(((px - L) / (W - L - R)) * (points.length - 1));
    return Math.max(0, Math.min(points.length - 1, i));
  };
  let pointerType = 'mouse';
  let shown = -1;
  const show = (evt) => {
    if (!points.length) return;
    const i = nearest(evt);
    const p = points[i];
    shown = i;
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
    marker.setAttribute('cx', x(i)); marker.setAttribute('cy', y(p.y)); marker.setAttribute('visibility', 'visible');
    const box = svg.getBoundingClientRect();
    tip.hidden = false;
    tip.textContent = p.tip;
    // keep the tooltip inside the chart on narrow screens
    const half = tip.offsetWidth / 2;
    const left = (x(i) / W) * box.width;
    tip.style.left = `${Math.max(half, Math.min(box.width - half, left))}px`;
    tip.style.top = `${(y(p.y) / H) * box.height}px`;
  };
  const hide = () => {
    shown = -1;
    tip.hidden = true; cross.setAttribute('visibility', 'hidden'); marker.setAttribute('visibility', 'hidden');
  };
  svg.addEventListener('pointerdown', (evt) => { pointerType = evt.pointerType; });
  svg.addEventListener('pointermove', (evt) => { if (evt.pointerType === 'mouse') show(evt); });
  svg.addEventListener('pointerleave', (evt) => { if (evt.pointerType === 'mouse') hide(); });
  svg.addEventListener('click', (evt) => {
    const i = nearest(evt);
    // touch: the first tap shows the point, a second tap on the same point opens it
    if (pointerType !== 'mouse' && (shown !== i || !onClick)) { show(evt); return; }
    onClick?.(i);
  });
  if (onClick) svg.style.cursor = 'pointer';
  // a tap anywhere else puts a touch tooltip away (there's no "mouse leaves" on a phone)
  const outside = (evt) => {
    if (!wrap.isConnected) { document.removeEventListener('pointerdown', outside); return; }
    if (shown !== -1 && !wrap.contains(evt.target)) hide();
  };
  document.addEventListener('pointerdown', outside);
  return wrap;
}

/**
 * Horizontal bars with the value printed at the end. rows: [{ label, value, display, title, note, dim }]:
 * `note` is small text under the label that stays visible on phones (like the sample size), and `dim`
 * greys out a row whose number rests on too little to go by.
 */
export function barRows(rows, { max } = {}) {
  const top = max ?? Math.max(1e-9, ...rows.map((r) => r.value));
  return h('div.bars', rows.map((r) => h('div.bar-row', { title: r.title ?? '', style: r.dim ? 'opacity:.45' : null },
    h('div', r.label, r.note ? h('div.tiny', r.note) : null),
    h('div.bar-track', h('div.bar-fill', { style: `width:${Math.max(1, (100 * r.value) / top)}%` })),
    h('div.v', r.display ?? r.value),
  )));
}

/** Evaluation graph (White's win%) for a game; click to jump to a ply. */
export function evalGraph(winByPly, { onClick, current } = {}) {
  const W = 600, H = 90;
  const n = winByPly.length;
  const x = (i) => (n <= 1 ? 0 : (i / (n - 1)) * W);
  const y = (w) => H - (w / 100) * H;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', class: 'eval-graph' });
  svg.append(s('rect', { x: 0, y: 0, width: W, height: H, fill: '#3a3a3a' }));
  const d = `M0,${H} ` + winByPly.map((w, i) => `L${x(i).toFixed(1)},${y(w).toFixed(1)}`).join(' ') + ` L${W},${H} Z`;
  svg.append(s('path', { d, fill: '#efefef' }));
  svg.append(s('line', { x1: 0, x2: W, y1: H / 2, y2: H / 2, stroke: '#888', 'stroke-dasharray': '4 4', 'vector-effect': 'non-scaling-stroke' }));
  const cursor = s('line', { y1: 0, y2: H, stroke: 'var(--accent)', 'stroke-width': 2, 'vector-effect': 'non-scaling-stroke' });
  svg.append(cursor);
  const setCurrent = (i) => { cursor.setAttribute('x1', x(i)); cursor.setAttribute('x2', x(i)); };
  setCurrent(current ?? 0);
  svg.addEventListener('click', (evt) => {
    const box = svg.getBoundingClientRect();
    onClick?.(Math.round(((evt.clientX - box.left) / box.width) * (n - 1)));
  });
  return { el: svg, setCurrent };
}
