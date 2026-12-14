import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDecipheriv, createECDH, createHmac, createPublicKey, verify, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Chess } from 'chess.js';
import { openDb } from '../src/db.js';
import { normalizeGame } from '../src/games.js';
import { streak, todayCounts, lastGame, nextLine, rivals, todayReport, firstTraining } from '../src/today.js';
import { encrypt, vapidKeys, vapidHeader, isPushEndpoint } from '../src/push.js';
import { dailyBackup, gamesPgn, puzzlesPgn } from '../src/backup.js';
import { foolsMate } from './fixtures.js';
import { knownPositions, positionKey } from '../src/sparring.js';

const at = (d, h = 15) => new Date(2026, 11, d, h, 0).getTime(); // local time, December 2026
const NOW = at(10);

/** A store with Fool's mate analysed by hand: 2.g4 is a blunder made with 15 seconds left. */
function analysedStore() {
  const store = openDb(':memory:');
  store.addProfile('tester');
  const game = normalizeGame(foolsMate, 'tester');
  store.insertGames([game]);
  const move = (ply, san, uci, extra) => ({
    ply, color: ply % 2 ? 'b' : 'w', isUser: ply % 2 === 0, san, uci, fenBefore: 'x', evalBefore: 0, evalAfter: 0,
    bestUci: null, bestSan: null, pv: [], winBefore: 50, winAfter: 50, winDrop: 0, accuracy: 90,
    classification: 'good', phase: 'opening', clock: 180, clockBucket: 'comfortable', ...extra,
  });
  store.saveAnalysis(game.id, {
    userAccuracy: 40, oppAccuracy: 95,
    moves: [
      move(0, 'f3', 'f2f3', { classification: 'mistake', winDrop: 12, bestSan: 'e4' }),
      move(1, 'e5', 'e7e5'),
      move(2, 'g4', 'g2g4', { classification: 'blunder', winDrop: 45, bestSan: 'e4', clock: 15, clockBucket: 'time-trouble' }),
      move(3, 'Qh4#', 'd8h4'),
    ],
    puzzles: [{
      gameId: game.id, ply: 2, fen: 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2', color: 'w',
      playedSan: 'g4', playedUci: 'g2g4', solutions: ['e2e4'], bestLine: { uci: ['e2e4', 'd8h4'], san: ['e4', 'Qh4'] },
      refutation: { uci: ['d8h4'], san: ['Qh4#'] }, winBefore: 45, winAfterPlayed: 0, winAfterBest: 45,
      classification: 'blunder', phase: 'opening', clockBucket: 'time-trouble', tags: ['allowed-mate'],
    }],
  });
  return { store, game };
}

test('streaks count days in a row, and stay alive until today ends', () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  for (const d of [1, 2, 3, 4, 8, 9]) store.logActivity('a', 'lesson', at(d));
  let s = streak(store, 'a', NOW); // nothing yet today: the run through yesterday still counts
  assert.deepEqual([s.current, s.best, s.today], [2, 4, false]);
  assert.equal(s.recent.length, 14);
  assert.equal(s.recent[13].day, '2026-12-10');
  assert.equal(s.recent[12].active, true);
  store.logActivity('a', 'play', at(10, 9));
  s = streak(store, 'a', NOW);
  assert.deepEqual([s.current, s.today], [3, true]);
  assert.equal(streak(store, 'a', at(12)).current, 0); // missed a whole day
  assert.equal(firstTraining(store, 'a'), at(1));
});

test('today counts puzzles, timed ones and lessons since midnight', () => {
  const { store } = analysedStore();
  // A new puzzle is due from when it was made (the real clock), not from the test's fixed NOW, so ask for it
  // without a date: nextPuzzle({ now: NOW }) finds nothing once the real date is past NOW.
  const p = store.nextPuzzle('tester');
  const sched = { dueAt: NOW, intervalDays: 0, ease: 2.5, reps: 1, lapses: 0 };
  store.recordAttempt(p.id, { correct: true, schedule: sched, mode: 'clock', now: at(10, 8) });
  store.recordAttempt(p.id, { correct: false, schedule: sched, now: at(9) }); // yesterday
  store.replacePublicPuzzles([{ id: 'X1', fen: 'x', moves: 'e2e4', rating: 1000, themes: 'mateIn1 short', popularity: 90, url: null }]);
  store.recordPublicAttempt('tester', 'X1', { correct: true, schedule: sched, mode: 'timed', now: at(10, 9) });
  store.logActivity('tester', 'lesson', at(10, 10), 'w-italian');
  store.logActivity('tester', 'principles', at(10, 11));
  assert.deepEqual(todayCounts(store, 'tester', NOW), {
    puzzles: 2, solved: 2, timed: 2, lessons: 2, safe: 0, play: 0, convert: 0, principles: 1, prep: 0,
    // the own puzzle is tagged allowed-mate; the Lichess one trains mates (mateIn1 is a missed-mate theme)
    byTag: { 'allowed-mate': 1, 'missed-mate': 1 }, byTheme: { mateIn1: 1, short: 1 }, byLesson: { 'w-italian': 1 },
  });
});

