import { test } from 'node:test';
import assert from 'node:assert/strict';
import { InMemoryBroker } from '../src/alerts/broker.js';
import { InMemoryAlertStore, alertHandler, publishEngagement, TOPIC } from '../src/alerts/alerts.js';

const owners = { v1: 'creator1', v2: 'creator2' };
const setup = () => {
  const broker = new InMemoryBroker(), store = new InMemoryAlertStore();
  const handler = alertHandler({ store, creatorOf: async (v) => owners[v] });
  return { broker, store, run: () => broker.consume(TOPIC, 'alerts', handler) };
};
const e = (id, videoId, type = 'like') => ({ id, type, videoId, actorId: 'fan' });

test('events for one key stay in order', async () => {
  const { broker } = setup();
  for (let i = 0; i < 5; i++) await publishEngagement(broker, e(`a${i}`, 'v1'));
  await publishEngagement(broker, e('b0', 'v2'));
  const seen = [];
  await broker.consume(TOPIC, 'g', async ({ value }) => void seen.push(value.id));
  assert.deepEqual(seen.filter((x) => x.startsWith('a')), ['a0', 'a1', 'a2', 'a3', 'a4']);
  assert.equal(seen.length, 6);
});

test('duplicate delivery yields one alert for the creator', async () => {
  const { broker, store, run } = setup();
  await publishEngagement(broker, e('x1', 'v1', 'comment'));
  await publishEngagement(broker, e('x1', 'v1', 'comment')); // producer retry
  await run();
  assert.equal(store.alerts.size, 1);
  assert.equal(store.alerts.get('x1').creatorId, 'creator1');
});

test('crash after storing the alert but before commit: replay gives no second alert', async () => {
  const { broker, store, run } = setup();
  await publishEngagement(broker, e('x1', 'v1'));
  broker.crashBeforeCommit = true;
  await assert.rejects(run(), /crash before commit/);
  assert.equal(store.alerts.size, 1);
  assert.equal(broker.committed.size, 0); // offset not advanced
  await run(); // restart: same message delivered again
  assert.equal(store.alerts.size, 1);
  assert.ok([...broker.committed.values()].includes(1));
});

test('a failing handler does not commit, so the message is retried', async () => {
  const { broker } = setup();
  await publishEngagement(broker, e('x1', 'v1'));
  await assert.rejects(broker.consume(TOPIC, 'g', async () => { throw new Error('db down'); }));
  const seen = [];
  await broker.consume(TOPIC, 'g', async ({ value }) => void seen.push(value.id));
  assert.deepEqual(seen, ['x1']);
});
