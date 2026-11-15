'use strict';

const path = require('node:path');
const readline = require('node:readline');
const bcrypt = require('bcryptjs');
const { createFirstPlatformAdmin } = require('../platform-admin-bootstrap');

if (process.env.SKIP_DOTENV !== '1') {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
}
if ((process.env.NODE_ENV || '').toLowerCase().includes('prod')) {
  process.stderr.write('Refusing to bootstrap a platform admin with NODE_ENV=production.\n');
  process.exit(1);
}
try {
  require('../database-config').assertSupportedDatabaseConfiguration();
} catch (error) {
  process.stderr.write(`${error.message}\n`);
  process.exit(1);
}

function ask(question) {
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => prompt.question(question, (answer) => {
    prompt.close();
    resolve(answer.trim());
  }));
}

function askHidden(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== 'function') {
      reject(new Error('A TTY is required to enter the admin password securely.'));
      return;
    }
    process.stdout.write(question);
    let value = '';
    const cleanup = () => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdin.removeListener('data', onData);
    };
    const onData = (chunk) => {
      const input = chunk.toString('utf8');
      if (input === '\u0003') {
        cleanup();
        process.stdout.write('\n');
        reject(new Error('Cancelled.'));
      } else if (input === '\r' || input === '\n') {
        cleanup();
        process.stdout.write('\n');
        resolve(value);
      } else if (input === '\u007f' || input === '\b') {
        value = value.slice(0, -1);
      } else if (!input.startsWith('\u001b')) {
        value += input;
      }
    };
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on('data', onData);
  });
}

async function main() {
  const email = (await ask('Platform admin email: ')).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error('Enter a valid email address.');
  }
  const name = await ask('Platform admin name: ');
  if (name.length < 2 || name.length > 120) throw new Error('Name must be 2–120 characters.');
  const password = await askHidden('Password (minimum 12 characters): ');
  const confirmation = await askHidden('Confirm password: ');
  if (password.length < 12 || password.length > 200) {
    throw new Error('Password must be 12–200 characters.');
  }
  if (password !== confirmation) throw new Error('Passwords do not match.');

  // The server module initializes the configured SQLite schema; keep its
  // outbound integration workers disabled while this administrative command runs.
  process.env.SKIP_BACKGROUND_WORKERS = '1';
  const { db } = require('../server');
  try {
    const passwordHash = bcrypt.hashSync(password, 12);
    const admin = createFirstPlatformAdmin(db, { email, name, passwordHash });
    process.stdout.write(`Platform admin ${admin.email} created. No password was displayed or stored in plaintext.\n`);
  } finally {
    db.close();
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
