import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryQueue } from '../src/upload/queue.js';
import { enqueueUploadReceived, runOnce } from '../src/upload/worker.js';

const setup = (handle) => {
  let t = 0;
  const queue = new InMemoryQueue({ visibilityMs: 1000, now: () => t });
  const dlq = new InMemoryQueue({ now: () => t });
  const seen = new Set(), effects = [];
  const done = { has: async (id) => seen.has(id), add: async (id) => void seen.add(id) };
  const deps = { queue, dlq, done, maxReceives: 3, handle: handle ?? (async (j) => void effects.push(j.videoId)) };
  return { queue, dlq, deps, effects, tick: (ms) => (t += ms) };
};
const job = { videoId: 'v1', userId: 'u1', key: 'u1/v1/video' };

test('success: processed and deleted', async () => {
  const s = setup();
  await enqueueUploadReceived(s.queue, job);
  assert.equal(await runOnce(s.deps), 'ok');
  assert.deepEqual(s.effects, ['v1']);
  assert.equal(await runOnce(s.deps), 'empty');
});

test('duplicate delivery of the same videoId is processed once', async () => {
  const s = setup();
  await enqueueUploadReceived(s.queue, job);
  await enqueueUploadReceived(s.queue, job);
  assert.equal(await runOnce(s.deps), 'ok');
  assert.equal(await runOnce(s.deps), 'duplicate');
  assert.deepEqual(s.effects, ['v1']);
});

test('crash before delete: redelivered after the visibility timeout, effect still once', async () => {
  const s = setup();
  await enqueueUploadReceived(s.queue, job);
  const realDelete = s.queue.delete.bind(s.queue);
  s.queue.delete = async () => { throw new Error('process died'); };
  assert.equal(await runOnce(s.deps), 'failed');
  assert.equal(await runOnce(s.deps), 'empty'); // still invisible
  s.queue.delete = realDelete;
  s.tick(1001);
  assert.equal(await runOnce(s.deps), 'duplicate'); // redelivered, skipped, now deleted
  assert.deepEqual(s.effects, ['v1']);
  assert.equal(await runOnce(s.deps), 'empty');
});

test('poison message reaches the DLQ after 3 tries', async () => {
  let calls = 0;
  const s = setup(async () => { calls++; throw new Error('bad'); });
  await enqueueUploadReceived(s.queue, job);
  for (let i = 0; i < 3; i++) { assert.equal(await runOnce(s.deps), 'failed'); s.tick(1001); }
  assert.equal(await runOnce(s.deps), 'dead');
  assert.equal(calls, 3);
  assert.equal(s.queue.msgs.length, 0);
  assert.equal(JSON.parse(s.dlq.msgs[0].body).videoId, 'v1');
});

test('a swallowed error is logged with the receive count', async (ctx) => {
  ctx.mock.method(console, 'error', () => {});
  const boom = new Error('boom');
  const s = setup(async () => { throw boom; });
  await enqueueUploadReceived(s.queue, job);
  assert.equal(await runOnce(s.deps), 'failed');
  assert.deepEqual(console.error.mock.calls[0]?.arguments, ['upload job failed (receive 1)', boom]);
});
