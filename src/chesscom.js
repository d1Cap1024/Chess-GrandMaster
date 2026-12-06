// Chess.com public API: https://www.chess.com/news/view/published-data-api
import { normalizeGame } from './games.js';

const HEADERS = { 'User-Agent': 'gm-chess-trainer/0.1 (local personal tool)' };

async function getJson(url) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(url, { headers: HEADERS });
    if (res.status === 429) { await new Promise((r) => setTimeout(r, 2000 * (attempt + 1))); continue; }
    if (res.status === 404) throw new Error(`Chess.com has no player or archive at ${url}`);
    if (!res.ok) throw new Error(`Chess.com returned ${res.status} for ${url}`);
    return res.json();
  }
  throw new Error('Chess.com rate limit; try again in a minute');
}

/**
 * Fetch the player's most recent `months` monthly archives and return normalized standard games.
 * `onMonth(done, total)` reports progress.
 */
export async function fetchRecentGames(username, { months = 3, onMonth = () => {} } = {}) {
  const user = encodeURIComponent(username.trim().toLowerCase());
  const { archives } = await getJson(`https://api.chess.com/pub/player/${user}/games/archives`);
  const recent = archives.slice(-months).reverse();
  const games = [];
  for (let i = 0; i < recent.length; i++) {
    const month = await getJson(recent[i]);
    for (const raw of month.games ?? []) {
      const g = normalizeGame(raw, username);
      if (g) games.push(g);
    }
    onMonth(i + 1, recent.length);
  }
  return games;
}
