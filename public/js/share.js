// "Send to a friend": share a position with another player on this GM. Drop sharePuzzleButton(puzzle)
// into any page with a puzzle or a position:
//   sharePuzzleButton(p)                              a Train puzzle (yours, or a Lichess one: p.kind === 'public')
//   sharePuzzleButton({ kind: 'game', gameId, ply })  a move of yours in a game: they look for the better move
// They see "<you> sent you a puzzle" on Today and solve it in #/friends/puzzle/<id>.
import { api, playerLabel } from './api.js';
import { h, mount } from './dom.js';

/** Where a puzzle comes from, as the server wants it (see src/social.js snapshot). */
export function shareSource(p) {
  if (!p) return null;
  if (p.kind === 'game' || (p.gameId != null && p.ply != null)) return { kind: 'game', gameId: p.gameId, ply: Number(p.ply) };
  if (p.kind === 'public' || /^L-/.test(String(p.id))) return { kind: 'public', id: String(p.id) };
  if (p.kind === 'own' || Number.isInteger(Number(p.id))) return { kind: 'own', id: Number(p.id) };
  return null;
}

/** A "Send to a friend" button that opens a small picker in place. `label` changes the button text. */
export function sharePuzzleButton(puzzle, { label = 'Send to a friend' } = {}) {
  const source = shareSource(puzzle);
  const box = h('div.share-box');
  if (!source) return box;
  const open = async (btn) => {
    btn.disabled = true;
    let players;
    try { players = await api('/share/players'); } catch (e) { mount(box, h('p.small.error', e.message)); return; }
    if (!players.length) {
      mount(box, h('p.small.muted', 'Nobody to send it to yet: other players on this GM appear here when they share their numbers (Setup).'));
      return;
    }
    const who = h('select', { 'aria-label': 'Send to' }, players.map((p) => h('option', { value: p.username }, playerLabel(p.username))));
    const note = h('input', { type: 'text', maxlength: 200, placeholder: 'A note (optional)', 'aria-label': 'Note' });
    const msg = h('p.small', { role: 'status' });
    const send = h('button.btn.primary', { type: 'button', onclick: async () => {
      send.disabled = true;
      msg.textContent = '';
      try {
        await api('/share', { to: who.value, source, note: note.value.trim() || null });
        mount(box, h('p.small.ok', `Sent to ${playerLabel(who.value)}. They'll see it on their Today page.`));
      } catch (e) { msg.className = 'small error'; msg.textContent = `Couldn't send it: ${e.message}`; send.disabled = false; }
    } }, 'Send');
    mount(box, h('div.stack.share-form', h('div.row', who, send), note, msg));
  };
  mount(box, h('button.btn', { type: 'button', onclick: (e) => open(e.currentTarget) }, `↗ ${label}`));
  return box;
}
