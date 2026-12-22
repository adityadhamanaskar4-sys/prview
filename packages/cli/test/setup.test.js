import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadPrviewEnv } from '../src/core/env.js';
import { setupCommand } from '../src/commands/setup.js';

function parseEnv(filePath) {
  return Object.fromEntries(
    fs
      .readFileSync(filePath, 'utf8')
      .split(/\r?\n/)
      .filter((line) => line && !line.trim().startsWith('#') && line.includes('='))
      .map((line) => {
        const idx = line.indexOf('=');
        return [line.slice(0, idx).trim(), line.slice(idx + 1).trim()];
      }),
  );
}

test('loadPrviewEnv loads .env variables, skips comments, and preserves existing process.env', () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prview-env-'));
  const envFile = path.join(tempDir, '.env');
  const prevExisting = process.env.PRVIEW_TEST_EXISTING;
  const prevNew = process.env.PRVIEW_TEST_NEW;

  try {
    fs.writeFileSync(
      envFile,
      '# comment line\nPRVIEW_TEST_EXISTING=from-file\nPRVIEW_TEST_NEW="loaded-value"\n',
      'utf8',
    );
    process.env.PRVIEW_TEST_EXISTING = 'from-process';
    delete process.env.PRVIEW_TEST_NEW;

    loadPrviewEnv(envFile);

    assert.equal(process.env.PRVIEW_TEST_EXISTING, 'from-process');
    assert.equal(process.env.PRVIEW_TEST_NEW, 'loaded-value');
  } finally {
    if (prevExisting === undefined) delete process.env.PRVIEW_TEST_EXISTING;
    else process.env.PRVIEW_TEST_EXISTING = prevExisting;
    if (prevNew === undefined) delete process.env.PRVIEW_TEST_NEW;
    else process.env.PRVIEW_TEST_NEW = prevNew;
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});

test('setupCommand writes matching credentials to both .env files and preserves them without --force', async () => {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prview-setup-'));
  const homeDir = path.join(tempDir, 'home');
  const infraDir = path.join(tempDir, 'infra', 'traefik');
  fs.mkdirSync(infraDir, { recursive: true });

  try {
    const first = await setupCommand({
      homeDir,
      infraDir,
      mongoPort: 27017,
      skipDocker: true,
    });

    assert.equal(first.rotated, true);
    const userEnv = parseEnv(first.userEnvPath);
    const infraEnv = parseEnv(first.infraEnvPath);

    assert.equal(infraEnv.PRVIEW_MONGO_ROOT_USERNAME, 'prview');
    assert.ok(infraEnv.PRVIEW_MONGO_ROOT_PASSWORD.length >= 32);
    assert.equal(
      userEnv.PRVIEW_MONGO_URI,
      `mongodb://prview:${infraEnv.PRVIEW_MONGO_ROOT_PASSWORD}@127.0.0.1:27017/prview?authSource=admin`,
    );
    assert.ok(userEnv.PRVIEW_ADMIN_TOKEN.length >= 32);

    // Second run without --force preserves existing credentials
    const second = await setupCommand({
      homeDir,
      infraDir,
      skipDocker: true,
    });
    assert.equal(second.rotated, false);
    assert.equal(parseEnv(second.infraEnvPath).PRVIEW_MONGO_ROOT_PASSWORD, infraEnv.PRVIEW_MONGO_ROOT_PASSWORD);

    // Third run with --force rotates credentials
    const third = await setupCommand({
      homeDir,
      infraDir,
      force: true,
      skipDocker: true,
    });
    assert.equal(third.rotated, true);
    assert.notEqual(parseEnv(third.infraEnvPath).PRVIEW_MONGO_ROOT_PASSWORD, infraEnv.PRVIEW_MONGO_ROOT_PASSWORD);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
