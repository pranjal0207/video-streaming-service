// The alert store on DynamoDB: dedupe and store are one conditional put. Table key: eventId.
import { DynamoDBClient, ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';

export class DynamoAlertStore {
  constructor({ tableName, client = DynamoDBDocumentClient.from(new DynamoDBClient({})) }) {
    Object.assign(this, { tableName, client });
  }
  async addIfAbsent(eventId, alert) {
    try {
      await this.client.send(new PutCommand({
        TableName: this.tableName,
        Item: { ...alert, eventId },
        ConditionExpression: 'attribute_not_exists(eventId)',
      }));
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  }
}
