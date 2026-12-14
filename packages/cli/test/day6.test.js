import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { parseAccessLog, reapPreviews } from '../src/core/reaper.js';

function createPreviewModel(previews) {
  let updateCount = 0;
  return {
    get updateCount() {
      return updateCount;
    },
    find(filter) {
      const matches = previews.filter((preview) => (
        typeof filter.status === 'string'
          ? preview.status === filter.status
          : filter.status.$in.includes(preview.status)
      ));
      return { lean: async () => matches };
    },
    async updateOne(filter, update) {
      updateCount += 1;
      const preview = previews.find((candidate) => {
        const statusMatches = typeof filter.status === 'string'
          ? candidate.status === filter.status
          : filter.status.$in.includes(candidate.status);
        return candidate._id === filter._id && statusMatches;
      });
      if (!preview) return { modifiedCount: 0 };
      if (update.$set) Object.assign(preview, update.$set);
      if (update.$max) {
        for (const [key, value] of Object.entries(update.$max)) {
          if (!preview[key] || new Date(value) > new Date(preview[key])) preview[key] = value;
        }
      }
      return { modifiedCount: 1 };
    },
  };
}

async function withAccessLog(contents, callback) {
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'prview-reaper-'));
  const logPath = path.join(tempDir, 'access.log');
  await fs.writeFile(logPath, contents);
  try {
    return await callback(logPath);
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true });
  }
}

test('parseAccessLog reads JSON lines and keeps the latest access per normalized host', () => {
  const accessByHost = parseAccessLog([
    JSON.stringify({ RequestHost: 'PR-8.LOCALHOST:80', StartUTC: '2026-12-14T11:00:00Z' }),
    JSON.stringify({ RequestHost: 'pr-8.localhost', StartUTC: '2026-12-14T11:05:00Z' }),
    'partially-written-json',
    JSON.stringify({ RequestHost: 42, StartUTC: '2026-12-14T11:10:00Z' }),
  ].join('\n'));

  assert.equal(accessByHost.size, 1);
  assert.equal(accessByHost.get('pr-8.localhost').toISOString(), '2026-12-14T11:05:00.000Z');
});

test('reapPreviews sleeps only previews idle beyond the threshold', async () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const previews = [
    {
      _id: 'idle',
      status: 'RUNNING',
      composeProject: 'pr-1',
      url: 'http://pr-1.localhost',
      lastAccessedAt: new Date(now.getTime() - 31 * 60_000),
    },
    {
      _id: 'recent',
      status: 'RUNNING',
      composeProject: 'pr-2',
      url: 'http://pr-2.localhost',
      lastAccessedAt: new Date(now.getTime() - 60 * 60_000),
    },
  ];
  const Preview = createPreviewModel(previews);
  const stopped = [];
  const log = JSON.stringify({
    RequestHost: 'pr-2.localhost',
    StartUTC: new Date(now.getTime() - 5 * 60_000).toISOString(),
  });

  await withAccessLog(log, async (logPath) => {
    const result = await reapPreviews({
      Preview,
      logPath,
      idleMinutes: 30,
      now,
      token: '',
      stopProject: async (project) => stopped.push(project),
      destroyProject: async () => {},
    });

    assert.deepEqual(stopped, ['pr-1']);
    assert.deepEqual(result.slept, ['idle']);
    assert.equal(previews[0].status, 'SLEEPING');
    assert.equal(previews[1].status, 'RUNNING');
    assert.equal(new Date(previews[1].lastAccessedAt).toISOString(), new Date(now.getTime() - 5 * 60_000).toISOString());
  });
});

