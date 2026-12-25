import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryTable } from '../src/sync/table.js';
import { makeHandler } from '../src/sync/handler.js';

const ev = (key, sequencer) => ({ Records: [{ eventName: 'ObjectCreated:Put', s3: { object: { key, sequencer } } }] });
const make = () => { const t = new InMemoryTable(); return { t, h: makeHandler(async () => t) }; };

test('video and thumbnail events upsert separate fields on one item', async () => {
  const { t, h } = make();
  await h(ev('u1/v1/video', '0055AED6DCD90281E5'));
  await h(ev('u1/v1/thumbnail.png', '0055AED6DCD90281E6'));
  const item = t.items.get('v1');
  assert.equal(item.videoKey, 'u1/v1/video');
  assert.equal(item.thumbnailKey, 'u1/v1/thumbnail.png');
});

test('redelivery of the same event is a no-op', async () => {
  const { h } = make();
  assert.deepEqual(await h(ev('u1/v1/video', '0055AED6DCD90281E5')), [{ key: 'u1/v1/video', written: true }]);
  assert.deepEqual(await h(ev('u1/v1/video', '0055AED6DCD90281E5')), [{ key: 'u1/v1/video', written: false }]);
});

test('an older event does not overwrite a newer one (re-upload to same key arrives late)', async () => {
  const { t, h } = make();
  await h(ev('u1/v1/video', '0055AED6DCD90281FF')); // newer
  const r = await h(ev('u1/v1/video', '0055AED6DCD90281E5')); // older, late
  assert.equal(r[0].written, false);
  assert.equal(t.items.get('v1').videoKeyVersion.startsWith('0055AED6DCD90281FF'), true);
});

test('sequencers of different length compare numerically after padding', async () => {
  const { h } = make();
  await h(ev('u1/v1/video', '0055AED6DCD90281E5'));
  assert.equal((await h(ev('u1/v1/video', '0055AED6DCD90281E5A')))[0].written, true);
});

test('URL-encoded keys are decoded; malformed keys are skipped', async () => {
  const { t, h } = make();
  await h(ev('u1/v%201/video', '01'));
  assert.ok(t.items.has('v 1'));
  assert.equal((await h(ev('junk', '02')))[0].written, false);
});
