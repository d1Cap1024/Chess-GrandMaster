import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recommend, biggestLeak } from '../src/insights.js';
import { weeklyStory } from '../src/habits.js';

const base = { games: { analyzed: 0 }, byPhase: [], byClock: [], tags: [], openings: [] };

test('losing on time is flagged even before any analysis', () => {
  const recs = recommend({ ...base, endings: [{ key: 'timeout', n: 6 }, { key: 'resigned', n: 4 }], timeUse: [{ key: 'opening', seconds: 21.4 }] });
  assert.equal(recs[0].kind, 'timeouts');
  assert.equal(recs[0].title, '60% of your losses are on time');
  assert.match(recs[0].detail, /21s per opening move/);
  assert.equal(recs[0].link.href, '#/play?clock=usual');
});

test('no time advice when few losses are on time', () => {
  const recs = recommend({ ...base, endings: [{ key: 'timeout', n: 1 }, { key: 'checkmated', n: 9 }] });
  assert.equal(recs.length, 0);
});

test('the losses-on-time advice uses the same window as the skills when given', () => {
  const recs = recommend({ ...base, endings: [{ key: 'timeout', n: 1 }, { key: 'checkmated', n: 9 }], clock: { losses: 13, timeouts: 7, window: 'your last 20 games' } });
  assert.equal(recs[0].title, '54% of your losses are on time');
  assert.match(recs[0].detail, /^7 of 13 losses in your last 20 games/);
});

test('the biggest leak: the weakest skill with one action, and advice that repeats it is dropped', () => {
  const skills = {
    focus: ['clock', 'safety'],
    skills: [{ id: 'safety', name: 'Keeping your pieces safe' }, { id: 'clock', name: 'Using your clock', display: '54%', unit: 'of your losses on time',
      window: 'your last 20 games', record: { timeouts: 7, losses: 13, games: 20 }, target: { display: '15%', band: 'under 800' },
      advice: 'Quick opening moves.', train: [{ label: 'A game with your clock', href: '#/play?clock=usual' }] }],
  };
  const recs = [{ kind: 'timeouts', key: 'timeout', title: 'On time' }, { kind: 'tag', key: 'missed-capture', title: 'Captures' }];
  const { leak, others } = biggestLeak(skills, recs);
  assert.deepEqual([leak.title, leak.record.timeouts, leak.action.href], ['Using your clock', 7, '#/play?clock=usual']);
  assert.deepEqual(others.map((r) => r.title), ['Captures']);
  // no skills measured yet: the strongest advice leads instead
  const fallback = biggestLeak({ focus: [], skills: [] }, [{ kind: 'phase', title: 'Endgames', train: { phase: 'endgame' } }]);
  assert.deepEqual([fallback.leak.title, fallback.leak.action.href, fallback.others.length], ['Endgames', '#/train?phase=endgame', 0]);
  assert.equal(biggestLeak(null, []).leak, null);
});

test('the weekly story tells only real changes, biggest first', () => {
  const game = (o = {}) => ({ hungPieces: [], missedCaptures: 0, blunders: 0, missedMates: 0, lost: false, lostOnTime: false, ...o });
  const now = [game({ hungPieces: ['queen'] }), game(), game(), game({ missedCaptures: 2 })];
  const before = [game({ hungPieces: ['queen', 'queen'] }), game({ hungPieces: ['queen'] }), game({ hungPieces: ['queen'] }), game({ missedCaptures: 2 })];
  const story = weeklyStory(now, before);
  assert.deepEqual(story, [{ id: 'hung-queen', text: 'You left your queen hanging 1× this week, down from 4×', better: true }]); // captures didn't change
  // per game: more games this week aren't "more hanging"
  const busy = weeklyStory([...now, ...now], before);
  assert.match(busy[0].text, /1×|2× this week \(8 games\), down from 4× in 4 games/);
  // two games are not a week
  assert.deepEqual(weeklyStory(now.slice(0, 2), before), []);
  // the last games against the ones before, when the week is quiet
  assert.match(weeklyStory(before, now, { by: 'games' })[0].text, /in your last 4 games, up from 1× in the 4 before/);
  const timeouts = weeklyStory(
    [game({ lost: true, lostOnTime: true }), game({ lost: true, lostOnTime: true }), game({ lost: true, lostOnTime: true })],
    [game({ lost: true }), game({ lost: true }), game({ lost: true })]);
  assert.equal(timeouts[0].text, 'Losses on time: 3 of 3 losses this week, against 0 of 3 last week');
  assert.equal(timeouts[0].better, false);
});
