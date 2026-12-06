import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDb } from '../src/db.js';

const FIELDS = ['whiteElo', 'blackElo', 'userColor', 'userElo', 'result', 'resultDetail', 'timeClass', 'timeControl',
  'baseSeconds', 'increment', 'eco', 'opening', 'openingFamily'];
const game = (id, username) => ({
  ...Object.fromEntries(FIELDS.map((f) => [f, null])),
  id, username, url: `https://x/${id}`, pgn: '', white: 'a', black: 'b', endTime: 1, rated: 1,
});

test('a single-player database becomes that player\'s profile, lessons included', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'gm-')), 'old.sqlite');
  const old = new DatabaseSync(path);
  old.exec(`CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT);
    INSERT INTO settings VALUES ('username', 'me');
    CREATE TABLE lessons (id TEXT PRIMARY KEY, due_at INT, interval_days REAL DEFAULT 0, ease REAL DEFAULT 2.5,
      reps INT DEFAULT 0, lapses INT DEFAULT 0, last_result TEXT, best INT, completed_at INT);
    INSERT INTO lessons (id, last_result) VALUES ('w-italian', 'pass');`);
  old.close();
  const store = openDb(path);
  assert.deepEqual(store.profiles().map((p) => p.username), ['me']);
  assert.equal(store.lessonProgress('me')['w-italian'].last_result, 'pass');
  assert.deepEqual(store.lessonProgress('friend'), {});
  openDb(path); // migrating twice is harmless
});

test('players keep separate lessons and their own copy of a game they played together', () => {
  const store = openDb(':memory:');
  store.addProfile('me'); store.addProfile('friend');
  store.saveLesson('me', 'w-italian', { result: 'learned', schedule: { dueAt: 1, intervalDays: 0, ease: 2.5, reps: 0, lapses: 0 } });
  assert.ok(store.lessonProgress('me')['w-italian']);
  assert.equal(store.lessonProgress('friend')['w-italian'], undefined);
  assert.equal(store.insertGames([game('g1', 'me')]), 1);
  assert.equal(store.insertGames([game('g1', 'friend')]), 1);
  assert.equal(store.insertGames([game('g1', 'friend')]), 0);
  assert.deepEqual(store.profiles().map((p) => [p.username, p.games]), [['me', 1], ['friend', 1]]);
});