test('a focus on one kind of puzzle counts only those, and a lesson only itself', () => {
  const { store } = analysedStore();
  const sched = { dueAt: NOW, intervalDays: 0, ease: 2.5, reps: 1, lapses: 0 };
  const p = store.nextPuzzle('tester');
  for (let i = 0; i < 5; i++) store.recordAttempt(p.id, { correct: true, schedule: sched, now: at(10, 8) });
  store.logActivity('tester', 'lesson', at(10, 9), 'w-london');
  const done = todayCounts(store, 'tester', NOW);
  assert.equal(done.puzzles, 5);
  assert.equal(done.byTag['missed-capture'] ?? 0, 0); // five puzzles, none of them missed captures
  assert.equal(done.principles, 0); // a line drill is not the opening principles game
  assert.equal(done.byLesson['w-italian'] ?? 0, 0);
});

test('the last game shows its biggest errors, linked to their puzzles', () => {
  const { store, game } = analysedStore();
  const g = lastGame(store, 'tester');
  assert.equal(g.id, game.id);
  assert.equal(g.opponent, 'Opponent');
  assert.deepEqual(g.moments.map((m) => [m.ply, m.san, m.classification, m.puzzleId != null]), [[0, 'f3', 'mistake', false], [2, 'g4', 'blunder', true]]);
  assert.deepEqual([g.puzzles, g.puzzlesTried], [1, 0]);
  assert.equal(lastGame(store, 'nobody'), null);
});

test('puzzle filters: one game, and the time-trouble drill with the clock you had', () => {
  const { store, game } = analysedStore();
  const p = store.nextPuzzle('tester', { filter: { game: game.id } });
  assert.equal(p.ply, 2);
  assert.equal(store.nextPuzzle('tester', { filter: { game: 'other' } }), null);
  const d = store.nextPuzzle('tester', { filter: { drill: 'clock' } });
  assert.equal(d.clock_bucket, 'time-trouble');
  assert.equal(d.clock_before, 182); // 3:00 after 1.f3, plus the 2-second increment
  assert.equal(d.increment, 2);
});

test('the next opening line is an overdue review first, else a new line at your level', () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  assert.deepEqual(nextLine(store, 'a', 600, NOW), { id: 'w-italian', title: 'Italian Game', review: false, dueCount: 0 });
  assert.equal(nextLine(store, 'a', 1500, NOW).id, 'w-ruy-closed');
  store.saveLesson('a', 'w-italian', { result: 'pass', schedule: { dueAt: NOW - 1000, intervalDays: 1, ease: 2.5, reps: 1, lapses: 0 } });
  assert.deepEqual(nextLine(store, 'a', 1500, NOW), { id: 'w-italian', title: 'Italian Game', review: true, dueCount: 1 });
});

test('the weekly comparison leaves out players who opted out', () => {
  const store = openDb(':memory:');
  for (const u of ['a', 'b', 'c']) store.addProfile(u);
  const sched = { dueAt: NOW, intervalDays: 0, ease: 2.5, reps: 1, lapses: 0 };
  store.recordPublicAttempt('b', 'X1', { correct: true, schedule: sched, now: at(9) });
  store.recordPublicAttempt('b', 'X2', { correct: true, schedule: sched, now: at(10, 9) });
  store.recordPublicAttempt('a', 'X1', { correct: true, schedule: sched, now: at(10, 9) });
  store.recordPublicAttempt('a', 'X3', { correct: true, schedule: sched, now: at(1) }); // more than a week ago
  store.setShareStats('c', false);
  const r = rivals(store, NOW);
  assert.deepEqual(r.map((x) => [x.username, x.solved, x.days, x.streak]), [['b', 2, 2, 2], ['a', 1, 1, 1]]);
  store.setShareStats('b', false);
  assert.equal(todayReport(store, 'a', { now: NOW }).rivals, null); // nobody to compare with
});

test('Lichess theme practice serves only that theme, at any rating if it must', () => {
  const store = openDb(':memory:');
  store.addProfile('a');
  const fen = 'r6k/pp2r2p/4Rp1Q/3p4/8/1N1P2R1/PqP2bPP/7K b - - 0 24';
  store.replacePublicPuzzles([
    { id: 'F', fen, moves: 'f2g3 e6e7', rating: 1000, themes: 'fork short', popularity: 90, url: 'u' },
    { id: 'P', fen, moves: 'f2g3 e6e7', rating: 2400, themes: 'pin long', popularity: 90, url: 'u' },
  ]);
  assert.equal(store.nextPublic('a', { rating: 1000, themes: ['pin'], strict: true }).id, 'P');
  assert.equal(store.nextPublic('a', { rating: 1000, themes: ['skewer'], strict: true }), null);
  assert.equal(store.nextPublic('a', { rating: 1000, themes: ['skewer'] }).id, 'F'); // not strict: anything near your rating
});

