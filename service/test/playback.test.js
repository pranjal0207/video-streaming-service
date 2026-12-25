import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { canPlay, signedUrl, playbackUrl } from '../src/playback/playback.js';

let publicKey, privateKey;
before(() => ({ publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }))); // throwaway, never written to disk

const unb64 = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '=').replace(/~/g, '/'), 'base64');

// Test-side verifier: what CloudFront does, minus the network.
function verify(url, now) {
  const u = new URL(url);
  const policy = unb64(u.searchParams.get('Policy'));
  if (!createVerify('RSA-SHA1').update(policy).verify(publicKey, unb64(u.searchParams.get('Signature')))) return 'bad signature';
  const s = JSON.parse(policy).Statement[0];
  if (s.Resource !== `${u.origin}${u.pathname}`) return 'wrong resource';
  if (now / 1000 >= s.Condition.DateLessThan['AWS:EpochTime']) return 'expired';
  return 'ok';
}
const cfg = () => ({ domain: 'cdn.example.test', keyPairId: 'KTEST', privateKey });
const video = { videoId: 'v1', userId: 'u1', status: 'active', visibility: 'public' };
const T0 = 1_700_000_000_000;

test('signature verifies and policy carries resource and a 60 s expiry', () => {
  const url = signedUrl({ ...cfg(), path: 'u1/v1/video', now: T0 });
  const u = new URL(url);
  assert.equal(u.searchParams.get('Key-Pair-Id'), 'KTEST');
  const st = JSON.parse(unb64(u.searchParams.get('Policy'))).Statement[0];
  assert.equal(st.Resource, 'https://cdn.example.test/u1/v1/video');
  assert.equal(st.Condition.DateLessThan['AWS:EpochTime'], T0 / 1000 + 60);
  assert.equal(verify(url, T0 + 1000), 'ok');
});

test('expired URL is rejected; so is a tampered policy', () => {
  const url = signedUrl({ ...cfg(), path: 'u1/v1/video', now: T0 });
  assert.equal(verify(url, T0 + 61_000), 'expired');
  const tampered = url.replace(/Policy=[^&]+/, 'Policy=' + encodeURIComponent(Buffer.from('{"Statement":[]}').toString('base64')));
  assert.equal(verify(tampered, T0), 'bad signature');
});

test('canPlay gates issue: takedown, ban, private video', () => {
  assert.equal(canPlay({ id: 'u2' }, video), true);
  assert.equal(canPlay({ id: 'u2' }, { ...video, status: 'taken_down' }), false);
  assert.equal(canPlay({ id: 'u2', banned: true }, video), false);
  assert.equal(canPlay({ id: 'u2' }, { ...video, visibility: 'private' }), false);
  assert.equal(canPlay({ id: 'u1' }, { ...video, visibility: 'private' }), true);
});

test('takedown takes effect within one expiry window', () => {
  const user = { id: 'u2' };
  const before = playbackUrl(user, video, { ...cfg(), now: T0 });
  assert.equal(verify(before, T0 + 59_000), 'ok'); // already-issued URL still works until it expires...
  assert.equal(verify(before, T0 + 60_000), 'expired'); // ...and no later than 60 s
  assert.equal(playbackUrl(user, { ...video, status: 'taken_down' }, { ...cfg(), now: T0 + 1 }), null); // no new URL
});
