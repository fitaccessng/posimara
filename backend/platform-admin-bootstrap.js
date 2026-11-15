'use strict';

const { randomUUID } = require('node:crypto');

function createFirstPlatformAdmin(db, { email, name, passwordHash }) {
  const normalizedEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail) || normalizedEmail.length > 254) {
    throw new Error('Enter a valid platform admin email address.');
  }
  if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 120) {
    throw new Error('Platform admin name must be 2–120 characters.');
  }
  if (typeof passwordHash !== 'string' || !/^\$2[aby]\$\d\d\$[./A-Za-z0-9]{53}$/.test(passwordHash)) {
    throw new Error('A valid bcrypt password hash is required.');
  }

  const id = randomUUID();
  const bootstrap = db.transaction(() => {
    if (db.prepare('SELECT COUNT(*) AS count FROM platform_admins').get().count !== 0) {
      return false;
    }
    db.prepare(
      `INSERT INTO platform_admins (id, email, name, password_hash)
       VALUES (?, ?, ?, ?)`
    ).run(id, normalizedEmail, name.trim(), passwordHash);
    return true;
  }).immediate;
  if (!bootstrap()) throw new Error('A platform admin already exists; bootstrap is first-admin only.');
  return { id, email: normalizedEmail };
}

module.exports = { createFirstPlatformAdmin };