/** Decrypt an aes128gcm push message as the browser would (RFC 8291), to check `encrypt`. */
function browserDecrypt(message, ua, authSecret) {
  const salt = message.subarray(0, 16);
  const idlen = message[20];
  const asPublic = message.subarray(21, 21 + idlen);
  const hmac = (k, d) => createHmac('sha256', k).update(d).digest();
  const shared = ua.computeSecret(asPublic);
  const ikm = hmac(hmac(authSecret, shared), Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const key = hmac(prk, Buffer.from('Content-Encoding: aes128gcm\0\x01')).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from('Content-Encoding: nonce\0\x01')).subarray(0, 12);
  const body = message.subarray(21 + idlen);
  const d = createDecipheriv('aes-128-gcm', key, nonce);
  d.setAuthTag(body.subarray(-16));
  const plain = Buffer.concat([d.update(body.subarray(0, -16)), d.final()]);
  assert.equal(plain.at(-1), 2); // last-record delimiter
  return plain.subarray(0, -1).toString();
}

test('push messages decrypt on the receiving device', () => {
  const ua = createECDH('prime256v1');
  ua.generateKeys();
  const auth = randomBytes(16);
  const msg = encrypt('{"title":"hi"}', { p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url') });
  assert.equal(msg.readUInt32BE(16), 4096);
  assert.equal(browserDecrypt(msg, ua, auth), '{"title":"hi"}');
});

test('VAPID tokens are signed with the stored key and name the push service', () => {
  const store = openDb(':memory:');
  const keys = vapidKeys(store);
  assert.deepEqual(vapidKeys(store), keys); // kept, not regenerated
  const header = vapidHeader('https://fcm.googleapis.com/fcm/send/abc', keys, 1_800_000_000_000);
  const [, token, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, keys.publicKey);
  const [h, c, sig] = token.split('.');
  const claims = JSON.parse(Buffer.from(c, 'base64url'));
  assert.equal(claims.aud, 'https://fcm.googleapis.com');
  assert.equal(claims.exp, 1_800_000_000 + 12 * 3600);
  const raw = Buffer.from(keys.publicKey, 'base64url');
  const pub = createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } });
  assert.ok(verify('sha256', Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
});

test('push only goes to real push services', () => {
  assert.ok(isPushEndpoint('https://fcm.googleapis.com/fcm/send/x'));
  assert.ok(isPushEndpoint('https://web.push.apple.com/abc'));
  assert.ok(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/x'));
  assert.ok(!isPushEndpoint('http://fcm.googleapis.com/x'));
  assert.ok(!isPushEndpoint('https://192.168.1.1/x'));
  assert.ok(!isPushEndpoint('https://evil.example/push.apple.com'));
  assert.ok(!isPushEndpoint('not a url'));
});

test('daily backups: one per day, only the newest kept', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gm-test-'));
  try {
    const store = openDb(join(dir, 'gm.sqlite'));
    store.addProfile('a');
    const backups = join(dir, 'backups');
    assert.ok(dailyBackup(store, backups, { keep: 2, now: at(1) }));
    assert.equal(dailyBackup(store, backups, { keep: 2, now: at(1, 20) }), null); // same day
    dailyBackup(store, backups, { keep: 2, now: at(2) });
    dailyBackup(store, backups, { keep: 2, now: at(3) });
    assert.deepEqual(readdirSync(backups), ['gm-2026-12-02.sqlite', 'gm-2026-12-03.sqlite']);
    assert.ok(openDb(join(backups, 'gm-2026-12-03.sqlite')).hasProfile('a'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('games and puzzles export as PGN other chess programs can read', () => {
  const { store } = analysedStore();
  assert.match(gamesPgn(store, 'tester'), /Qh4#/);
  const pgn = puzzlesPgn(store, 'tester');
  const chess = new Chess();
  chess.loadPgn(pgn);
  assert.equal(chess.getHeaders().FEN, 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2');
  assert.deepEqual(chess.history(), ['e4', 'Qh4+']);
  assert.match(pgn, /In the game g4 was played/);
});

test('knownPositions finds your blunder positions in the real database, and only yours', () => {
  const { store } = analysedStore();
  const fen = 'rnbqkbnr/pppp1ppp/8/4p3/8/5P2/PPPPP1PP/RNBQKBNR w KQkq - 0 2';
  const known = knownPositions(store, 'tester');
  assert.equal(known.length, 1);
  assert.equal(known[0].fenKey, positionKey(fen));
  assert.equal(known[0].played_san, 'g4');
  store.addProfile('someone');
  assert.deepEqual(knownPositions(store, 'someone'), []);
});
