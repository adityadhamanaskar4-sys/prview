import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import yaml from 'js-yaml';
import { loadPreviewConfig } from '../src/core/config.js';
import { generatePrCompose, getComposeProjectName } from '../src/core/composeGen.js';

function makeTempRepo(previewYaml, composeObj) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prview-test-'));
  fs.writeFileSync(path.join(dir, 'preview.yaml'), previewYaml, 'utf8');
  fs.writeFileSync(path.join(dir, 'docker-compose.yml'), yaml.dump(composeObj), 'utf8');
  return dir;
}

test('loadPreviewConfig validates preview.yaml and applies defaults', () => {
  const dir = makeTempRepo(
    `
version: 1
project: mern-task-tracker
ingress:
  service: client
  port: 5173
`,
    { services: { client: { image: 'node:22' } } }
  );

  const cfg = loadPreviewConfig(dir);
  assert.equal(cfg.project, 'mern-task-tracker');
  assert.equal(cfg.compose_file, 'docker-compose.yml');
  assert.equal(cfg.ingress.healthcheck_path, '/healthz');
  assert.equal(cfg.lifecycle.idle_sleep_minutes, 30);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('generatePrCompose strips ports and container_name and injects Traefik labels', () => {
  const dir = makeTempRepo(
    `
version: 1
project: mern-demo
compose_file: docker-compose.yml
ingress:
  service: client
  port: 5173
  healthcheck_path: /healthz
`,
    {
      services: {
        client: {
          build: './client',
          container_name: 'demo-client',
          ports: ['5173:5173'],
          depends_on: ['server'],
        },
        server: {
          build: './server',
          container_name: 'demo-server',
          ports: ['5000:5000'],
          depends_on: ['mongo'],
        },
        mongo: {
          image: 'mongo:7',
          container_name: 'demo-mongo',
          ports: ['27017:27017'],
        },
      },
    }
  );

  const config = loadPreviewConfig(dir);
  const { outputPath, host, composeYaml } = generatePrCompose({
    repoDir: dir,
    config,
    prNumber: 42,
  });

  assert.equal(host, 'pr-42.localhost');
  assert.ok(fs.existsSync(outputPath));

  const generated = yaml.load(composeYaml);
  for (const svc of Object.values(generated.services)) {
    assert.equal(svc.ports, undefined);
    assert.equal(svc.container_name, undefined);
  }

  assert.deepEqual(generated.services.client.networks, ['default', 'proxy-net']);
  assert.equal(generated.services.client.labels['traefik.enable'], 'true');
  assert.equal(generated.services.client.labels['traefik.docker.network'], 'proxy-net');
  assert.equal(
    generated.services.client.labels['traefik.http.routers.prview-mern-demo-pr-42.rule'],
    'Host(`pr-42.localhost`)'
  );
  assert.equal(
    generated.services.client.labels['traefik.http.services.prview-mern-demo-pr-42.loadbalancer.server.port'],
    '5173'
  );
  assert.equal(generated.networks['proxy-net'].external, true);

  fs.rmSync(dir, { recursive: true, force: true });
});

test('getComposeProjectName isolates identical PR numbers across projects', () => {
  assert.equal(getComposeProjectName('frontend', 42), 'prview-frontend-pr-42');
  assert.notEqual(getComposeProjectName('frontend', 42), getComposeProjectName('backend', 42));
});

test('generatePrCompose rejects host escape Compose settings', () => {
  const dir = makeTempRepo(
    `
version: 1
project: unsafe-demo
ingress:
  service: client
  port: 80
`,
    {
      services: {
        client: {
          image: 'nginx:latest',
          privileged: true,
          volumes: ['/var/run/docker.sock:/var/run/docker.sock'],
        },
      },
    }
  );

  const config = loadPreviewConfig(dir);
  assert.throws(
    () => generatePrCompose({ repoDir: dir, config, prNumber: 1 }),
    /unsupported isolation-sensitive field|absolute host path or Docker socket/,
  );
  fs.rmSync(dir, { recursive: true, force: true });
});

test('generatePrCompose enforces lifecycle.memory_limit and security.auth_mode basic', () => {
  const dir = makeTempRepo(
    `
version: 1
project: secure-demo
ingress:
  service: client
  port: 80
lifecycle:
  memory_limit: "512m"
security:
  auth_mode: basic
`,
    {
      services: {
        client: { image: 'nginx:alpine' },
        api: { image: 'node:22-alpine' },
      },
    }
  );

  const config = loadPreviewConfig(dir);
  const prevUsers = process.env.PRVIEW_BASIC_AUTH_USERS;
  delete process.env.PRVIEW_BASIC_AUTH_USERS;

  try {
    assert.throws(
      () => generatePrCompose({ repoDir: dir, config, prNumber: 5 }),
      /PRVIEW_BASIC_AUTH_USERS is not set/
    );

    const { composeYaml } = generatePrCompose({
      repoDir: dir,
      config,
      prNumber: 5,
      basicAuthUsers: 'admin:$apr1$test$hash',
    });

    const generated = yaml.load(composeYaml);
    assert.equal(generated.services.client.mem_limit, '512m');
    assert.equal(generated.services.api.mem_limit, '512m');
    assert.equal(
      generated.services.client.labels['traefik.http.middlewares.prview-secure-demo-pr-5-auth.basicauth.users'],
      'admin:$apr1$test$hash'
    );
    assert.equal(
      generated.services.client.labels['traefik.http.routers.prview-secure-demo-pr-5.middlewares'],
      'prview-secure-demo-pr-5-auth'
    );
  } finally {
    if (prevUsers !== undefined) process.env.PRVIEW_BASIC_AUTH_USERS = prevUsers;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
