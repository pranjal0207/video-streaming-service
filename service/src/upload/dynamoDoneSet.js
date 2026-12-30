// The worker's `done` port on DynamoDB, so a restart does not forget finished videos. Table key: videoId.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand } from '@aws-sdk/lib-dynamodb';

export class DynamoDoneSet {
  constructor({ tableName, client = DynamoDBDocumentClient.from(new DynamoDBClient({})) }) {
    Object.assign(this, { tableName, client });
  }
  async has(videoId) {
    const out = await this.client.send(new GetCommand({ TableName: this.tableName, Key: { videoId }, ConsistentRead: true }));
    return out.Item !== undefined;
  }
  async add(videoId) {
    await this.client.send(new PutCommand({ TableName: this.tableName, Item: { videoId } }));
  }
}
