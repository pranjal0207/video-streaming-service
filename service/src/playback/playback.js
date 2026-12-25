// CloudFront signed URL with a CUSTOM policy, signed with Node crypto (CloudFront requires RSA-SHA1).
// Revocation model: the URL cannot be revoked once issued, so it is short-lived (default 60 s) and
// canPlay() is checked at every issue. A takedown therefore bites within one expiry window.
import { createSign } from 'node:crypto';

export const TTL_SECONDS = 60;

export function canPlay(user, video) {
  if (!user || !video || user.banned) return false;
  if (video.status !== 'active') return false; // takedown / deleted / still processing
  return video.visibility === 'public' || video.userId === user.id;
}

// CloudFront's url-safe base64: + -> -, = -> _, / -> ~
const cfB64 = (buf) => buf.toString('base64').replace(/\+/g, '-').replace(/=/g, '_').replace(/\//g, '~');

export function signedUrl({ domain, path, keyPairId, privateKey, now = Date.now(), ttlSeconds = TTL_SECONDS }) {
  const resource = `https://${domain}/${path}`;
  const policy = JSON.stringify({
    Statement: [{ Resource: resource, Condition: { DateLessThan: { 'AWS:EpochTime': Math.floor(now / 1000) + ttlSeconds } } }],
  });
  const signature = createSign('RSA-SHA1').update(policy).sign(privateKey);
  return `${resource}?Policy=${cfB64(Buffer.from(policy))}&Signature=${cfB64(signature)}&Key-Pair-Id=${keyPairId}`;
}

/** Returns a URL or null. Config from env (CLOUDFRONT_DOMAIN, CF_KEY_PAIR_ID, CF_PRIVATE_KEY) unless passed in. */
export function playbackUrl(user, video, cfg = {}) {
  if (!canPlay(user, video)) return null;
  return signedUrl({
    domain: process.env.CLOUDFRONT_DOMAIN, keyPairId: process.env.CF_KEY_PAIR_ID, privateKey: process.env.CF_PRIVATE_KEY,
    ...cfg, path: `${video.userId}/${video.videoId}/video`,
  });
}
