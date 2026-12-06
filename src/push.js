// Web Push with no extra dependencies: VAPID (RFC 8292) to identify this server to the browser's push
// service, and aes128gcm payload encryption (RFC 8291) so only the subscribed device can read a message.
import { createCipheriv, createECDH, createHmac, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

// Push services may contact this if something goes wrong; it names the project, not a person.
const SUBJECT = 'https://github.com/d1Cap1024/Chess-GrandMaster';

// Only real push services: a subscription is just a URL, and GM shouldn't POST to anything else.
const PUSH_HOSTS = ['fcm.googleapis.com', 'android.googleapis.com', '.push.services.mozilla.com', '.push.apple.com', '.notify.windows.com'];
export function isPushEndpoint(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && PUSH_HOSTS.some((h) => (h.startsWith('.') ? u.hostname.endsWith(h) : u.hostname === h));
  } catch { return false; }
}

const b64u = (buf) => Buffer.from(buf).toString('base64url');
const fromB64u = (s) => Buffer.from(String(s), 'base64url');

/** This server's VAPID key pair, created on first use and kept in the database. */
export function vapidKeys(store) {
  let publicKey = store.getSetting('vapid_public');
  let privateKey = store.getSetting('vapid_private');
  if (!publicKey || !privateKey) {
    const pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const jwk = pair.publicKey.export({ format: 'jwk' });
    publicKey = b64u(Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)]));
    privateKey = pair.privateKey.export({ format: 'pem', type: 'pkcs8' });
    store.setSetting('vapid_public', publicKey);
    store.setSetting('vapid_private', privateKey);
  }
  return { publicKey, privateKey };
}

/** HKDF-SHA256 for outputs of at most 32 bytes (one expand round). */
function hkdf(salt, ikm, info, length) {
  const prk = createHmac('sha256', salt).update(ikm).digest();
  return createHmac('sha256', prk).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, length);
}

/**
 * Encrypt `payload` for a subscription's keys ({ p256dh, auth }, base64url) as one aes128gcm record.
 * `salt` and `ecdh` (the sender's key pair) are only passed by tests.
 */
export function encrypt(payload, { p256dh, auth }, { salt = randomBytes(16), ecdh = null } = {}) {
  const uaPublic = fromB64u(p256dh);
  const local = ecdh ?? createECDH('prime256v1');
  if (!ecdh) local.generateKeys();
  const asPublic = local.getPublicKey();
  const shared = local.computeSecret(uaPublic);
  const ikm = hkdf(fromB64u(auth), shared, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const key = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const cipher = createCipheriv('aes-128-gcm', key, nonce);
  // 0x02 marks the last (and only) record; no padding
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(21);
  salt.copy(header, 0);
  header.writeUInt32BE(4096, 16);
  header[20] = asPublic.length;
  return Buffer.concat([header, asPublic, body]);
}

/** The Authorization header: a short-lived ES256 token for the push service at `endpoint`. */
export function vapidHeader(endpoint, { publicKey, privateKey }, now = Date.now()) {
  const enc = (o) => b64u(JSON.stringify(o));
  const unsigned = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: SUBJECT })}`;
  const signature = sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${unsigned}.${b64u(signature)}, k=${publicKey}`;
}

/** Send one notification ({ title, body, url, tag }). Resolves to the push service's HTTP status. */
export async function sendPush(sub, message, keys) {
  if (!isPushEndpoint(sub.endpoint)) return 400;
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: '43200', // a reminder that arrives the next day is useless
      Urgency: 'normal',
      Authorization: vapidHeader(sub.endpoint, keys),
    },
    body: encrypt(JSON.stringify(message), sub),
    signal: AbortSignal.timeout(15_000),
  });
  return res.status;
}
