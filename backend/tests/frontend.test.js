'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { mountFrontend } = require('../frontend');

test('production frontend serves SPA routes and assets without swallowing API routes', async () => {
  const frontendDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'posimara-frontend-'));
  const assetsDirectory = path.join(frontendDirectory, 'assets');
  await fs.mkdir(assetsDirectory);
  await fs.writeFile(path.join(frontendDirectory, 'index.html'), '<!doctype html><title>POS.IMARA test shell</title>');
  await fs.writeFile(path.join(assetsDirectory, 'app.js'), 'window.posimara = true;');

  const app = express();
  app.get('/api/health', (req, res) => res.json({ ok: true }));
  mountFrontend(app, frontendDirectory);
  const server = app.listen(0, '127.0.0.1');

  try {
    await new Promise((resolve, reject) => {
      server.once('listening', resolve);
      server.once('error', reject);
    });
    const baseUrl = `http://127.0.0.1:${server.address().port}`;

    const homepage = await fetch(baseUrl);
    assert.equal(homepage.status, 200);
    assert.match(await homepage.text(), /POS\.IMARA test shell/);
    assert.equal(homepage.headers.get('cache-control'), 'no-cache');

    const spaRoute = await fetch(`${baseUrl}/register`);
    assert.equal(spaRoute.status, 200);
    assert.match(await spaRoute.text(), /POS\.IMARA test shell/);
    assert.equal(spaRoute.headers.get('cache-control'), 'no-cache');

    const asset = await fetch(`${baseUrl}/assets/app.js`);
    assert.equal(asset.status, 200);
    assert.equal(await asset.text(), 'window.posimara = true;');
    assert.equal(asset.headers.get('cache-control'), 'public, max-age=31536000, immutable');

    const health = await fetch(`${baseUrl}/api/health`);
    assert.deepEqual(await health.json(), { ok: true });

    const missingApiRoute = await fetch(`${baseUrl}/api/missing`);
    assert.equal(missingApiRoute.status, 404);
    assert.doesNotMatch(await missingApiRoute.text(), /POS\.IMARA test shell/);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
    await fs.rm(frontendDirectory, { recursive: true, force: true });
  }
});

test('production startup fails clearly when the frontend has not been built', async () => {
  const frontendDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'posimara-missing-frontend-'));
  try {
    const app = express();
    assert.throws(
      () => mountFrontend(app, frontendDirectory),
      /Built frontend entry point was not found/,
    );
  } finally {
    await fs.rm(frontendDirectory, { recursive: true, force: true });
  }
});
