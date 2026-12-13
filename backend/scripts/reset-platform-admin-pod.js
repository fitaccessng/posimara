'use strict';

const bcrypt = require('bcryptjs');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const readline = require('node:readline');

const pod = 'posimara-prod';
const remoteScript = `
  const fs = require('node:fs');
  const path = require('node:path');
  const { randomUUID } = require('node:crypto');
  const root = '/home/hivepod/projects/posimara';
  const payloadPath = process.argv[1];
  let payload;
  try {
    fs.chmodSync(payloadPath, 0o600);
    payload = JSON.parse(fs.readFileSync(payloadPath, 'utf8'));
  } finally {
    if (fs.existsSync(payloadPath)) fs.unlinkSync(payloadPath);
  }
  require(path.join(root, 'node_modules/dotenv')).config({
    path: path.join(root, 'backend/.env'),
  });
  const expectedDatabasePath = '/home/hivepod/data/posimara.db';
  if ((process.env.NODE_ENV || '').toLowerCase() !== 'production'
      || path.resolve(process.env.DATABASE_PATH || '') !== expectedDatabasePath
      || process.env.DATABASE_URL) {
    throw new Error('Refusing to reset an admin outside the production SQLite database.');
  }
  if (!payload || typeof payload.email !== 'string'
      || typeof payload.passwordHash !== 'string'
      || !new RegExp('^[$]2[aby][$][0-9]{2}[$][./A-Za-z0-9]{53}$').test(payload.passwordHash)) {
    throw new Error('Invalid reset payload.');
  }
  const Database = require(path.join(root, 'node_modules/better-sqlite3'));
  const db = new Database(expectedDatabasePath);
  try {
    db.transaction(() => {
      const admin = db.prepare(
        'SELECT id, email, status FROM platform_admins WHERE email = ? COLLATE NOCASE'
      ).get(payload.email);
      if (!admin || admin.status !== 'active') {
        throw new Error('No active platform admin matches that email.');
      }
      const update = db.prepare(
        'UPDATE platform_admins SET password_hash = ?, auth_version = auth_version + 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?'
      ).run(payload.passwordHash, admin.id, 'active');
      if (update.changes !== 1) throw new Error('The admin password was not updated.');
      db.prepare(
        'INSERT INTO platform_admin_audit_logs (id, platform_admin_id, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(
        randomUUID(), admin.id, 'password_reset_via_pod_cli', 'platform_admin',
        admin.id, JSON.stringify({ method: 'production_pod_reset_cli' })
      );
      process.stdout.write('Platform admin password reset successfully.\\n');
    }).immediate();
  } finally {
    db.close();
  }
`;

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
      reject(new Error('A terminal is required to enter the password securely.'));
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

function runHivepod(args) {
  const result = spawnSync('hivepod', args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`Hivepod command failed with exit code ${result.status}.`);
}

async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error('Run this command from an interactive terminal.');
  }
  const email = (await ask('Platform admin email [admin@posimara.space]: '))
    .toLowerCase() || 'admin@posimara.space';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    throw new Error('Enter a valid email address.');
  }
  let password = await askHidden('New password (12–72 UTF-8 bytes): ');
  let confirmation = await askHidden('Confirm new password: ');
  if (password !== confirmation) throw new Error('Passwords do not match.');
  const passwordBytes = Buffer.byteLength(password, 'utf8');
  if (passwordBytes < 12 || passwordBytes > 72) {
    throw new Error('Password must be 12–72 UTF-8 bytes.');
  }
  const passwordHash = bcrypt.hashSync(password, 12);
  password = '';
  confirmation = '';

  const payloadDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'posimara-admin-reset-'));
  const payloadPath = path.join(payloadDirectory, 'payload.json');
  const remotePayloadPath = `/home/hivepod/data/.platform-admin-reset-${randomUUID()}.json`;
  let uploaded = false;
  try {
    fs.writeFileSync(payloadPath, JSON.stringify({
      email,
      passwordHash,
    }), { mode: 0o600 });
    runHivepod(['cp', payloadPath, `${pod}:${remotePayloadPath}`]);
    uploaded = true;
    runHivepod(['exec', pod, 'node', '-e', remoteScript, remotePayloadPath]);
  } finally {
    fs.rmSync(payloadDirectory, { recursive: true, force: true });
    if (uploaded) {
      const cleanup = spawnSync('hivepod', ['exec', pod, 'rm', '-f', remotePayloadPath], {
        stdio: 'ignore',
      });
      if (cleanup.error || cleanup.status !== 0) {
        process.stderr.write('Warning: verify that the temporary reset payload was removed from the Pod.\n');
      }
    }
  }
}

main().catch((error) => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
