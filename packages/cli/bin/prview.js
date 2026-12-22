#!/usr/bin/env node
import { Command } from 'commander';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPreviewConfig } from '../src/core/config.js';
import { generatePrCompose } from '../src/core/composeGen.js';
import { deployCommand } from '../src/commands/deploy.js';
import { destroyCommand } from '../src/commands/destroy.js';
import { lsCommand } from '../src/commands/ls.js';
import { commentCommand } from '../src/commands/comment.js';
import { reapCommand } from '../src/commands/reap.js';
import { serveCommand } from '../src/commands/serve.js';
import { setupCommand } from '../src/commands/setup.js';
import { DEFAULT_ACCESS_LOG, DEFAULT_IDLE_MINUTES } from '../src/core/reaper.js';
import { loadPrviewEnv } from '../src/core/env.js';

loadPrviewEnv();

const program = new Command();
const cliDir = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const defaultInfraDir = path.resolve(cliDir, '../../infra/traefik');

program
  .name('prview')
  .description('Self-hosted ephemeral Pull-Request preview CLI')
  .version('0.1.0');

program
  .command('gen')
  .description('Generate an isolated Docker Compose file for a PR')
  .requiredOption('--pr <number>', 'Pull Request number')
  .option('--dir <path>', 'Repository root directory', process.cwd())
  .option('--domain <domain>', 'Override preview base domain')
  .action((opts) => {
    const repoDir = path.resolve(opts.dir);
    const config = loadPreviewConfig(repoDir);
    const { outputPath, host } = generatePrCompose({
      repoDir,
      config,
      prNumber: opts.pr,
      domain: opts.domain,
    });
    console.log(`Generated: ${outputPath}`);
    console.log(`Preview Host: http://${host}`);
  });

program
  .command('deploy')
  .description('Build, start, healthcheck, and register a PR preview environment')
  .requiredOption('--pr <number>', 'Pull Request number')
  .option('--sha <sha>', 'Git commit SHA')
  .option('--branch <branch>', 'Git branch name')
  .option('--repo <repo>', 'Repository slug (owner/name)')
  .option('--dir <path>', 'Repository root directory', process.cwd())
  .option('--domain <domain>', 'Override preview base domain')
  .option('--timeout-sec <seconds>', 'Healthcheck timeout in seconds', '60')
  .option('--strict-memory', 'Block deployment if host memory usage exceeds 85%', false)
  .option('--notify', 'Update sticky GitHub PR comment (requires GITHUB_TOKEN)', false)
  .option('--allow-hooks', 'Allow the repository post_deploy shell hook (trusted repositories only)', false)
  .action(async (opts) => {
    await deployCommand(opts);
  });

program
  .command('destroy')
  .description('Tear down a PR preview stack and mark it DESTROYED')
  .requiredOption('--pr <number>', 'Pull Request number')
  .option('--dir <path>', 'Repository root directory', process.cwd())
  .option('--repo <repo>', 'Repository slug (owner/name)')
  .option('--notify', 'Update sticky GitHub PR comment (requires GITHUB_TOKEN)', false)
  .action(async (opts) => {
    await destroyCommand(opts);
  });

program
  .command('comment')
  .description('Create or update the sticky PR preview status comment on GitHub')
  .requiredOption('--pr <number>', 'Pull Request number')
  .requiredOption('--status <status>', 'Status: Building..., Healthy, Sleeping, Destroyed, Failed')
  .option('--repo <repo>', 'Repository slug (owner/name)')
  .option('--url <url>', 'Preview URL')
  .option('--sha <sha>', 'Git commit SHA')
  .option('--ram <mb>', 'Container RAM usage in MiB')
  .option('--token <token>', 'GitHub token (defaults to GITHUB_TOKEN env var)')
  .action(async (opts) => {
    await commentCommand(opts);
  });

program
  .command('ls')
  .description('List PR preview environments from MongoDB state')
  .option('--all', 'Include DESTROYED previews')
  .action(async (opts) => {
    await lsCommand(opts);
  });

program
  .command('reap')
  .description('Sleep idle previews and destroy expired or closed-PR previews')
  .option('--log-path <path>', 'Traefik JSON access log path', DEFAULT_ACCESS_LOG)
  .option('--idle-minutes <minutes>', 'Idle time before stopping a running preview', String(DEFAULT_IDLE_MINUTES))
  .option('--dry-run', 'Report actions without changing previews or containers', false)
  .action(async (opts) => {
    await reapCommand(opts);
  });

program
  .command('serve')
  .description('Start the wake-on-request proxy and dashboard REST API')
  .option('--port <port>', 'Port to listen on', '3001')
  .option('--bind <host>', 'Host/interface to bind (use a private interface on build servers)')
  .option('--healthcheck-path <path>', 'Healthcheck path to poll when waking previews', '/healthz')
  .action(async (opts) => {
    await serveCommand(opts);
  });

program
  .command('setup')
  .description('Set up preview infrastructure')
  .option('--infra-dir <path>', 'Infrastructure directory', defaultInfraDir)
  .option('--mongo-port <port>', 'MongoDB port', '27017')
  .option('--force', 'Overwrite existing .env credentials', false)
  .option('--skip-docker', 'Write .env files only', false)
  .action(async (opts) => {
    await setupCommand(opts);
  });

program.parseAsync(process.argv).catch((err) => {
  console.error(err.message);
  process.exit(1);
});
