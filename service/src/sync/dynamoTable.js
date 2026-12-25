// Adapter for real DynamoDB. WRITTEN BUT NOT RUN: no AWS account or network was available.
import { DynamoDBClient, ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';

export class DynamoTable {
  constructor({ tableName, client = DynamoDBDocumentClient.from(new DynamoDBClient({})) }) {
    Object.assign(this, { tableName, client });
  }
  async setIfNewer(videoId, field, value, version) {
    try {
      await this.client.send(new UpdateCommand({
        TableName: this.tableName,
        Key: { video_id: videoId },
        UpdateExpression: 'SET #f = :v, #ver = :ver',
        ConditionExpression: 'attribute_not_exists(#ver) OR #ver < :ver',
        ExpressionAttributeNames: { '#f': field, '#ver': `${field}Version` },
        ExpressionAttributeValues: { ':v': value, ':ver': version },
      }));
      return true;
    } catch (e) {
      if (e instanceof ConditionalCheckFailedException) return false;
      throw e;
    }
  }
}
