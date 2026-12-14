// Look and feel helpers: move sounds, swipes, the <html> attributes for the chosen look, the shortcut list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cueForSan, SOUNDS, VIBRATION } from '../public/js/feedback.js';
import { swipeStep, registerShortcuts, allShortcuts, clearShortcuts, isTyping } from '../public/js/dom.js';
import { lookAttrs, DEFAULTS, BOARD_THEMES, PIECE_SETS } from '../public/js/prefs.js';

test('a move sounds like what it is: check beats capture beats a plain move', () => {
  assert.equal(cueForSan('e4'), 'move');
  assert.equal(cueForSan('O-O'), 'move');
  assert.equal(cueForSan('Nxe5'), 'capture');
  assert.equal(cueForSan('exd8=Q'), 'capture');
  assert.equal(cueForSan('Bxf7+'), 'check');
  assert.equal(cueForSan('Qh5#'), 'check');
  assert.equal(cueForSan(), 'move');
});

test('every cue has a sound and a vibration', () => {
  for (const kind of ['move', 'capture', 'check', 'right', 'wrong', 'end']) {
    assert.ok(SOUNDS[kind]?.length, kind);
    assert.ok(VIBRATION[kind], kind);
    for (const [at, len, , , vol] of SOUNDS[kind]) assert.ok(at >= 0 && len > 0 && len < 0.5 && vol > 0 && vol <= 0.5, kind);
  }
});

test('a quick sideways swipe steps through moves; taps, scrolls and slow drags do not', () => {
  assert.equal(swipeStep(-80, 5, 200), -1); // left: back, like ←
  assert.equal(swipeStep(80, -10, 200), 1); // right: forward
  assert.equal(swipeStep(10, 2, 100), 0); // a tap
  assert.equal(swipeStep(50, 120, 200), 0); // mostly a scroll
  assert.equal(swipeStep(120, 0, 1500), 0); // too slow: someone resting a thumb
});

test('the look attributes fall back to defaults for anything unknown', () => {
  assert.deepEqual(lookAttrs(DEFAULTS), { 'data-theme': 'auto', 'data-board': 'brown', 'data-pieces': 'cburnett', 'data-coords': 'on' });
  assert.deepEqual(lookAttrs({ theme: 'dark', board: 'green', pieces: 'contrast', coords: false }),
    { 'data-theme': 'dark', 'data-board': 'green', 'data-pieces': 'contrast', 'data-coords': 'off' });
  assert.deepEqual(lookAttrs({ theme: 'neon', board: 'wood', pieces: 'alpha' }),
    { 'data-theme': 'auto', 'data-board': 'brown', 'data-pieces': 'cburnett', 'data-coords': 'on' });
});

test('index.html applies the same look before the first paint', async () => {
  // the inline script there can't import prefs.js: keep its lists in step with the ones here
  const html = (await import('node:fs')).readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  const css = (await import('node:fs')).readFileSync(new URL('../public/css/theme.css', import.meta.url), 'utf8');
  for (const [id] of BOARD_THEMES) assert.ok(css.includes(`html[data-board="${id}"]`), `theme.css colours ${id}`);
  assert.ok(html.includes(BOARD_THEMES.filter(([id]) => id !== 'brown').map(([id]) => id).join('|')));
  assert.ok(html.includes(PIECE_SETS.filter(([id]) => id !== 'cburnett').map(([id]) => id).join('|')));
});

test('views list their shortcuts; the router clears them on a page change', () => {
  clearShortcuts();
  const off = registerShortcuts('Review', [{ key: '←', label: 'Back' }]);
  registerShortcuts('Lines', [{ key: '→', label: 'Forward' }]);
  assert.deepEqual(allShortcuts().map(([n]) => n), ['Review', 'Lines']);
  off();
  assert.deepEqual(allShortcuts().map(([n]) => n), ['Lines']);
  clearShortcuts();
  assert.equal(allShortcuts().length, 0);
});

test('single-key shortcuts stay out of the way while typing', () => {
  const target = (typing) => ({ closest: () => (typing ? {} : null) });
  assert.equal(isTyping({ target: target(true) }), true);
  assert.equal(isTyping({ target: target(false) }), false);
  assert.equal(isTyping({ target: target(false), ctrlKey: true }), true);
});
