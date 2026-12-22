import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';

const PROXY_NETWORK = 'proxy-net';

const UNSAFE_SERVICE_FIELDS = [
  'privileged',
  'network_mode',
  'pid',
  'ipc',
  'cap_add',
  'devices',
  'security_opt',
  'userns_mode',
  'volumes_from',
];

export function getComposeProjectName(project, prNumber) {
  return `prview-${project}-pr-${prNumber}`;
}

function isAbsoluteHostPath(value) {
  return typeof value === 'string' && (
    value.startsWith('/') ||
    value.startsWith('\\\\') ||
    /^[A-Za-z]:[\\/]/.test(value)
  );
}

function parseVolumeSource(volume) {
  if (typeof volume !== 'string') return volume && typeof volume === 'object' ? volume.source : undefined;
  if (/^[A-Za-z]:[\\/]/.test(volume)) {
    const separator = volume.indexOf(':', 2);
    return separator === -1 ? volume : volume.slice(0, separator);
  }
  return volume.split(':')[0];
}

function isRepoRelativePath(value) {
  return typeof value === 'string' && (value === '.' || value.startsWith('./') || value.startsWith('../') || value.includes('/') || value.includes('\\'));
}

function validateServiceIsolation(repoDir, serviceName, serviceDef) {
  for (const field of UNSAFE_SERVICE_FIELDS) {
    if (serviceDef[field] !== undefined) {
      throw new Error(`Service "${serviceName}" uses unsupported isolation-sensitive field "${field}"`);
    }
  }

  if (Array.isArray(serviceDef.extra_hosts) && serviceDef.extra_hosts.some((entry) => String(entry).includes('host-gateway'))) {
    throw new Error(`Service "${serviceName}" cannot use host-gateway extra_hosts`);
  }

  if (serviceDef.build && typeof serviceDef.build === 'object') {
    if (serviceDef.build.privileged || serviceDef.build.network === 'host' || serviceDef.build.extra_hosts) {
      throw new Error(`Service "${serviceName}" uses unsupported host access in build configuration`);
    }
  }

  if (!Array.isArray(serviceDef.volumes)) return;
  for (const volume of serviceDef.volumes) {
    const source = parseVolumeSource(volume);
    if (isAbsoluteHostPath(source) || String(source || '').toLowerCase().includes('docker.sock')) {
      throw new Error(`Service "${serviceName}" cannot mount an absolute host path or Docker socket`);
    }
    if (isRepoRelativePath(source)) {
      const resolved = path.resolve(repoDir, source);
      const relative = path.relative(repoDir, resolved);
      if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
        throw new Error(`Service "${serviceName}" volume path must stay within the repository`);
      }
    }
  }
}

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
  for (const key of Object.keys(result)) {
    if (key.toLowerCase().startsWith('traefik.')) delete result[key];
  }
  return { ...result, ...extra };
}

function validateExternalNetworks(compose) {
  for (const [networkName, networkDef] of Object.entries(compose.networks || {})) {
    if (networkName !== PROXY_NETWORK && networkDef && typeof networkDef === 'object' && networkDef.external) {
      throw new Error(`External network "${networkName}" is not allowed for preview isolation`);
    }
  }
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
 * @param {string} [params.basicAuthUsers]
 * @returns {{ outputPath: string, host: string, composeYaml: string }}
 */
export function generatePrCompose({ repoDir, config, prNumber, domain, basicAuthUsers }) {
  const composePath = path.resolve(repoDir, config.compose_file);
  if (!fs.existsSync(composePath)) {
    throw new Error(`Compose file not found: ${composePath}`);
  }

  const rawCompose = fs.readFileSync(composePath, 'utf8');
  const compose = yaml.load(rawCompose);

  if (!compose || typeof compose !== 'object' || !compose.services) {
    throw new Error(`Invalid Compose file (missing services): ${composePath}`);
  }

  validateExternalNetworks(compose);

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
  const memoryLimit = config.lifecycle?.memory_limit;
  const authMode = config.security?.auth_mode || 'none';
  const effectiveBasicAuthUsers = basicAuthUsers ?? process.env.PRVIEW_BASIC_AUTH_USERS;

  if (authMode === 'basic' && !effectiveBasicAuthUsers) {
    throw new Error('security.auth_mode is "basic" but PRVIEW_BASIC_AUTH_USERS is not set');
  }

  for (const [serviceName, serviceDef] of Object.entries(cloned.services)) {
    if (!serviceDef || typeof serviceDef !== 'object') continue;

    validateServiceIsolation(repoDir, serviceName, serviceDef);

    // Strip host port bindings and fixed container names so concurrent PRs never collide.
    delete serviceDef.ports;
    delete serviceDef.container_name;

    if (memoryLimit && !serviceDef.mem_limit) {
      serviceDef.mem_limit = memoryLimit;
    }

    if (serviceName === ingressName) {
      serviceDef.networks = mergeServiceNetworks(serviceDef.networks, ['default', PROXY_NETWORK]);
      const traefikLabels = {
        'traefik.enable': 'true',
        'traefik.docker.network': PROXY_NETWORK,
        [`traefik.http.routers.${routerName}.rule`]: `Host(\`${host}\`)`,
        [`traefik.http.routers.${routerName}.entrypoints`]: 'web',
        [`traefik.http.services.${routerName}.loadbalancer.server.port`]: String(config.ingress.port),
      };

      if (authMode === 'basic') {
        const middlewareName = `${routerName}-auth`;
        traefikLabels[`traefik.http.middlewares.${middlewareName}.basicauth.users`] = effectiveBasicAuthUsers;
        traefikLabels[`traefik.http.routers.${routerName}.middlewares`] = middlewareName;
      }

      serviceDef.labels = mergeLabels(serviceDef.labels, traefikLabels);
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
