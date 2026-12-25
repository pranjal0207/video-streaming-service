# video-streaming-service (event-driven backend, StreamCraft)

Small Node 20 (ES modules, `node:test`) service in ports-and-adapters style. Each piece has a port (a tiny interface), an in-memory fake used by the tests, and an adapter for the real service.

**Honest status:** there was no AWS account, Kafka broker or network while this was written. The four AWS/Kafka adapters (`SqsQueue`, `DynamoTable`, `KafkaBroker`, and the CloudFront domain/key config) are written but have **never been run against a real service**. Every piece is tested only through in-memory fakes of its ports. Nothing here has been deployed or load-tested. This directory sits next to older code in the repo (`client/`, `server/`, `lamda_functions/`) and does not touch it.

## The four flows
1. **Upload queue** (`src/upload/`): after the bytes land in S3 the API enqueues `upload.received`; a worker receives it under a visibility timeout, skips videoIds already done, leaves failures to reappear, and sends a message to a dead-letter queue after more than N receives.
2. **S3 -> DynamoDB sync** (`src/sync/`): a Lambda handler for S3 object-created events does a conditional update keyed on S3's `sequencer`, so redelivered or out-of-order events cannot overwrite newer data. Video and thumbnail have separate version attributes.
3. **Creator alerts** (`src/alerts/`): `engagement` events (comment, like) go to topic `video.engagement` keyed by videoId; a consumer stores one alert per event id and commits the offset only after the alert is stored.
4. **Playback URLs** (`src/playback/`): CloudFront signed URLs (custom policy, RSA-SHA1 via `node:crypto`) valid 60 s; `canPlay(user, video)` gates issuing, so a takedown stops new URLs at once and old ones die within one window.

## Tested (21 tests, in-memory fakes only)
- Upload: success, duplicate delivery once, crash before delete then redelivery with a single effect, poison message to DLQ after 3 tries, a failed job is logged.
- Sync: sample S3 events, redelivery no-op, older event ignored, sequencer padding, URL-encoded and malformed keys, keys with and without an extension, unknown asset names skipped.
- Alerts: per-key order, duplicate event gives one alert, crash before commit then replay gives no second alert, failing handler does not commit.
- Playback: signature and policy fields verified with a verifier written in the test using a throwaway RSA key generated at test time (never written to disk), expired and tampered URLs rejected, `canPlay` rules, takedown window.

## NOT tested / NOT run
- Real SQS, DynamoDB, Kafka, CloudFront, Lambda: untouched. The adapters only get an import check.
- The fake broker is one process; real consumer-group rebalancing, partitions across machines, and the SQS/Kafka retry timing are not modelled.
- That CloudFront accepts these URLs is unverified (format follows the documented custom-policy scheme).
- Worker idempotency: a crash between `handle()` and `done.add()` re-runs `handle()`, so the handler must itself be safe to repeat. The done-set here is in memory.

## Configuration (environment placeholders, nothing hard-coded)
`UPLOAD_QUEUE_URL`, `UPLOAD_DLQ_URL`, `VIDEOS_TABLE`, `KAFKA_BROKERS`, `CLOUDFRONT_DOMAIN`, `CF_KEY_PAIR_ID`, `CF_PRIVATE_KEY`.

## Run
```
cd service
npm install
npm test
```
