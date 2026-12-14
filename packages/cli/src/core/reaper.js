import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Octokit } from '@octokit/rest';

const execFileAsync = promisify(execFile);
export const DEFAULT_IDLE_MINUTES = 30;
export const DEFAULT_ACCESS_LOG = 'infra/traefik/logs/access.log';

export function parseIdleMinutes(argv = process.argv.slice(2)) {
  const argument = argv.find((value) => value === '--idle-minutes' || value.startsWith('--idle-minutes='));
  if (!argument) return DEFAULT_IDLE_MINUTES;

  const value = argument === '--idle-minutes'
    ? argv[argv.indexOf(argument) + 1]
    : argument.slice('--idle-minutes='.length);
  const minutes = Number(value);
  if (!value || !Number.isFinite(minutes) || minutes < 0) {
    throw new Error('--idle-minutes must be a non-negative number');
  }
  return minutes;
}

function normalizeHost(value) {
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

export function parseAccessLog(contents) {
  const latestByHost = new Map();

  for (const line of contents.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (typeof entry.RequestHost !== 'string') continue;
      const host = normalizeHost(entry.RequestHost);
      const timestamp = Date.parse(entry.StartUTC || entry.time);
      if (!host || !Number.isFinite(timestamp)) continue;

      const previous = latestByHost.get(host);
      if (!previous || timestamp > previous.getTime()) {
        latestByHost.set(host, new Date(timestamp));
      }
    } catch {
      // Ignore malformed or partially-written log lines.
    }
  }

  return latestByHost;
}

function getPreviewHost(preview) {
  for (const value of [preview.RequestHost, preview.requestHost, preview.host, preview.hostname, preview.domain, preview.url]) {
    if (typeof value !== 'string') continue;
    const host = normalizeHost(value);
    if (host) return host;
  }
  return null;
}

function getComposeProject(preview) {
  return preview.composeProject || preview.composeProjectName;
}

async function runComposeProject(project, action, ...args) {
  if (typeof project !== 'string' || !project.trim()) {
    throw new Error('Active preview is missing its compose project name');
  }
  await execFileAsync('docker', ['compose', '-p', project, action, ...args]);
}

export async function stopComposeProject(project) {
  await runComposeProject(project, 'stop');
}

export async function destroyComposeProject(project) {
  await runComposeProject(project, 'down', '-v', '--remove-orphans');
}

async function findPreviews(Preview, status) {
  const query = Preview.find({ status });
  return typeof query.lean === 'function' ? query.lean() : query;
}

async function findActivePreviews(Preview) {
  const query = Preview.find({ status: { $in: ['RUNNING', 'SLEEPING'] } });
  return typeof query.lean === 'function' ? query.lean() : query;
}

function getRepoCoordinates(preview, fallbackRepo) {
  const repoSlug = preview.repo || fallbackRepo;
  const [owner, repo, ...extra] = typeof repoSlug === 'string' ? repoSlug.split('/') : [];
  if (!owner || !repo || extra.length) {
    throw new Error(`Active preview ${preview._id} is missing a valid GitHub repository (owner/repo)`);
  }
  return { owner, repo };
}

async function markDestroyed(Preview, preview, destroyProject) {
  await destroyProject(getComposeProject(preview));
  const result = await Preview.updateOne(
    { _id: preview._id, status: { $in: ['RUNNING', 'SLEEPING'] } },
    { $set: { status: 'DESTROYED' } },
  );
  return result.modifiedCount === undefined || result.modifiedCount > 0;
}

/** Refresh access times, sleep idle previews, and destroy expired or closed-PR previews. */
export async function reapPreviews({
  Preview,
  idleMinutes = DEFAULT_IDLE_MINUTES,
  logPath = DEFAULT_ACCESS_LOG,
  dryRun = false,
  now = new Date(),
  stopProject = stopComposeProject,
  destroyProject = destroyComposeProject,
  token = process.env.GITHUB_TOKEN,
  octokit: providedOctokit,
} = {}) {
  if (!Preview) throw new TypeError('Preview model is required');
  idleMinutes = Number(idleMinutes);
  if (!Number.isFinite(idleMinutes) || idleMinutes < 0) {
    throw new Error('idleMinutes must be a non-negative number');
  }

  let logContents = '';
  try {
    logContents = await fs.readFile(logPath, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  const accessByHost = parseAccessLog(logContents);
  const foundRunning = await findPreviews(Preview, 'RUNNING');
  const running = dryRun ? foundRunning.map((preview) => ({ ...preview })) : foundRunning;

  for (const preview of running) {
    const accessedAt = accessByHost.get(getPreviewHost(preview));
    if (!accessedAt) continue;
    if (dryRun) {
      if (!preview.lastAccessedAt || accessedAt > new Date(preview.lastAccessedAt)) {
        preview.lastAccessedAt = accessedAt;
      }
    } else {
      await Preview.updateOne(
        { _id: preview._id, status: 'RUNNING' },
        { $max: { lastAccessedAt: accessedAt } },
      );
    }
  }

  // Read again so the idle decision includes timestamps refreshed from this log.
  const refreshed = dryRun ? running : await findPreviews(Preview, 'RUNNING');
  const cutoff = new Date(new Date(now).getTime() - idleMinutes * 60_000);
  const slept = [];

  for (const preview of refreshed) {
    const lastAccess = preview.lastAccessedAt || preview.createdAt || preview.startedAt || preview.deployedAt;
    if (!lastAccess || new Date(lastAccess) > cutoff) continue;

    if (dryRun) {
      slept.push(preview._id);
    } else {
      await stopProject(getComposeProject(preview));
      const result = await Preview.updateOne(
        { _id: preview._id, status: 'RUNNING' },
        { $set: { status: 'SLEEPING' } },
      );
      if (result.modifiedCount === undefined || result.modifiedCount > 0) slept.push(preview._id);
    }
  }

  const active = await findActivePreviews(Preview);
  const octokit = token ? (providedOctokit || new Octokit({ auth: token })) : null;
  const destroyed = [];
  const nowMs = new Date(now).getTime();

  for (const preview of active) {
    const ttlExpiresAt = preview.ttlExpiresAt ? new Date(preview.ttlExpiresAt).getTime() : NaN;
    const ttlExpired = Number.isFinite(ttlExpiresAt) && ttlExpiresAt <= nowMs;
    let githubClosed = false;

    if (octokit) {
      const { owner, repo } = getRepoCoordinates(preview, process.env.GITHUB_REPOSITORY);
      const { data } = await octokit.rest.pulls.get({
        owner,
        repo,
        pull_number: preview.prNumber,
      });
      githubClosed = data.state === 'closed';
    }

    if (ttlExpired || githubClosed) {
      if (dryRun) {
        destroyed.push(preview._id);
      } else if (await markDestroyed(Preview, preview, destroyProject)) {
        destroyed.push(preview._id);
      }
    }
  }

  return { updated: accessByHost.size, slept, destroyed, dryRun };
}
