import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const currentDir = path.dirname(fileURLToPath(import.meta.url));
const defaultInfraDir = path.resolve(currentDir, '../../../../infra/traefik');

function parseEnv(contents) {
  return Object.fromEntries(
    contents
      .split(/\r?\n/)
      .filter((line) => line && !line.trimStart().startsWith('#'))
      .map((line) => {
        const separator = line.indexOf('=');
        return separator === -1
          ? [line.trim(), '']
          : [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
      }),
  );
}

function writeEnv(filePath, values) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const contents = `${Object.entries(values)
    .map(([key, value]) => `${key}=${value}`)
    .join('\n')}\n`;
  fs.writeFileSync(filePath, contents, { mode: 0o600 });
  if (process.platform !== 'win32') {
    fs.chmodSync(filePath, 0o600);
  }
}

function ensureNetwork(name, internal = false) {
  try {
    execFileSync('docker', ['network', 'inspect', name], { stdio: 'ignore' });
  } catch {
    const args = ['network', 'create'];
    if (internal) args.push('--internal');
    args.push(name);
    execFileSync('docker', args, { stdio: 'ignore' });
  }
}

/**
 * Bootstrap PRView credentials in `~/.prview/.env` and `infra/traefik/.env`,
 * and optionally create Docker networks and start the control plane.
 */
export async function setupCommand(options = {}) {
  const infraDir = path.resolve(options.infraDir || defaultInfraDir);
  const userEnvPath =
    options.userEnvPath ||
    path.join(options.homeDir || os.homedir(), '.prview', '.env');
  const infraEnvPath = path.join(infraDir, '.env');
  const keepCredentials = fs.existsSync(userEnvPath) && !options.force;

  if (!keepCredentials) {
    const mongoPort = options.mongoPort || 27017;
    const password = crypto.randomBytes(24).toString('hex');
    const adminToken = crypto.randomBytes(24).toString('hex');

    writeEnv(userEnvPath, {
      PRVIEW_MONGO_URI: `mongodb://prview:${password}@127.0.0.1:${mongoPort}/prview?authSource=admin`,
      PRVIEW_ADMIN_TOKEN: adminToken,
    });
    writeEnv(infraEnvPath, {
      PRVIEW_MONGO_ROOT_USERNAME: 'prview',
      PRVIEW_MONGO_ROOT_PASSWORD: password,
    });
    console.log(`Generated credentials in ${userEnvPath} and ${infraEnvPath}`);
  } else {
    if (!fs.existsSync(infraEnvPath)) {
      const existing = parseEnv(fs.readFileSync(userEnvPath, 'utf8'));
      const match = existing.PRVIEW_MONGO_URI?.match(/^mongodb:\/\/prview:([^@]+)@/);
      if (!match) throw new Error(`Cannot read MongoDB credentials from ${userEnvPath}`);
      writeEnv(infraEnvPath, {
        PRVIEW_MONGO_ROOT_USERNAME: 'prview',
        PRVIEW_MONGO_ROOT_PASSWORD: match[1],
      });
    }
    console.log(`Preserved existing credentials in ${userEnvPath} (pass --force to rotate).`);
  }

  if (!options.skipDocker) {
    ensureNetwork('proxy-net');
    ensureNetwork('socket-net', true);
    execFileSync('docker', ['compose', 'up', '-d'], {
      cwd: infraDir,
      stdio: 'inherit',
    });
  }

  return { userEnvPath, infraEnvPath, rotated: !keepCredentials };
}
