// How players at each rating actually play, from the Lichess open database (see scripts/baselines.js),
// and where your own habits sit on that scale. Lichess ratings run higher than Chess.com's at the low end,
// so GM places you by what you do (hung pieces, clock, …), not by converting your rating.
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BANDS = [
  { from: 400, to: 800, label: 'under 800' },
  { from: 800, to: 1000, label: '800–1000' },
  { from: 1000, to: 1200, label: '1000–1200' },
  { from: 1200, to: 1400, label: '1200–1400' },
  { from: 1400, to: 1600, label: '1400–1600' },
  { from: 1600, to: 1800, label: '1600–1800' },
  { from: 1800, to: 2000, label: '1800–2000' },
  { from: 2000, to: 2200, label: '2000–2200' },
  { from: 2200, to: 3200, label: '2200+' },
];
export const bandOf = (rating) => BANDS.findIndex((b) => rating >= b.from && rating < b.to);
export const bandMid = (b) => (b.to > 3000 ? 2300 : b.from === 400 ? 700 : (b.from + b.to) / 2);

const DATA = join(dirname(fileURLToPath(import.meta.url)), 'data');
let cache = null;
/** The baselines file, or null before scripts/baselines.js has been run. */
export function loadBaselines() {
  if (cache !== null) return cache || null;
  const file = join(DATA, 'baselines.json');
  cache = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : false;
  return cache || null;
}
export function setBaselines(data) { cache = data ?? false; } // tests

/**
 * Where a value sits on the rating scale for one metric: the (interpolated) Lichess rating of players with
 * that value. `better`: 'lower' (hung pieces) or 'higher' (converting wins). Returns { rating, below, above }
 * or null without data. Values beyond the ends are clamped to the first/last band.
 */
export function ratingFor(metric, value, better = 'lower', baselines = loadBaselines()) {
  if (value == null || !baselines) return null;
  const pts = baselines.bands.map((b) => ({ rating: bandMid(b), v: b[metric] })).filter((p) => p.v != null);
  if (pts.length < 2) return null;
  const good = (a, b) => (better === 'lower' ? a <= b : a >= b); // is a at least as good as b?
  if (!good(value, pts[0].v)) return { rating: pts[0].rating, clamped: 'below' };
  if (good(value, pts.at(-1).v)) return { rating: pts.at(-1).rating, clamped: 'above' };
  // first band that does better than you; interpolate between it and the one before
  for (let i = 1; i < pts.length; i++) {
    if (!good(value, pts[i].v)) {
      const a = pts[i - 1], b = pts[i];
      const t = a.v === b.v ? 0 : (value - a.v) / (b.v - a.v);
      return { rating: Math.round(a.rating + Math.max(0, Math.min(1, t)) * (b.rating - a.rating)) };
    }
  }
  return { rating: pts.at(-1).rating };
}

/**
 * The value players in the band above `rating` reach for a metric: your next target. With your `value` (and
 * `better`), the first band above that actually does better than you, so a target is never a step back.
 */
export function targetFor(metric, rating, baselines = loadBaselines(), { value = null, better = 'lower' } = {}) {
  if (!baselines) return null;
  // below the lowest band: the lowest band's average is the first step
  const i = rating < baselines.bands[0].from ? -1 : Math.max(0, baselines.bands.findIndex((b) => rating >= b.from && rating < b.to));
  const beats = (v) => value == null || (better === 'lower' ? v < value : v > value);
  const next = baselines.bands.slice(i + 1).find((b) => b[metric] != null && beats(b[metric]));
  return next ? { value: next[metric], band: next.label, rating: bandMid(next) } : null;
}

let openings = null;
/** Opening moves by rating band: { positions: { fen4: { bandIndex: { san: [n, w, d, b] } } } }, or null. */
export function loadRatingOpenings() {
  if (openings !== null) return openings || null;
  const file = join(DATA, 'rating-openings.json');
  openings = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : false;
  return openings || null;
}
export function setRatingOpenings(data) { openings = data ?? false; } // tests
