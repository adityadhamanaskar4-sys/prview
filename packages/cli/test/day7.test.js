import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createWakeProxyApp, normalizeHost } from '../src/server/wakeProxy.js';

function createMockPreviewModel(items) {
  return {
    find(filter = {}) {
      const list = items.filter((item) => {
        if (!filter.status) return true;
        if (typeof filter.status === 'string') return item.status === filter.status;
        if (filter.status.$ne) return item.status !== filter.status.$ne;
        if (filter.status.$in) return filter.status.$in.includes(item.status);
        return true;
      });
      return {
        sort() {
          return this;
        },
        lean: async () => list.map((x) => ({ ...x })),
      };
    },
    findById(id) {
      const found = items.find((item) => String(item._id) === String(id)) || null;
      return {
        lean: async () => (found ? { ...found } : null),
      };
    },
    async updateOne(filter, update) {
      const found = items.find((item) => String(item._id) === String(filter._id));
      if (!found) return { modifiedCount: 0 };
      if (update.$set) Object.assign(found, update.$set);
      return { modifiedCount: 1 };
    },
  };
}

function request(port, { method = 'GET', path = '/', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, method, path, headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('normalizeHost extracts lowercase hostname without port', () => {
  assert.equal(normalizeHost('http://PR-42.localhost:80/foo'), 'pr-42.localhost');
  assert.equal(normalizeHost('pr-42.192.168.1.50.sslip.io:80'), 'pr-42.192.168.1.50.sslip.io');
  assert.equal(normalizeHost(''), null);
});

test('wakeProxy serves API, wakes SLEEPING previews, and destroys previews', async () => {
  const previews = [
    {
      _id: 'p1',
      prNumber: 1,
      project: 'demo',
      composeProject: 'pr-1',
      status: 'SLEEPING',
      url: 'http://pr-1.localhost',
    },
    {
      _id: 'p2',
      prNumber: 2,
      project: 'demo',
      composeProject: 'pr-2',
      status: 'DESTROYED',
      url: 'http://pr-2.localhost',
    },
  ];
  const Preview = createMockPreviewModel(previews);
  const started = [];
  const destroyed = [];

  const app = createWakeProxyApp({
    Preview,
    requireAdminAuth: false,
    startProject: async (project) => { started.push(project); },
    destroyProject: async (project) => { destroyed.push(project); },
    pollHealth: async () => ({ status: 200, attempts: 1 }),
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  const { port } = server.address();

  try {
    // 1. GET /api/previews excludes DESTROYED by default
    const activeRes = await request(port, { path: '/api/previews' });
    assert.equal(activeRes.status, 200);
    assert.equal(JSON.parse(activeRes.body).previews.length, 1);

    // 2. GET /api/previews?all=true includes DESTROYED
    const allRes = await request(port, { path: '/api/previews?all=true' });
    assert.equal(JSON.parse(allRes.body).previews.length, 2);

    // 3. Catch-all request to SLEEPING preview returns 202 wake page and wakes it
    const wakePageRes = await request(port, { headers: { Host: 'pr-1.localhost' } });
    assert.equal(wakePageRes.status, 202);
    assert.ok(wakePageRes.body.includes('Waking up PR #1'));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(started, ['pr-1']);
    assert.equal(previews[0].status, 'RUNNING');

    // 4. POST /api/previews/:id/wake wakes cleanly
    previews[0].status = 'SLEEPING';
    const apiWakeRes = await request(port, { method: 'POST', path: '/api/previews/p1/wake' });
    assert.equal(apiWakeRes.status, 200);
    assert.equal(previews[0].status, 'RUNNING');

    // 5. DELETE /api/previews/:id destroys and marks DESTROYED
    const delRes = await request(port, { method: 'DELETE', path: '/api/previews/p1' });
    assert.equal(delRes.status, 200);
    assert.deepEqual(destroyed, ['pr-1']);
    assert.equal(previews[0].status, 'DESTROYED');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
