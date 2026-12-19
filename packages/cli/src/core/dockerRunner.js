import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

const DEFAULT_MEMORY_THRESHOLD = 0.85; // 85%

export function getSafeChildEnv() {
  const safeEnv = { ...process.env };
  for (const name of [
    'GITHUB_TOKEN',
    'GH_TOKEN',
    'GITHUB_OAUTH_TOKEN',
    'ACTIONS_RUNTIME_TOKEN',
    'ACTIONS_ID_TOKEN_REQUEST_TOKEN',
    'ACTIONS_ID_TOKEN_REQUEST_URL',
  ]) {
    delete safeEnv[name];
  }
  return safeEnv;
}

/*
 * Checks current host memory usage and warns or throws if it exceeds the threshold.
 *
 * @param {Object} [options]
 * @param {number} [options.threshold=0.85] - Usage ratio (0 to 1) before triggering action.
 * @param {boolean} [options.block=false] - If true, throws an Error instead of logging a warning.
 * @returns {{ totalMem: number, freeMem: number, usedRatio: number, isExceeded: boolean }}
 */
export function checkMemoryHeadroom({ threshold = DEFAULT_MEMORY_THRESHOLD, block = false } = {}) {
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const usedRatio = usedMem / totalMem;
  const usedPercent = (usedRatio * 100).toFixed(1);
  const thresholdPercent = (threshold * 100).toFixed(0);
  const isExceeded = usedRatio > threshold;

  if (isExceeded) {
    const message = `Host memory usage is at ${usedPercent}%, exceeding the ${thresholdPercent}% safety threshold.`;
    if (block) {
      throw new Error(`[Memory Guardrail Blocked] ${message}`);
    }
    console.warn(`[Memory Guardrail Warning] ${message}`);
  }

  return {
    totalMem,
    freeMem,
    usedRatio,
    isExceeded,
  };
}

/*
 * Wraps `docker compose` execution in a Promise with inherited stdio.
 *
 * @param {string[]} args - Arguments passed to `docker compose` (e.g., ['up', '-d']).
 * @param {string} cwd - Working directory where the compose file resides.
 * @returns {Promise<void>}
 */
export function runCompose(args, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', ['compose', ...args], {
      cwd,
      stdio: 'inherit',
      env: getSafeChildEnv(),
    });

    child.on('error', (err) => {
      reject(new Error(`Failed to spawn docker compose: ${err.message}`));
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`docker compose exited with code ${code}`));
      }
    });
  });
}

/*
 * Substitutes `{project}` in a hook command template and executes it via the shell.
 *
 * @param {string} commandTemplate - Shell command template (e.g., "echo Deployed {project}").
 * @param {string} composeProject - The Compose project name to substitute.
 * @param {string} cwd - Working directory for hook execution.
 * @returns {Promise<void>}
 */
export function runHook(commandTemplate, composeProject, cwd) {
  if (!commandTemplate) {
    return Promise.resolve();
  }

  const resolvedCommand = commandTemplate
    .replace(/\{\{project\}\}/g, composeProject)
    .replace(/\{project\}/g, composeProject);

  return new Promise((resolve, reject) => {
    const child = spawn(resolvedCommand, {
      cwd,
      stdio: 'inherit',
      shell: true,
      env: getSafeChildEnv(),
    });

    child.on('error', (err) => {
      reject(new Error(`Hook execution failed to start: ${err.message}`));
    });

    child.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Hook command exited with code ${code}: ${resolvedCommand}`));
      }
    });
  });
}

/**
 * Parse a single `docker stats` MemUsage string (e.g. "123.4MiB / 7.65GiB") into MiB.
 * @param {string} memUsageStr
 * @returns {number}
 */
export function parseMemUsageToMb(memUsageStr) {
  if (!memUsageStr || typeof memUsageStr !== 'string') return 0;
  const usedPart = memUsageStr.split('/')[0].trim();
  const match = usedPart.match(/^([\d.]+)\s*(B|KiB|KB|MiB|MB|GiB|GB)$/i);
  if (!match) return 0;

  const value = Number(match[1]);
  const unit = match[2].toLowerCase();

  switch (unit) {
    case 'b':
      return value / (1024 * 1024);
    case 'kib':
    case 'kb':
      return value / 1024;
    case 'mib':
    case 'mb':
      return value;
    case 'gib':
    case 'gb':
      return value * 1024;
    default:
      return 0;
  }
}

/**
 * Measure total live RAM usage (in MiB) across all containers in a Compose project.
 * @param {string} composeProject
 * @returns {Promise<number>}
 */
export async function getComposeRamUsageMb(composeProject) {
  const { stdout: psOut } = await execFileAsync('docker', [
    'ps',
    '-q',
    '--filter',
    `label=com.docker.compose.project=${composeProject}`,
  ]);

  const containerIds = psOut
    .split(/\r?\n/)
    .map((id) => id.trim())
    .filter(Boolean);

  if (containerIds.length === 0) {
    return 0;
  }

  const { stdout: statsOut } = await execFileAsync('docker', [
    'stats',
    '--no-stream',
    '--format',
    '{{.MemUsage}}',
    ...containerIds,
  ]);

  const totalMb = statsOut
    .split(/\r?\n/)
    .map((line) => parseMemUsageToMb(line.trim()))
    .reduce((sum, mb) => sum + mb, 0);

  return Math.round(totalMb * 10) / 10;
}
