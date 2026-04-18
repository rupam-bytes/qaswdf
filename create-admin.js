/**
 * Create Admin User Script
 * Run: node scripts/create-admin.js
 * Set env vars first: ADMIN_EMAIL, ADMIN_PASSWORD
 */

const AWS = require('aws-sdk');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');

AWS.config.update({ region: process.env.AWS_REGION || 'ap-south-1' });
const docClient = new AWS.DynamoDB.DocumentClient();

(async () => {
  const email    = process.env.ADMIN_EMAIL    || 'admin@seccom2025.local';
  const password = process.env.ADMIN_PASSWORD || 'ChangeMe#2025!';

  const hash = await bcrypt.hash(password, 12);
  const admin = {
    adminId: uuidv4(),
    email: email.toLowerCase(),
    passwordHash: hash,
    createdAt: Date.now(),
  };

  await docClient.put({ TableName: 'th_admins', Item: admin }).promise();
  console.log(`✅ Admin created: ${email}`);
  console.log(`   AdminId: ${admin.adminId}`);
  console.log('\n⚠️  Store these credentials securely. Do not commit to git.');
})();
