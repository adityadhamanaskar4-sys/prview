import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';

const PROXY_NETWORK = 'proxy-net';

/**
 * Normalize a service's networks field into an array and ensure required networks are present.
 * @param {string[] | Record<string, unknown> | undefined} existing
 * @param {string[]} required
 * @returns {string[] | Record<string, unknown>}
 */
function mergeServiceNetworks(existing, required) {
  if (!existing) {
    return [...required];
  }
  if (Array.isArray(existing)) {
    const set = new Set([...existing, ...required]);
    return [...set];
  }
  const merged = { ...existing };
  for (const net of required) {
    if (!(net in merged)) {
      merged[net] = {};
    }
  }
  return merged;
}

/**
 * Normalize labels into a key-value map so Traefik labels merge cleanly.
 * @param {string[] | Record<string, string> | undefined} existing
 * @param {Record<string, string>} extra
 * @returns {Record<string, string>}
 */
function mergeLabels(existing, extra) {
  const result = {};
  if (Array.isArray(existing)) {
    for (const entry of existing) {
      const idx = entry.indexOf('=');
      if (idx !== -1) {
        result[entry.slice(0, idx)] = entry.slice(idx + 1);
      }
    }
  } else if (existing && typeof existing === 'object') {
    Object.assign(result, existing);
  }
  return { ...result, ...extra };
}

/**
 * Generate an isolated Compose file for a specific PR number.
 * Strips host `ports` and `container_name` to prevent collisions across concurrent PRs,
 * attaches the ingress service to `proxy-net`, and injects Traefik v3 routing labels.
 *
 * @param {object} params
 * @param {string} params.repoDir
 * @param {import('./config.js').PreviewConfigSchema['_output']} params.config
 * @param {number|string} params.prNumber
 * @param {string} [params.domain]
 * @returns {{ outputPath: string, host: string, composeYaml: string }}
 */
export function generatePrCompose({ repoDir, config, prNumber, domain }) {
  const composePath = path.resolve(repoDir, config.compose_file);
  if (!fs.existsSync(composePath)) {
    throw new Error(`Compose file not found: ${composePath}`);
  }

  const rawCompose = fs.readFileSync(composePath, 'utf8');
  const compose = yaml.load(rawCompose);

  if (!compose || typeof compose !== 'object' || !compose.services) {
    throw new Error(`Invalid Compose file (missing services): ${composePath}`);
  }

  const ingressName = config.ingress.service;
  if (!compose.services[ingressName]) {
    throw new Error(`Ingress service "${ingressName}" not found in ${config.compose_file}`);
  }

  const effectiveDomain = domain || config.domain || 'localhost';
  const host =
    effectiveDomain === 'localhost'
      ? `pr-${prNumber}.localhost`
      : `pr-${prNumber}.${config.project}.${effectiveDomain}`;

  const routerName = `prview-${config.project}-pr-${prNumber}`;
  const cloned = structuredClone(compose);

  for (const [serviceName, serviceDef] of Object.entries(cloned.services)) {
    if (!serviceDef || typeof serviceDef !== 'object') continue;

    // Strip host port bindings and fixed container names so concurrent PRs never collide.
    delete serviceDef.ports;
    delete serviceDef.container_name;

    if (serviceName === ingressName) {
      serviceDef.networks = mergeServiceNetworks(serviceDef.networks, ['default', PROXY_NETWORK]);
      serviceDef.labels = mergeLabels(serviceDef.labels, {
        'traefik.enable': 'true',
        'traefik.docker.network': PROXY_NETWORK,
        [`traefik.http.routers.${routerName}.rule`]: `Host(\`${host}\`)`,
        [`traefik.http.routers.${routerName}.entrypoints`]: 'web',
        [`traefik.http.services.${routerName}.loadbalancer.server.port`]: String(config.ingress.port),
      });
    }
  }

  cloned.networks = {
    ...(cloned.networks || {}),
    [PROXY_NETWORK]: {
      external: true,
    },
  };

  const outDir = path.join(repoDir, '.prview');
  fs.mkdirSync(outDir, { recursive: true });
  const outputPath = path.join(outDir, `docker-compose.pr-${prNumber}.yml`);
  const composeYaml = yaml.dump(cloned, { noRefs: true, lineWidth: -1 });
  fs.writeFileSync(outputPath, composeYaml, 'utf8');

  return { outputPath, host, composeYaml };
}
