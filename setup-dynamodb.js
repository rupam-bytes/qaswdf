/**
 * DynamoDB Table Setup Script
 * Run once: node scripts/setup-dynamodb.js
 */

const AWS = require('aws-sdk');
AWS.config.update({ region: process.env.AWS_REGION || 'ap-south-1' });
const ddb = new AWS.DynamoDB();

const tables = [
  {
    TableName: 'th_teams',
    AttributeDefinitions: [{ AttributeName: 'teamId', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'teamId', KeyType: 'HASH' }],
    BillingMode: 'PAY_PER_REQUEST',
  },
  {
    TableName: 'th_clues',
    AttributeDefinitions: [{ AttributeName: 'clueId', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'clueId', KeyType: 'HASH' }],
    BillingMode: 'PAY_PER_REQUEST',
  },
  {
    TableName: 'th_submissions',
    AttributeDefinitions: [{ AttributeName: 'submissionId', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'submissionId', KeyType: 'HASH' }],
    BillingMode: 'PAY_PER_REQUEST',
  },
  {
    TableName: 'th_game_state',
    AttributeDefinitions: [{ AttributeName: 'stateId', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'stateId', KeyType: 'HASH' }],
    BillingMode: 'PAY_PER_REQUEST',
  },
  {
    TableName: 'th_admins',
    AttributeDefinitions: [{ AttributeName: 'adminId', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'adminId', KeyType: 'HASH' }],
    BillingMode: 'PAY_PER_REQUEST',
  },
  {
    TableName: 'th_broadcasts',
    AttributeDefinitions: [
      { AttributeName: 'broadcastId', AttributeType: 'S' },
      { AttributeName: 'pk',          AttributeType: 'S' },
      { AttributeName: 'ts',          AttributeType: 'N' },
    ],
    KeySchema: [{ AttributeName: 'broadcastId', KeyType: 'HASH' }],
    BillingMode: 'PAY_PER_REQUEST',
    GlobalSecondaryIndexes: [{
      IndexName: 'pk-ts-index',
      KeySchema: [
        { AttributeName: 'pk', KeyType: 'HASH' },
        { AttributeName: 'ts', KeyType: 'RANGE' },
      ],
      Projection: { ProjectionType: 'ALL' },
    }],
  },
  {
    TableName: 'th_locations',
    AttributeDefinitions: [{ AttributeName: 'teamId', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'teamId', KeyType: 'HASH' }],
    BillingMode: 'PAY_PER_REQUEST',
  },
];

(async () => {
  for (const params of tables) {
    try {
      await ddb.createTable(params).promise();
      console.log(`✅ Created table: ${params.TableName}`);
    } catch (e) {
      if (e.code === 'ResourceInUseException') {
        console.log(`⚠️  Table already exists: ${params.TableName}`);
      } else {
        console.error(`❌ Error creating ${params.TableName}:`, e.message);
      }
    }
  }

  // Seed game state
  const docClient = new AWS.DynamoDB.DocumentClient();
  try {
    await docClient.put({
      TableName: 'th_game_state',
      Item: { stateId: 'global', currentTier: 1, gameActive: false, startTime: Date.now() },
      ConditionExpression: 'attribute_not_exists(stateId)',
    }).promise();
    console.log('✅ Game state initialized');
  } catch (e) {
    if (e.code !== 'ConditionalCheckFailedException') console.error('Game state seed error:', e.message);
  }

  console.log('\n🎉 DynamoDB setup complete!');
  console.log('Next: run "node scripts/create-admin.js" to create your admin account');
})();
