// A sparring partner that plays like people at a rating: book moves people really play, and engine moves
// chosen with human-sized errors instead of random ones. Pure, so it runs in Node tests too.

/** How loose the choice is at a rating: centipawns of loss that cut a move's chance by e (about 2.7×). */
export const temperature = (elo) => Math.max(12, 300 * Math.exp(-elo / 700));

/** Pick one of the engine's top lines ([{ uci, cp }], best first, cp for the side to move). */
export function pickHuman(lines, elo, rand = Math.random) {
  if (!lines.length) return null;
  const t = temperature(elo);
  const best = lines[0].cp;
  const weights = lines.map((l) => Math.exp(-Math.max(0, best - l.cp) / t));
  let r = rand() * weights.reduce((a, b) => a + b, 0);
  for (let i = 0; i < lines.length; i++) { r -= weights[i]; if (r <= 0) return lines[i]; }
  return lines.at(-1);
}

function weighted(xs, weight, rand) {
  const total = xs.reduce((a, x) => a + weight(x), 0);
  let r = rand() * total;
  for (const x of xs) { r -= weight(x); if (r <= 0) return x; }
  return xs.at(-1);
}

/**
 * A book move from { own, band }: usually one your own opponents played (moves that caught you out count
 * three times), otherwise what players at the level play. Returns { san, source: 'own' | 'band', entry } or null.
 */
export function pickBook(book, rand = Math.random, { ownShare = 0.75 } = {}) {
  const own = book?.own ?? [];
  const band = (book?.band ?? []).filter((m) => m.n >= 3);
  if (own.length && (rand() < ownShare || !band.length)) {
    const e = weighted(own, (m) => m.n * (m.traps ? 3 : 1), rand);
    return { san: e.san, source: 'own', entry: e };
  }
  if (band.length) {
    const e = weighted(band, (m) => m.n, rand);
    return { san: e.san, source: 'band', entry: e };
  }
  return null;
}
