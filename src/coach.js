// Coach mode: a coach (a parent, a teacher, a club) sees how each student who allows it is doing, and sets
// homework that GM marks done from what the student actually does.
import { OPENINGS, POSITIONS } from '../public/js/curriculum.js';
import { findPractice } from '../public/js/endgames.js';
import { skillReport } from './skills.js';
import { hungReport } from './habits.js';
import { streak } from './today.js';
import { plural } from '../public/js/text.js';

const lessonTitle = (id) => [...OPENINGS, ...POSITIONS].find((l) => l.id === id)?.title ?? endgameTitle(id) ?? id;
function endgameTitle(id) {
  const found = findPractice(id);
  return found ? found.lesson.title : null;
}

/** Homework kinds: what to show the student, where it leads, and how much of it they've done. */
export const HOMEWORK = {
  safe: {
    label: (hw) => `${plural(hw.goal, '"Is it safe?" position')}`, href: () => '#/safe',
    done: (store, hw) => store.get(`SELECT COUNT(*) AS n FROM drill_attempts WHERE username = ? AND kind = 'safe' AND at >= ?`, hw.student, hw.created_at).n,
  },
  convert: {
    label: (hw) => `Win ${hw.goal === 1 ? 'one' : hw.goal} of your won positions`, href: () => '#/play?convert=1',
    done: (store, hw) => store.get(`SELECT COUNT(*) AS n FROM conversions WHERE username = ? AND result = 'win' AND at >= ?`, hw.student, hw.created_at).n,
  },
  puzzles: {
    label: (hw) => `${plural(hw.goal, 'puzzle')}${hw.ref ? ` (${hw.ref.replace(/-/g, ' ')})` : ''} from your games`,
    href: (hw) => (hw.ref ? `#/train?tag=${encodeURIComponent(hw.ref)}` : '#/train'),
    done: (store, hw) => store.get(`SELECT COUNT(*) AS n FROM attempts a JOIN puzzles p ON p.id = a.puzzle_id JOIN games g ON g.id = p.game_id
        WHERE g.username = ? AND a.at >= ? ${hw.ref ? 'AND EXISTS (SELECT 1 FROM json_each(p.tags) t WHERE t.value = ?)' : ''}`,
      ...[hw.student, hw.created_at, ...(hw.ref ? [hw.ref] : [])]).n,
  },
  line: {
    label: (hw) => `Practise ${lessonTitle(hw.ref)}`, href: (hw) => `#/learn/${OPENINGS.some((o) => o.id === hw.ref) ? 'line' : 'pos'}/${hw.ref}`,
    done: (store, hw) => store.get(`SELECT COUNT(*) AS n FROM activity WHERE username = ? AND kind = 'lesson' AND ref = ? AND at >= ?`, hw.student, hw.ref, hw.created_at).n,
  },
  principles: {
    label: () => 'Play the opening principles game', href: () => '#/learn/principles',
    done: (store, hw) => store.get(`SELECT COUNT(*) AS n FROM activity WHERE username = ? AND kind = 'principles' AND at >= ?`, hw.student, hw.created_at).n,
  },
  play: {
    label: (hw) => `Play ${plural(hw.goal, 'game')} with your clock in Play`, href: () => '#/play?clock=usual',
    done: (store, hw) => store.get(`SELECT COUNT(*) AS n FROM activity WHERE username = ? AND kind = 'play' AND at >= ?`, hw.student, hw.created_at).n,
  },
  review: {
    label: () => 'Find the mistakes in your last game yourself', href: () => '#/',
    done: (store, hw) => store.get(`SELECT COUNT(*) AS n FROM activity WHERE username = ? AND kind = 'review' AND at >= ?`, hw.student, hw.created_at).n,
  },
};

/** One homework item with its progress; marks it done the first time the goal is reached. */
export function withProgress(store, hw) {
  const kind = HOMEWORK[hw.kind];
  if (!kind) return null;
  const progress = Math.min(hw.goal, kind.done(store, hw));
  if (progress >= hw.goal && !hw.done_at) { store.markHomeworkDone(hw.id); hw = { ...hw, done_at: Date.now() }; }
  return { ...hw, label: kind.label(hw), href: kind.href(hw), progress, done: progress >= hw.goal };
}

/** Homework set for a student: open items first, then the last week's finished ones. */
export function studentHomework(store, student, now = Date.now()) {
  return store.homeworkFor(student).map((hw) => withProgress(store, hw)).filter(Boolean)
    .filter((hw) => !hw.done || hw.done_at >= now - 7 * 86_400_000)
    .sort((a, b) => a.done - b.done || b.created_at - a.created_at);
}

/** Students a coach may see: everyone else who allows it. */
export function students(store, coach) {
  return store.profiles().filter((p) => p.username !== coach && p.share_coach);
}

/** The coach's overview: one row per student. */
export function coachOverview(store, coach, now = Date.now()) {
  return students(store, coach).map((p) => {
    const u = p.username;
    const skills = skillReport(store, u);
    const hung = hungReport(store, u, { now: Math.floor(now / 1000), weeks: 2 });
    const last = store.get(`SELECT MAX(at) AS at FROM (SELECT at FROM activity WHERE username = ? UNION ALL SELECT at FROM public_attempts WHERE username = ?
      UNION ALL SELECT a.at FROM attempts a JOIN puzzles q ON q.id = a.puzzle_id JOIN games g ON g.id = q.game_id WHERE g.username = ?
      UNION ALL SELECT at FROM drill_attempts WHERE username = ?)`, u, u, u, u).at;
    const hw = store.homeworkBy(coach).filter((h) => h.student === u).map((h) => withProgress(store, h)).filter(Boolean);
    return {
      username: u,
      lastTrained: last ?? null,
      streak: streak(store, u, now).current,
      hung: { thisWeek: hung.thisWeek, lastWeek: hung.lastWeek },
      weakest: skills.skills.filter((s) => s.level != null).slice(0, 2).map((s) => ({ id: s.id, name: s.name, display: s.display, unit: s.unit })),
      homework: { open: hw.filter((h) => !h.done).length, done: hw.filter((h) => h.done).length },
    };
  });
}
