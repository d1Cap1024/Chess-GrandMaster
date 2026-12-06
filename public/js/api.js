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

function authHeaders() {
  const user = currentPlayer() ?? '';
  return { 'X-GM-User': user, 'X-GM-Token': (user && read(tokenKey(user))) || '' };
}

/** Save a file the server sends (exports, backups); plain links can't carry the player headers. */
export async function download(path) {
  const res = await fetch(`/api${path}`, { headers: authHeaders() });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Download failed (${res.status})`);
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'gm-download';
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function api(path, body) {
  const headers = authHeaders();
  const res = await fetch(`/api${path}`, body === undefined ? { headers } : {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}
