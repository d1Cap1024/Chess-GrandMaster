// Thin JSON client for the local server. Each device remembers which player it is for,
// and a sign-in token for players protected with a PIN.
const KEY = 'gm.user';
const tokenKey = (u) => `gm.token:${u}`;

function read(k) { try { return localStorage.getItem(k); } catch { return null; } }
function write(k, v) { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* storage blocked */ } }

export const currentPlayer = () => read(KEY);
export const setPlayer = (username) => write(KEY, username);
export const setToken = (username, token) => write(tokenKey(username), token);

/** "magnus@lichess" -> "magnus (Lichess)" */
export const playerLabel = (key) => (key?.endsWith('@lichess') ? `${key.slice(0, -8)} (Lichess)` : key ?? '');

export async function api(path, body) {
  const user = currentPlayer() ?? '';
  const headers = { 'X-GM-User': user, 'X-GM-Token': (user && read(tokenKey(user))) || '' };
  const res = await fetch(`/api${path}`, body === undefined ? { headers } : {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}
