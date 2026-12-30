// Adapter on kafkajs. Run against a local single-node broker (test/integration/).
// Note: unlike the fake, consume() returns once the consumer is running; it keeps running until close().
import { Kafka } from 'kafkajs';

export class KafkaBroker {
  constructor({ brokers = (process.env.KAFKA_BROKERS ?? '').split(','), clientId = 'video-streaming-service' } = {}) {
    this.kafka = new Kafka({ clientId, brokers });
    this.producer = this.kafka.producer({ idempotent: true });
    this.consumers = [];
  }
  async produce(topic, key, value) {
    await this.producer.connect(); // no-op if already connected
    await this.producer.send({ topic, messages: [{ key, value: JSON.stringify(value) }] });
  }
  async consume(topic, groupId, handler) {
    const consumer = this.kafka.consumer({ groupId });
    this.consumers.push(consumer);
    await consumer.connect();
    // A group with no committed offset starts at the oldest event, so nothing published before it joined is lost.
    await consumer.subscribe({ topic, fromBeginning: true });
    await consumer.run({
      autoCommit: false, // we commit by hand, after the handler succeeded
      eachMessage: async ({ topic, partition, message }) => {
        await handler({ key: message.key.toString(), value: JSON.parse(message.value.toString()), partition, offset: Number(message.offset) });
        await consumer.commitOffsets([{ topic, partition, offset: String(Number(message.offset) + 1) }]);
      },
    });
  }
  async close() {
    await Promise.all(this.consumers.splice(0).map((consumer) => consumer.disconnect()));
    await this.producer.disconnect();
  }
}
