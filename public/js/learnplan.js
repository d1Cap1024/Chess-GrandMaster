// What the Learn page shows first: its tabs, and the one next thing to do. Pure, so the tests can check it.

export const LEARN_TABS = [['today', 'Today'], ['openings', 'Openings'], ['endgames', 'Endgames'], ['principles', 'Principles']];
const TAB_IDS = LEARN_TABS.map(([id]) => id);

/** The tab to open: the one in the address (a deep link), then the last one you used, then Today. */
export const learnTab = (fromUrl, saved) => (TAB_IDS.includes(fromUrl) ? fromUrl : TAB_IDS.includes(saved) ? saved : 'today');

/** Lines due for review now, from every level, the longest-waiting first. */
export const dueSummary = (openings, progress, now = Date.now()) => openings
  .filter((o) => progress[o.id]?.last_result && progress[o.id].due_at <= now)
  .sort((a, b) => progress[a.id].due_at - progress[b.id].due_at);

/**
 * The one next thing: { title, why, href, action }. Reviews that are due come first (they fade otherwise);
 * beginners then alternate between the endgame course and a new opening line; then new lines at your level.
 * `course` is courseProgress() from endgames.js.
 */
export function nextStep({ progress, level, openings, course, now = Date.now() }) {
  const due = dueSummary(openings, progress, now);
  if (due.length) {
    return {
      title: due.length > 1 ? `Review ${due[0].title} (+${due.length - 1} more)` : `Review ${due[0].title}`,
      why: 'You learned it a while ago. Play it from memory now and it sticks for longer.',
      href: `#/learn/line/${due[0].id}`, action: 'Review now',
    };
  }
  const nextNew = openings.find((o) => o.level === level && !progress[o.id]?.last_result);
  const learned = openings.filter((o) => progress[o.id]?.last_result).length;
  const lessonsDone = course.lessons.filter((l) => l.done === l.total).length;
  if (level === 'beginner' && course.next && (lessonsDone <= learned || !nextNew)) {
    const { lesson, done } = course.next;
    return {
      title: lesson.title, why: lesson.short,
      href: `#/learn/end/${lesson.id}`, action: done ? 'Continue lesson' : 'Start lesson',
    };
  }
  if (nextNew) {
    return { title: `Learn ${nextNew.title}`, why: nextNew.intro, href: `#/learn/line/${nextNew.id}`, action: 'Learn this line' };
  }
  if (level === 'beginner') {
    return { title: 'Opening principles game', why: 'Play ten opening moves and get a comment on every one.', href: '#/learn/principles', action: 'Play' };
  }
  return { title: 'Key positions', why: 'Every line at this level is learned. Play the key endgame positions until they\'re automatic.', href: '#/learn?tab=endgames', action: 'Open endgames' };
}
