// Adapter for the real SQS. WRITTEN BUT NOT RUN: no AWS account or network was available.
// Needs a queue created with a visibility timeout; the URL comes from the environment.
import { SQSClient, SendMessageCommand, ReceiveMessageCommand, DeleteMessageCommand } from '@aws-sdk/client-sqs';

export class SqsQueue {
  constructor({ queueUrl, client = new SQSClient({}) }) { Object.assign(this, { queueUrl, client }); }
  async send(body) {
    await this.client.send(new SendMessageCommand({ QueueUrl: this.queueUrl, MessageBody: body }));
  }
  async receive() {
    const out = await this.client.send(new ReceiveMessageCommand({
      QueueUrl: this.queueUrl, MaxNumberOfMessages: 1, WaitTimeSeconds: 10,
      MessageSystemAttributeNames: ['ApproximateReceiveCount'],
    }));
    const m = out.Messages?.[0];
    return m && { body: m.Body, receiveCount: Number(m.Attributes.ApproximateReceiveCount), receipt: m.ReceiptHandle };
  }
  async delete(receipt) {
    await this.client.send(new DeleteMessageCommand({ QueueUrl: this.queueUrl, ReceiptHandle: receipt }));
  }
}

export const fromEnv = () => ({
  queue: new SqsQueue({ queueUrl: process.env.UPLOAD_QUEUE_URL }),
  dlq: new SqsQueue({ queueUrl: process.env.UPLOAD_DLQ_URL }),
});
