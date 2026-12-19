import express from 'express';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pollHealthcheck } from '../core/healthpoller.js';
import { destroyComposeProject } from '../core/reaper.js';

const execFileAsync = promisify(execFile);

export function normalizeHost(value) {
  if (!value || typeof value !== 'string') return null;
  let host = value.trim().toLowerCase();
  try {
    if (host.includes('://')) host = new URL(host).hostname;
    else if (host.startsWith('[')) host = new URL(`http://${host}`).hostname;
    else host = host.replace(/:\d+$/, '');
  } catch {
    return null;
  }
  return host.replace(/\.$/, '') || null;
}

export async function startComposeProject(project) {
  if (typeof project !== 'string' || !project.trim()) {
    throw new Error('Preview is missing its compose project name');
  }
  await execFileAsync('docker', ['compose', '-p', project, 'start']);
}

function renderStatusPage({ title, message, refreshSeconds }) {
  const escapeHtml = (value) => String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
  title = escapeHtml(title);
  message = escapeHtml(message);
  const meta = refreshSeconds
    ? `<meta http-equiv="refresh" content="${refreshSeconds}">`
    : '';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  ${meta}
  <title>${title}</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #e2e8f0; display: grid; place-items: center; min-height: 100vh; margin: 0; }
    .card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; padding: 2rem; max-width: 440px; text-align: center; }
    h1 { font-size: 1.25rem; margin: 0 0 0.75rem; }
    p { color: #94a3b8; margin: 0; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="card">
    <h1>${title}</h1>
    <p>${message}</p>
  </div>
</body>
</html>`;
}

/**
 * Create the Express app for the wake-on-request proxy and dashboard API.
 */
export function createWakeProxyApp({
  Preview,
  startProject = startComposeProject,
  destroyProject = destroyComposeProject,
  pollHealth = pollHealthcheck,
  healthcheckPath = '/healthz',
  adminToken,
  allowedOrigins = [],
  requireAdminAuth = true,
} = {}) {
  if (!Preview) throw new TypeError('Preview model is required');
  if (requireAdminAuth && !adminToken) {
    throw new Error('adminToken is required for the control API');
  }

  const app = express();
  const inFlightWakes = new Map();

  app.use(express.json());
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    }
    if (req.method === 'OPTIONS') return res.sendStatus(204);
    next();
  });

  app.use('/api', (req, res, next) => {
    // Direct consumers/tests may omit auth; the production `serve` command
    // refuses to start without PRVIEW_ADMIN_TOKEN.
    if (!adminToken) return next();
    const authorization = req.headers.authorization || '';
    const presented = authorization.startsWith('Bearer ')
      ? authorization.slice('Bearer '.length)
      : '';
    const expected = Buffer.from(adminToken);
    const actual = Buffer.from(presented);
    if (expected.length !== actual.length || !crypto.timingSafeEqual(expected, actual)) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      return res.status(401).json({ error: 'Unauthorized' });
    }
    next();
  });

  async function wakePreview(preview) {
    const key = String(preview._id);
    if (inFlightWakes.has(key)) {
      return inFlightWakes.get(key);
    }

    const promise = (async () => {
      const host = normalizeHost(preview.url);
      await startProject(preview.composeProject);
      if (host) {
        await pollHealth({ host, port: 80, healthcheckPath, timeoutMs: 60_000 });
      }
      const now = new Date();
      await Preview.updateOne(
        { _id: preview._id },
        { $set: { status: 'RUNNING', lastAccessedAt: now } }
      );
      return { ...preview, status: 'RUNNING', lastAccessedAt: now };
    })().finally(() => {
      inFlightWakes.delete(key);
    });

    inFlightWakes.set(key, promise);
    return promise;
  }

  app.get('/healthz', (_req, res) => {
    res.status(200).json({ ok: true });
  });

  app.get('/api/previews', async (req, res, next) => {
    try {
      const filter = req.query.all === 'true' ? {} : { status: { $ne: 'DESTROYED' } };
      const query = Preview.find(filter);
      const list = typeof query.sort === 'function'
        ? await query.sort({ updatedAt: -1 }).lean()
        : await (typeof query.lean === 'function' ? query.lean() : query);
      res.json({ previews: list });
    } catch (err) {
      next(err);
    }
  });

  app.post('/api/previews/:id/wake', async (req, res, next) => {
    try {
      const query = Preview.findById(req.params.id);
      const preview = typeof query?.lean === 'function' ? await query.lean() : await query;
      if (!preview) return res.status(404).json({ error: 'Preview not found' });
      if (preview.status === 'DESTROYED') {
        return res.status(409).json({ error: 'Cannot wake a destroyed preview' });
      }
      const updated = await wakePreview(preview);
      res.json({ ok: true, preview: updated });
    } catch (err) {
      next(err);
    }
  });

  app.delete('/api/previews/:id', async (req, res, next) => {
    try {
      const query = Preview.findById(req.params.id);
      const preview = typeof query?.lean === 'function' ? await query.lean() : await query;
      if (!preview) return res.status(404).json({ error: 'Preview not found' });

      await destroyProject(preview.composeProject);
      await Preview.updateOne({ _id: preview._id }, { $set: { status: 'DESTROYED' } });
      res.json({ ok: true });
    } catch (err) {
      next(err);
    }
  });

  app.use(async (req, res, next) => {
    try {
      const reqHost = normalizeHost(req.headers.host);
      if (!reqHost) {
        return res.status(404).send(renderStatusPage({
          title: 'Preview Not Found',
          message: 'Missing Host header.',
        }));
      }

      const query = Preview.find({ status: { $in: ['BUILDING', 'RUNNING', 'SLEEPING'] } });
      const active = typeof query.lean === 'function' ? await query.lean() : await query;
      const preview = active.find((p) => normalizeHost(p.url) === reqHost);

      if (!preview) {
        return res.status(404).send(renderStatusPage({
          title: 'Preview Not Found',
          message: `No active or sleeping preview environment is registered for ${reqHost}.`,
        }));
      }

      if (preview.status === 'BUILDING') {
        return res.status(202).send(renderStatusPage({
          title: `Building PR #${preview.prNumber}...`,
          message: 'This preview environment is currently building. This page will refresh automatically.',
          refreshSeconds: 3,
        }));
      }

      if (preview.status === 'SLEEPING') {
        wakePreview(preview).catch((err) => {
          console.error(`Wake failed for PR #${preview.prNumber}:`, err.message);
        });
        return res.status(202).send(renderStatusPage({
          title: `Waking up PR #${preview.prNumber}...`,
          message: 'Containers were paused due to inactivity and are starting now. Refreshing shortly...',
          refreshSeconds: 2,
        }));
      }

      // Already RUNNING (e.g. Traefik routing cache catching up right after wake)
      res.setHeader('Cache-Control', 'no-store');
      return res.redirect(302, req.originalUrl || '/');
    } catch (err) {
      next(err);
    }
  });

  app.use((err, _req, res, _next) => {
    res.status(500).json({ error: err.message || 'Internal Server Error' });
  });

  return app;
}
