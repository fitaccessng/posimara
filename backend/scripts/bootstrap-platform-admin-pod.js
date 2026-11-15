'use strict';

const fs = require('node:fs');
const path = require('node:path');

if (process.env.SKIP_DOTENV !== '1') {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
}

const expectedDatabasePath = '/home/hivepod/data/posimara.db';
const payloadPath = path.join(__dirname, '..', '.platform-admin-bootstrap.json');

function readAndRemovePayload() {
  let contents;
  try {
    contents = fs.readFileSync(payloadPath, 'utf8');
  } finally {
    if (fs.existsSync(payloadPath)) fs.unlinkSync(payloadPath);
  }
  const payload = JSON.parse(contents);
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Invalid bootstrap payload.');
  }
  return payload;
}

function main() {
  if (process.env.NODE_ENV !== 'production') {
    throw new Error('This command is only for the production DockHive Pod.');
  }
  if (path.resolve(process.env.DATABASE_PATH || '') !== expectedDatabasePath) {
    throw new Error('Refusing to use an unexpected production database path.');
  }
  if (process.cwd() !== path.resolve(__dirname, '..')) {
    throw new Error('Run this command from the deployed backend directory.');
  }
  require('../database-config').assertSupportedDatabaseConfiguration();

  const payload = readAndRemovePayload();
  process.env.SKIP_BACKGROUND_WORKERS = '1';
  const { db } = require('../server');
  try {
    const { createFirstPlatformAdmin } = require('../platform-admin-bootstrap');
    const admin = createFirstPlatformAdmin(db, payload);
    process.stdout.write(`Platform admin ${admin.email} created. The password was not stored in plaintext.\n`);
  } finally {
    db.close();
  }
}

try {
  main();
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
}
