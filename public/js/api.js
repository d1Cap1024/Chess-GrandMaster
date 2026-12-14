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

function authHeaders(as) {
  const user = (as === undefined ? currentPlayer() : as) ?? '';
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

/**
 * GET (no body) or POST JSON. Errors keep the server's message and carry the HTTP `status`.
 * `as` sends the request as that player instead of the one chosen now (answers kept offline belong to someone).
 * `timeoutMs` gives up on a request that hangs; that fails like a lost network (a "TimeoutError", no `status`).
 */
export async function api(path, body, { as, timeoutMs } = {}) {
  const headers = authHeaders(as);
  const signal = timeoutMs && typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined;
  const res = await fetch(`/api${path}`, body === undefined ? { headers, signal } : {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal,
  });
  // an empty or broken body reads as {}; but a timeout while the body arrives is a lost network, not a success
  const data = await res.json().catch((e) => {
    if (e?.name === 'AbortError' || e?.name === 'TimeoutError') throw e;
    return {};
  });
  if (!res.ok) throw Object.assign(new Error(data.error ?? `Request failed (${res.status})`), { status: res.status });
  return data;
}
