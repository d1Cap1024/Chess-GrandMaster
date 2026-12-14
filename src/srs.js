// Spaced repetition (SM-2 flavoured). Missed puzzles come back in 10 minutes, then the next day;
// solved ones come back after growing intervals until they are "mastered" (3+ weeks).

const MINUTE = 60_000;
const DAY = 86_400_000;

/**
 * The next review after an answer. `hinted`: solved, but only after a clue. That isn't a clean solve: it comes
 * back tomorrow, ease slips a little, and it is not a lapse.
 */
export function schedule(state, correct, now = Date.now(), { hinted = false } = {}) {
  const reps = (state.reps ?? 0) + 1;
  let ease = state.ease ?? 2.5;
  let lapses = state.lapses ?? 0;
  let intervalDays;
  let dueAt;
  if (!correct) {
    lapses += 1;
    ease = Math.max(1.3, ease - 0.2);
    intervalDays = 0;
    dueAt = now + 10 * MINUTE;
  } else if (hinted) {
    ease = Math.max(1.3, ease - 0.1);
    intervalDays = 1;
    dueAt = now + DAY;
  } else {
    const prev = state.interval_days ?? state.intervalDays ?? 0;
    if (prev < 1) intervalDays = state.last_result === 'fail' || lapses > 0 ? 1 : 2;
    else intervalDays = Math.min(180, prev * ease);
    ease = Math.min(3, ease + 0.05);
    dueAt = now + intervalDays * DAY;
  }
  return { reps, ease, lapses, intervalDays, dueAt };
}
