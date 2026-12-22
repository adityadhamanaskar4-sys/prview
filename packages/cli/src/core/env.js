import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * Load key=value pairs from `~/.prview/.env` (or `PRVIEW_ENV_FILE`) into `process.env`
 * without overwriting variables that are already defined in the environment.
 *
 * @param {string} [customPath]
 * @returns {string} Path checked
 */
export function loadPrviewEnv(customPath) {
  const envFile =
    customPath ||
    process.env.PRVIEW_ENV_FILE ||
    path.join(os.homedir(), '.prview', '.env');

  if (!fs.existsSync(envFile)) {
    return envFile;
  }

  const lines = fs.readFileSync(envFile, 'utf8').split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const separator = line.indexOf('=');
    if (separator === -1) continue;

    const key = line.slice(0, separator).trim();
    let value = line.slice(separator + 1).trim();
    if (!key) continue;

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }

  return envFile;
}
