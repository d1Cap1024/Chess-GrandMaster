// Thin JSON client for the local server. Each device remembers which player it is for.
const KEY = 'gm.user';

export function currentPlayer() {
  try { return localStorage.getItem(KEY); } catch { return null; }
}
export function setPlayer(username) {
  try { if (username) localStorage.setItem(KEY, username); else localStorage.removeItem(KEY); } catch { /* storage blocked */ }
}

export async function api(path, body) {
  const headers = { 'X-GM-User': currentPlayer() ?? '' };
  const res = await fetch(`/api${path}`, body === undefined ? { headers } : {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data;
}
