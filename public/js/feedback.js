// Sounds and vibration for moves and answers. cue(kind) is safe to call anywhere: it does
// nothing when the user turned it off or the browser can't. Kinds: 'move', 'capture', 'check',
// 'right', 'wrong', 'end'. The sounds are synthesized with WebAudio, so there are no audio files to load.
import { getPref } from './prefs.js';

// Each sound is a few short notes: [start s, length s, frequency Hz (or [from, to] for a slide), wave, volume].
// Kept quiet and short: a beginner hears hundreds of these in a session.
export const SOUNDS = {
  move: [[0, 0.07, [520, 300], 'triangle', 0.35]], // a soft wooden tap
  capture: [[0, 0.09, [380, 160], 'triangle', 0.45], [0.025, 0.06, [900, 500], 'square', 0.06]], // a heavier knock
  check: [[0, 0.09, 880, 'sine', 0.22], [0.1, 0.12, 1175, 'sine', 0.22]], // two bright notes
  right: [[0, 0.1, 660, 'sine', 0.25], [0.09, 0.18, 990, 'sine', 0.25]], // up a fifth: "yes"
  wrong: [[0, 0.14, [220, 180], 'sawtooth', 0.08], [0.13, 0.2, [180, 140], 'sawtooth', 0.08]], // down, buzzy: "no"
  end: [[0, 0.16, 523, 'sine', 0.22], [0.13, 0.16, 659, 'sine', 0.22], [0.26, 0.32, 784, 'sine', 0.22]], // a little chord
};
export const VIBRATION = { move: 8, capture: 14, check: [10, 30, 10], right: 20, wrong: [30, 40, 30], end: [20, 40, 20, 40, 40] };

/** Which sound a move makes, from its SAN: '+' or '#' is a check, 'x' a capture. */
export function cueForSan(san = '') {
  if (/[+#]/.test(san)) return 'check';
  if (san.includes('x')) return 'capture';
  return 'move';
}

let ctx = null;
// Browsers only let a page make sound after the user has touched it: make the context on the first
// tap or key press (and resume it, which iOS also needs after the app was in the background).
function unlock() {
  try {
    ctx ??= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') ctx.resume();
  } catch { ctx = null; }
}
if (typeof window !== 'undefined') {
  for (const ev of ['pointerdown', 'keydown', 'touchend']) window.addEventListener(ev, unlock, { capture: true, passive: true });
}

function play(notes) {
  if (!ctx || ctx.state !== 'running') return;
  const t0 = ctx.currentTime + 0.005;
  for (const [at, len, freq, wave, vol] of notes) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = wave;
    const [f1, f2] = Array.isArray(freq) ? freq : [freq, freq];
    osc.frequency.setValueAtTime(f1, t0 + at);
    if (f2 !== f1) osc.frequency.exponentialRampToValueAtTime(f2, t0 + at + len);
    // a fast attack and an exponential fade: no clicks at either end
    gain.gain.setValueAtTime(0.0001, t0 + at);
    gain.gain.exponentialRampToValueAtTime(vol, t0 + at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + len);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0 + at);
    osc.stop(t0 + at + len + 0.02);
  }
}

// Several boards can show the same move at once (or a view shows it twice): one sound per moment is enough.
let last = { kind: null, at: 0 };

export function cue(kind) {
  if (!SOUNDS[kind]) return;
  const now = Date.now();
  if (last.kind === kind && now - last.at < 60) return;
  last = { kind, at: now };
  if (getPref('sound')) { try { play(SOUNDS[kind]); } catch { /* audio unavailable */ } }
  if (getPref('haptics') && navigator.vibrate) {
    try { navigator.vibrate(VIBRATION[kind]); } catch { /* ignore */ }
  }
}
