import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { pollHealthcheck } from '../src/core/healthpoller.js';
import { checkMemoryHeadroom } from '../src/core/dockerRunner.js';
import { Preview } from '../src/models/Preview.js';

test('pollHealthcheck sends Host header and resolves after transient 503', async () => {
  let hits = 0;
  let seenHost = null;

  const server = http.createServer((req, res) => {
    hits += 1;
    seenHost = req.headers.host;
    if (hits < 2) {
      res.writeHead(503);
      res.end('starting');
      return;
    }
    res.writeHead(200);
    res.end('ok');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const result = await pollHealthcheck({
      host: 'pr-7.localhost',
      port,
      healthcheckPath: '/healthz',
      intervalMs: 50,
      timeoutMs: 2000,
    });

    assert.equal(result.status, 200);
    assert.equal(result.attempts, 2);
    assert.equal(seenHost, 'pr-7.localhost');
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('checkMemoryHeadroom returns memory metrics and respects threshold', () => {
  const res = checkMemoryHeadroom({ threshold: 1, block: false });
  assert.equal(res.isExceeded, false);
  assert.ok(res.totalMem > 0);
  assert.ok(res.freeMem >= 0);

  assert.throws(() => checkMemoryHeadroom({ threshold: 0, block: true }), /Memory Guardrail Blocked/);
});

test('Preview model exposes expected schema paths', () => {
  assert.ok(Preview.schema.path('prNumber'));
  assert.ok(Preview.schema.path('project'));
  assert.ok(Preview.schema.path('composeProject'));
  assert.ok(Preview.schema.path('commitSha'));
  assert.ok(Preview.schema.path('status'));
});
