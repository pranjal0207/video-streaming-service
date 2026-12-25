// Adapter on kafkajs. WRITTEN BUT NOT RUN: no Kafka broker was available.
// Note: unlike the fake, kafkajs consume() never returns; it runs until disconnect.
import { Kafka } from 'kafkajs';

export class KafkaBroker {
  constructor({ brokers = (process.env.KAFKA_BROKERS ?? '').split(','), clientId = 'video-streaming-service' } = {}) {
    this.kafka = new Kafka({ clientId, brokers });
    this.producer = this.kafka.producer({ idempotent: true });
  }
  async produce(topic, key, value) {
    await this.producer.connect(); // no-op if already connected
    await this.producer.send({ topic, messages: [{ key, value: JSON.stringify(value) }] });
  }
  async consume(topic, groupId, handler) {
    const consumer = this.kafka.consumer({ groupId });
    await consumer.connect();
    await consumer.subscribe({ topic });
    await consumer.run({
      autoCommit: false, // we commit by hand, after the handler succeeded
      eachMessage: async ({ topic, partition, message }) => {
        await handler({ key: message.key.toString(), value: JSON.parse(message.value.toString()), partition, offset: Number(message.offset) });
        await consumer.commitOffsets([{ topic, partition, offset: String(Number(message.offset) + 1) }]);
      },
    });
  }
}
