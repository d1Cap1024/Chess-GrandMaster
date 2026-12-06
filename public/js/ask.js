// The "Ask GM" panel: a question about the position on the board, answered from Stockfish's facts
// (in plain words when a local language model is installed, as the facts themselves when not).
import { api } from './api.js';
import { h, mount } from './dom.js';

let status = null;
const getStatus = () => (status ??= api('/ask/status').catch(() => ({ available: false })));

/**
 * `position()` returns { fen, played?, suggestions? } for the position currently shown.
 * Returns an element (a collapsed card).
 */
export function askPanel(position) {
  const out = h('div.stack', { style: 'gap:6px' });
  const input = h('input', { type: 'text', placeholder: 'Why not Nf3? What should I do here?', maxlength: 500, style: 'flex:1;min-width:0' });
  const chips = h('div.chips');
  let asking = 0; // an answer that arrives after the position changed is dropped
  const go = async (q) => {
    const question = (q ?? input.value).trim();
    if (!question) return;
    const p = position();
    const mine = ++asking;
    const s = await getStatus();
    if (mine !== asking) return;
    mount(out, h('p.small.muted', s.available
      ? 'Checking with Stockfish, then putting it into words… (the first question can take a minute or two while the model loads)'
      : 'Checking with Stockfish…'));
    try {
      const r = await api('/ask', { fen: p.fen, question, played: p.played ?? null });
      if (mine !== asking) return;
      mount(out,
        r.answer ? h('p', { style: 'margin:0;white-space:pre-wrap' }, r.answer) : null,
        r.unverified?.length ? h('p.small.cls.mistake', `GM couldn't check ${r.unverified.join(', ')} with Stockfish; treat ${r.unverified.length > 1 ? 'those' : 'that'} with care.`) : null,
        h(r.answer ? 'details' : 'div', r.answer ? h('summary.small.muted', 'The facts behind this') : h('p.small.muted', { style: 'margin:0' }, 'What Stockfish says:'),
          h('ul.small', { style: 'margin:4px 0 0;padding-left:18px' }, r.facts.map((f) => h('li', f)))),
        !r.answer && r.reason ? h('p.small.muted', { style: 'margin:0' }, `${r.reason} With a local model installed, GM answers in plain words (see Setup).`) : null);
    } catch (e) { if (mine === asking) mount(out, h('p.small.error', e.message)); }
  };
  const drawChips = () => {
    const p = position();
    mount(chips, (p.suggestions ?? ['What should I do here?', 'What is my opponent threatening?']).map((s) => h('button.chip', { type: 'button', onclick: () => { input.value = s; go(s); } }, s)));
  };
  const card = h('details.card', { ontoggle: (e) => { if (e.target.open) { drawChips(); getStatus().then((s) => { if (!s.available) hint.hidden = false; }); } } },
    h('summary', h('strong', '💬 Ask GM about this position')),
    h('div.stack', { style: 'margin-top:10px;gap:8px' },
      chips,
      h('form.row', { onsubmit: (e) => { e.preventDefault(); go(); } }, input, h('button.btn.primary', { type: 'submit' }, 'Ask')),
      out));
  const hint = h('p.small.muted', { hidden: true, style: 'margin:0' }, 'Answers come straight from Stockfish here; install a local language model to get them in plain words (see Setup).');
  card.lastChild.append(hint);
  /** The position changed: fresh suggestions, and the old answer goes. */
  card.refresh = () => {
    asking++;
    mount(out);
    if (card.open) drawChips();
  };
  return card;
}
