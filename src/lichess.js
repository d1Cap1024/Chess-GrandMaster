// Lichess public API: https://lichess.org/api#tag/Games/operation/apiGamesUser
const HEADERS = { 'User-Agent': 'gm-chess-trainer/0.1 (local personal tool)', Accept: 'application/x-ndjson' };

const TIME_CLASS = {
  ultraBullet: 'bullet', bullet: 'bullet', blitz: 'blitz', rapid: 'rapid', classical: 'classical', correspondence: 'daily',
};
// Lichess reports how the game ended; map it to Chess.com's words, which the rest of GM uses.
const ENDING = {
  mate: 'checkmated', resign: 'resigned', outoftime: 'timeout', timeout: 'abandoned', stalemate: 'stalemate', draw: 'agreed',
};

/** The profile key for a Lichess player (Chess.com players use their plain username). */
export const lichessKey = (handle) => `${handle.trim().toLowerCase()}@lichess`;

/** Normalize one game from the Lichess export for `handle`. Returns null for games we skip. */
export function normalizeLichessGame(raw, handle) {
  if (raw.variant !== 'standard' || raw.initialFen || !raw.pgn || !ENDING[raw.status]) return null;
  const me = handle.toLowerCase();
  const white = raw.players?.white ?? {};
  const black = raw.players?.black ?? {};
  const userColor = white.user?.id === me ? 'w' : black.user?.id === me ? 'b' : null;
  if (!userColor) return null;
  const mine = userColor === 'w' ? white : black;
  const won = raw.winner ? raw.winner === (userColor === 'w' ? 'white' : 'black') : null;
  let resultDetail = ENDING[raw.status];
  if (!raw.winner && raw.status === 'outoftime') resultDetail = 'timevsinsufficient';
  const opening = raw.opening?.name ?? 'Unknown';
  const clock = raw.clock;
  return {
    id: `lichess:${raw.id}`,
    username: lichessKey(handle),
    url: `https://lichess.org/${raw.id}`,
    pgn: raw.pgn,
    white: white.user?.name ?? 'Anonymous',
    black: black.user?.name ?? 'Anonymous',
    whiteElo: white.rating ?? null,
    blackElo: black.rating ?? null,
    userColor,
    userElo: mine.rating ?? null,
    result: won == null ? 'draw' : won ? 'win' : 'loss',
    resultDetail,
    timeClass: TIME_CLASS[raw.speed] ?? raw.speed,
    timeControl: clock ? `${clock.initial}+${clock.increment}` : null,
    baseSeconds: clock?.initial ?? null,
    increment: clock ? clock.increment : null,
    rated: raw.rated ? 1 : 0,
    endTime: Math.round((raw.lastMoveAt ?? raw.createdAt) / 1000),
    eco: raw.opening?.eco ?? null,
    opening,
    openingFamily: opening.split(':')[0].trim(),
  };
}

/** Stream the player's games from the last `months` months. `onGame(count)` reports progress. */
export async function fetchLichessGames(handle, { months = 3, onGame = () => {} } = {}) {
  const since = Date.now() - months * 30.44 * 86_400_000;
  const params = new URLSearchParams({ since: String(Math.round(since)), pgnInJson: 'true', clocks: 'true', opening: 'true', evals: 'false' });
  const res = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(handle.trim())}?${params}`, { headers: HEADERS });
  if (res.status === 404) throw new Error(`Lichess has no player called ${handle}`);
  if (res.status === 429) throw new Error('Lichess rate limit; try again in a minute');
  if (!res.ok) throw new Error(`Lichess returned ${res.status}`);
  const games = [];
  let buffer = '';
  let seen = 0;
  for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk;
    const lines = buffer.split('\n');
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.trim()) continue;
      const g = normalizeLichessGame(JSON.parse(line), handle);
      if (g) games.push(g);
      onGame(++seen);
    }
  }
  if (buffer.trim()) { const g = normalizeLichessGame(JSON.parse(buffer), handle); if (g) games.push(g); }
  return games;
}
