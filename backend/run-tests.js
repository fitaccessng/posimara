'use strict';

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// Keep test runs hermetic: production/staging startup tests spawn child
// processes, and none of them should load a developer's local .env file.
process.env.SKIP_DOTENV = '1';

const testsDirectory = path.join(__dirname, 'tests');
const testFiles = fs.readdirSync(testsDirectory)
  .filter((name) => name.endsWith('.test.js'))
  .sort()
  .map((name) => path.join(testsDirectory, name));

const result = spawnSync(process.execPath, ['--test', ...testFiles], {
  cwd: __dirname,
  env: process.env,
  stdio: 'inherit',
});

if (result.error) {
  process.stderr.write('Unable to start the backend test runner.\n');
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 1;
}
