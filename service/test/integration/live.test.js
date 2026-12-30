// The adapters against real Kafka and an AWS emulator. Skipped unless both are given:
//   docker run -d -p 4566:4566 -e SERVICES=s3,sqs,dynamodb localstack/localstack:3.8
//   docker run -d -p 9092:9092 apache/kafka:3.8.0
//   AWS_ENDPOINT_URL=http://127.0.0.1:4566 KAFKA_BROKERS=localhost:9092 node --test test/integration/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { SQSClient, CreateQueueCommand, GetQueueAttributesCommand } from '@aws-sdk/client-sqs';
import { DynamoDBClient, CreateTableCommand } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb';
import { SqsQueue } from '../../src/upload/sqsQueue.js';
import { runOnce, enqueueUploadReceived } from '../../src/upload/worker.js';
import { DynamoDoneSet } from '../../src/upload/dynamoDoneSet.js';
import { DynamoTable } from '../../src/sync/dynamoTable.js';
import { makeHandler } from '../../src/sync/handler.js';
import { KafkaBroker } from '../../src/alerts/kafkaBroker.js';
import { DynamoAlertStore } from '../../src/alerts/dynamoAlertStore.js';
import { publishEngagement, alertHandler } from '../../src/alerts/alerts.js';

const { AWS_ENDPOINT_URL: endpoint, KAFKA_BROKERS } = process.env;
const skip = !(endpoint && KAFKA_BROKERS) && 'set AWS_ENDPOINT_URL and KAFKA_BROKERS';
Object.assign(process.env, { AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test', AWS_REGION: 'us-east-1' });
const run = randomUUID().slice(0, 8);

const sqs = () => new SQSClient({});
const makeQueue = async (name, attributes) => {
  const { QueueUrl } = await sqs().send(new CreateQueueCommand({ QueueName: `${name}-${run}`, Attributes: attributes }));
  return new SqsQueue({ queueUrl: QueueUrl });
};
const makeTable = async (name, key) => {
  const TableName = `${name}-${run}`;
  await new DynamoDBClient({}).send(new CreateTableCommand({
    TableName,
    KeySchema: [{ AttributeName: key, KeyType: 'HASH' }],
    AttributeDefinitions: [{ AttributeName: key, AttributeType: 'S' }],
    BillingMode: 'PAY_PER_REQUEST',
  }));
  return TableName;
};
const docs = () => DynamoDBDocumentClient.from(new DynamoDBClient({}));

test('SQS + DynamoDB: a job runs once, a poison job reaches the dead-letter queue', { skip, timeout: 90_000 }, async () => {
  const queue = await makeQueue('uploads', { VisibilityTimeout: '1' });
  const dlq = await makeQueue('uploads-dlq');
  const done = new DynamoDoneSet({ tableName: await makeTable('done', 'videoId') });
  const handled = [];
  const deps = { queue, dlq, done, handle: async (job) => handled.push(job.videoId) };

  await enqueueUploadReceived(queue, { videoId: 'v1', userId: 'u1', key: 'u1/v1/video' });
  assert.equal(await runOnce(deps), 'ok');
  await enqueueUploadReceived(queue, { videoId: 'v1', userId: 'u1', key: 'u1/v1/video' });
  assert.equal(await runOnce(deps), 'duplicate');
  assert.deepEqual(handled, ['v1']);

  await enqueueUploadReceived(queue, { videoId: 'poison', userId: 'u1', key: 'k' });
  const poison = { ...deps, handle: async () => { throw new Error('expected failure'); } };
  const results = [];
  while (results.at(-1) !== 'dead' && results.length < 8) {
    results.push(await runOnce(poison));
    await sleep(1200); // past the visibility timeout
  }
  assert.deepEqual(results.filter((r) => r !== 'empty'), ['failed', 'failed', 'failed', 'dead']);
  const { Attributes } = await sqs().send(new GetQueueAttributesCommand({ QueueUrl: dlq.queueUrl, AttributeNames: ['ApproximateNumberOfMessages'] }));
  assert.equal(Attributes.ApproximateNumberOfMessages, '1');
});

test('S3 events -> sync handler -> DynamoDB: redelivered and older events change nothing', { skip, timeout: 60_000 }, async () => {
  const bucket = `videos-${run}`;
  const events = await makeQueue('s3-events');
  const { Attributes } = await sqs().send(new GetQueueAttributesCommand({ QueueUrl: events.queueUrl, AttributeNames: ['QueueArn'] }));
  // The emulator accepts unsigned S3 calls, so no S3 SDK is needed here.
  const s3 = async (path, body) => {
    const res = await fetch(`${endpoint}/${bucket}${path}`, { method: 'PUT', body });
    assert.ok(res.ok, `${path}: ${res.status} ${await res.text()}`);
  };
  await s3('');
  await s3('?notification', `<NotificationConfiguration><QueueConfiguration><Queue>${Attributes.QueueArn}</Queue><Event>s3:ObjectCreated:*</Event></QueueConfiguration></NotificationConfiguration>`);

  const nextEvent = async () => {
    for (let i = 0; i < 10; i++) {
      const msg = await events.receive();
      if (!msg) continue;
      await events.delete(msg.receipt);
      const event = JSON.parse(msg.body);
      if (event.Records) return event; // skip the s3:TestEvent sent on configuration
    }
    throw new Error('no S3 event arrived');
  };
  const put = async (key) => (await s3(`/${key}`, 'x'.repeat(10)), nextEvent());

  const tableName = await makeTable('videos', 'video_id');
  const table = new DynamoTable({ tableName });
  const handle = makeHandler(async () => table);
  const written = async (event) => (await handle(event))[0].written;

  const uploaded = await put('u1/v1/video');
  const thumbnail = await put('u1/v1/thumbnail');
  assert.equal(await written(uploaded), true);
  assert.equal(await written(uploaded), false, 'redelivery');
  assert.equal(await written(thumbnail), true, 'thumbnail has its own version');

  // LocalStack 3.8 puts the same constant sequencer on every event, so ordering is set by hand here.
  // That real S3 sequencers order writes to one key is NOT checked by this test.
  const at = (sequencer) => {
    const event = structuredClone(uploaded);
    event.Records[0].s3.object.sequencer = sequencer;
    return event;
  };
  assert.equal(await written(at('0000000000000001')), false, 'late, older event');
  assert.equal(await written(at('FF')), true, 'newer event');

  const { Item } = await docs().send(new GetCommand({ TableName: tableName, Key: { video_id: 'v1' } }));
  assert.equal(Item.videoKey, 'u1/v1/video');
  assert.equal(Item.thumbnailKey, 'u1/v1/thumbnail');
});

test('Kafka + DynamoDB: a crash before the offset commit replays without a second alert', { skip, timeout: 90_000 }, async (t) => {
  const brokers = KAFKA_BROKERS.split(',');
  const tableName = await makeTable('alerts', 'eventId');
  const store = new DynamoAlertStore({ tableName });
  const group = `alerts-${run}`;
  const event = { id: `e-${run}`, type: 'comment', videoId: `v-${run}`, actorId: 'viewer' };
  const stored = [];
  const counting = { addIfAbsent: async (id, alert) => stored[stored.push(await store.addIfAbsent(id, alert)) - 1] };
  const handler = alertHandler({ store: counting, creatorOf: async () => 'creator' });
  const until = async (check) => {
    for (let i = 0; i < 300 && !check(); i++) await sleep(100);
    assert.ok(check(), 'timed out');
  };

  // First consumer: stores the alert, then "crashes" before the commit.
  const first = new KafkaBroker({ brokers, clientId: 'first' });
  t.after(() => first.close());
  await publishEngagement(first, event); // published before any consumer group exists
  await first.consume('video.engagement', group, async (msg) => {
    if (msg.value.id !== event.id) return;
    await handler(msg);
    throw new Error('crash before commit');
  });
  await until(() => stored.length >= 1);
  await first.close();

  const second = new KafkaBroker({ brokers, clientId: 'second' });
  t.after(() => second.close());
  let replayed = false;
  await second.consume('video.engagement', group, async (msg) => {
    if (msg.value.id !== event.id) return;
    await handler(msg);
    replayed = true;
  });
  await until(() => replayed);
  await second.close();

  assert.equal(stored.filter(Boolean).length, 1, 'stored exactly once');
  const { Item } = await docs().send(new GetCommand({ TableName: tableName, Key: { eventId: event.id } }));
  assert.equal(Item.creatorId, 'creator');
});
