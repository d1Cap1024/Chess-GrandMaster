// Per-device preferences (look and feel). Stored in localStorage; every read has a default,
// so the app works when storage is blocked. Listen for 'gm:prefs' to react to changes.
const KEY = 'gm.prefs';
export const DEFAULTS = {
  theme: 'auto', // 'auto' | 'light' | 'dark'
  board: 'brown', // board colour theme, one of BOARD_THEMES
  pieces: 'cburnett', // piece set, one of PIECE_SETS
  coords: true, // show board coordinates
  sound: true, // move and answer sounds
  haptics: true, // vibration on phones
  play: null, // last Play settings: { level, color, clock, style, coach }
  train: null, // last Train settings: { mode, theme }
};

// What the settings page offers. The colours themselves live in css/theme.css (html[data-board=...]).
export const THEMES = [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']];
export const BOARD_THEMES = [
  ['brown', 'Brown', '#f0d9b5', '#b58863'],
  ['green', 'Green', '#eeeed2', '#769656'],
  ['blue', 'Blue', '#dee3e6', '#8ca2ad'],
  ['grey', 'Grey', '#e3e3e3', '#a3a3a3'],
  ['purple', 'Purple', '#ece6f6', '#9f8bc4'],
];
// Only cburnett ships with chessground; the others are CSS treatments of it (see css/theme.css).
export const PIECE_SETS = [['cburnett', 'Classic'], ['contrast', 'High contrast'], ['soft', 'Soft shadow']];

function readAll() {
  try { return { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY)) ?? {}) }; } catch { return { ...DEFAULTS }; }
}

export const getPref = (k) => readAll()[k];
export const allPrefs = () => readAll();

export function setPref(k, v) {
  const all = readAll();
  all[k] = v;
  try { localStorage.setItem(KEY, JSON.stringify(all)); } catch { /* storage blocked: lasts this page only */ }
  applyPrefs();
  window.dispatchEvent(new CustomEvent('gm:prefs', { detail: { key: k, value: v } }));
}

/** The <html> attributes css/theme.css keys off. Pure, so it can be tested; index.html inlines the same rules. */
export function lookAttrs(p) {
  const pick = (v, list, d) => (list.some(([k]) => k === v) ? v : d);
  return {
    'data-theme': pick(p.theme, THEMES, 'auto'),
    'data-board': pick(p.board, BOARD_THEMES, 'brown'),
    'data-pieces': pick(p.pieces, PIECE_SETS, 'cburnett'),
    'data-coords': p.coords === false ? 'off' : 'on',
  };
}

/** Put the look on the page (theme, board, pieces, coordinates) and colour the phone's status bar to match. */
export function applyPrefs(root = document.documentElement) {
  const attrs = lookAttrs(readAll());
  for (const [k, v] of Object.entries(attrs)) root.setAttribute(k, v);
  // the theme-color metas follow the system setting; a chosen theme overrides both
  const theme = attrs['data-theme'];
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) {
    const light = meta.media.includes('light');
    meta.content = theme === 'auto' ? (light ? '#f6f5f2' : '#141414') : theme === 'dark' ? '#141414' : '#f6f5f2';
  }
}