test('reapPreviews tears down and marks TTL-expired running and sleeping previews', async () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const previews = [
    {
      _id: 'expired-running',
      status: 'RUNNING',
      composeProject: 'pr-1',
      ttlExpiresAt: new Date(now.getTime() - 1),
      lastAccessedAt: now,
    },
    {
      _id: 'expired-sleeping',
      status: 'SLEEPING',
      composeProject: 'pr-2',
      ttlExpiresAt: new Date(now.getTime() - 1),
    },
  ];
  const Preview = createPreviewModel(previews);
  const destroyed = [];

  await withAccessLog('', async (logPath) => {
    const result = await reapPreviews({
      Preview,
      logPath,
      now,
      token: '',
      stopProject: async () => {},
      destroyProject: async (project) => destroyed.push(project),
    });

    assert.deepEqual(destroyed, ['pr-1', 'pr-2']);
    assert.deepEqual(result.destroyed, ['expired-running', 'expired-sleeping']);
    assert.deepEqual(previews.map(({ status }) => status), ['DESTROYED', 'DESTROYED']);
  });
});

test('reapPreviews dry-run reports actions without Docker or database writes', async () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const previews = [
    {
      _id: 'idle',
      status: 'RUNNING',
      composeProject: 'pr-1',
      lastAccessedAt: new Date(now.getTime() - 31 * 60_000),
    },
    {
      _id: 'recent',
      status: 'RUNNING',
      composeProject: 'pr-3',
      url: 'http://pr-3.localhost',
      lastAccessedAt: new Date(now.getTime() - 60 * 60_000),
    },
    {
      _id: 'expired',
      status: 'SLEEPING',
      composeProject: 'pr-2',
      ttlExpiresAt: new Date(now.getTime() - 1),
    },
  ];
  const Preview = createPreviewModel(previews);
  let stopped = 0;
  let destroyed = 0;
  const recentAccessLog = JSON.stringify({
    RequestHost: 'pr-3.localhost',
    StartUTC: new Date(now.getTime() - 5 * 60_000).toISOString(),
  });

  await withAccessLog(recentAccessLog, async (logPath) => {
    const result = await reapPreviews({
      Preview,
      logPath,
      idleMinutes: 30,
      now,
      dryRun: true,
      token: '',
      stopProject: async () => { stopped += 1; },
      destroyProject: async () => { destroyed += 1; },
    });

    assert.equal(result.dryRun, true);
    assert.deepEqual(result.slept, ['idle']);
    assert.deepEqual(result.destroyed, ['expired']);
    assert.equal(result.updated, 1);
    assert.equal(stopped, 0);
    assert.equal(destroyed, 0);
    assert.equal(Preview.updateCount, 0);
    assert.deepEqual(previews.map(({ status }) => status), ['RUNNING', 'RUNNING', 'SLEEPING']);
    assert.equal(
      new Date(previews[1].lastAccessedAt).toISOString(),
      new Date(now.getTime() - 60 * 60_000).toISOString(),
    );
  });
});

test('reapPreviews ignores missing access.log and destroys GitHub-closed PRs', async () => {
  const now = new Date('2026-12-14T12:00:00.000Z');
  const previews = [
    {
      _id: 'closed-pr',
      prNumber: 9,
      repo: 'acme/app',
      status: 'RUNNING',
      composeProject: 'pr-9',
      lastAccessedAt: now,
    },
    {
      _id: 'open-pr',
      prNumber: 10,
      repo: 'acme/app',
      status: 'SLEEPING',
      composeProject: 'pr-10',
      lastAccessedAt: now,
    },
  ];
  const Preview = createPreviewModel(previews);
  const destroyed = [];
  const mockOctokit = {
    rest: {
      pulls: {
        async get({ pull_number }) {
          return { data: { state: pull_number === 9 ? 'closed' : 'open' } };
        },
      },
    },
  };

  const result = await reapPreviews({
    Preview,
    logPath: path.join(os.tmpdir(), `nonexistent-${Date.now()}.log`),
    now,
    token: 'test-token',
    octokit: mockOctokit,
    stopProject: async () => {},
    destroyProject: async (project) => destroyed.push(project),
  });

  assert.deepEqual(destroyed, ['pr-9']);
  assert.deepEqual(result.destroyed, ['closed-pr']);
  assert.equal(previews[0].status, 'DESTROYED');
  assert.equal(previews[1].status, 'SLEEPING');
});
