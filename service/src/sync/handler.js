// Lambda for S3 ObjectCreated events. Keys look like `userId/videoId/video` or `userId/videoId/thumbnail`,
// with or without an extension (stream-craft-server writes none).
// Order safety: the version is S3's per-key `sequencer` (hex, grows with each write to the same key),
// right-padded so string comparison is numeric comparison, as the S3 docs describe.
import { DynamoTable } from './dynamoTable.js';

const pad = (s) => s.toUpperCase().padEnd(32, '0');

export const makeHandler = (getTable) => async (event) => {
  const table = await getTable();
  const results = [];
  for (const r of event.Records ?? []) {
    const key = decodeURIComponent(r.s3.object.key.replace(/\+/g, ' '));
    const [userId, videoId, asset] = key.split('/');
    if (!userId || !videoId || !asset) { results.push({ key, written: false, reason: 'unexpected key' }); continue; }
    const name = asset.split('.')[0];
    if (name !== 'video' && name !== 'thumbnail') {
      console.warn(`sync: unknown asset, not stored: ${key}`); // S3 invokes async: the return value is dropped
      results.push({ key, written: false, reason: 'unknown asset' });
      continue;
    }
    const field = `${name}Key`;
    const written = await table.setIfNewer(videoId, field, key, pad(r.s3.object.sequencer));
    results.push({ key, written });
  }
  return results;
};

let table; // reused across warm invocations
export const handler = makeHandler(() => (table ??= new DynamoTable({ tableName: process.env.VIDEOS_TABLE })));
