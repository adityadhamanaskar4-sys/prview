import path from 'node:path';
import { loadPreviewConfig } from '../core/config.js';
import { generatePrCompose, getComposeProjectName } from '../core/composeGen.js';
import {
  checkMemoryHeadroom,
  getComposeRamUsageMb,
  runCompose,
  runHook,
} from '../core/dockerRunner.js';
import { pollHealthcheck } from '../core/healthpoller.js';
import { upsertPrComment } from '../core/githubBot.js';
import { Preview } from '../models/Preview.js';
import { connectDB, disconnectDB } from '../core/db.js';

async function notifyGithub(options, deploymentData) {
  const token = process.env.GITHUB_TOKEN;
  const repoSlug = options.repo || process.env.GITHUB_REPOSITORY;
  if (!options.notify || !token || !repoSlug || !repoSlug.includes('/')) {
    return;
  }
  const [owner, repo] = repoSlug.split('/');
  await upsertPrComment({
    token,
    owner,
    repo,
    prNumber: Number(options.pr),
    deploymentData,
  });
}

export async function deployCommand(options) {
  const prNumber = Number(options.pr);
  if (!prNumber || Number.isNaN(prNumber)) {
    throw new Error('A valid --pr <num> flag is required.');
  }

  const repoDir = path.resolve(options.dir || process.cwd());
  const commitSha = options.sha || process.env.GITHUB_SHA || 'local';
  const branch = options.branch || process.env.GITHUB_HEAD_REF || 'local';
  let previewRecord = null;

  await connectDB();

  try {
    // 1. Load config & check memory headroom (warn by default; block with --strict-memory)
    const config = loadPreviewConfig(repoDir);
    checkMemoryHeadroom({ block: Boolean(options.strictMemory) });

    const projectName = config.project;
    const repo = options.repo || process.env.GITHUB_REPOSITORY || projectName;
    const composeProject = getComposeProjectName(projectName, prNumber);

    // 2. Generate .prview/docker-compose.pr-<num>.yml
    const { outputPath: generatedFile, host } = generatePrCompose({
      repoDir,
      config,
      prNumber,
      domain: options.domain,
    });
    const previewUrl = `http://${host}`;

    // 3. Upsert Preview record in MongoDB with status: 'BUILDING'
    previewRecord = await Preview.findOneAndUpdate(
      { project: projectName, prNumber },
      {
        $set: {
          project: projectName,
          prNumber,
          composeProject,
          repo,
          branch,
          commitSha,
          url: previewUrl,
          status: 'BUILDING',
        },
      },
      { upsert: true, new: true }
    );

    // 4. Bring up containers
    console.log(`Deploying ${composeProject} (${projectName})...`);
    await runCompose(
      [
        '--project-directory',
        repoDir,
        '-p',
        composeProject,
        '-f',
        generatedFile,
        'up',
        '-d',
        '--build',
      ],
      repoDir
    );

    // 5. Poll healthcheck_path via Traefik (127.0.0.1 + Host header)
    const healthcheckPath = config.ingress.healthcheck_path || '/healthz';
    console.log(`Polling health endpoint: ${previewUrl}${healthcheckPath}`);
    await pollHealthcheck({
      host,
      port: 80,
      healthcheckPath,
      timeoutMs: (options.timeoutSec ? Number(options.timeoutSec) : 60) * 1000,
    });

    // 6. Run hooks.post_deploy if configured
    if (config.hooks?.post_deploy && (!config.security?.allow_post_deploy_hooks || !options.allowHooks)) {
      throw new Error('post_deploy is configured but disabled. Set security.allow_post_deploy_hooks=true and use --allow-hooks only for trusted repositories.');
    }
    if (config.hooks?.post_deploy) {
      console.log('Running post_deploy hook...');
      await runHook(config.hooks.post_deploy, composeProject, repoDir);
    }

    // 7. Measure container RAM usage (best-effort)
    let ramUsageMb = 0;
    try {
      ramUsageMb = await getComposeRamUsageMb(composeProject);
    } catch {
      ramUsageMb = 0;
    }

    // 8. Mark RUNNING and set TTL expiration
    const now = new Date();
    const maxTtlHours = config.lifecycle?.max_ttl_hours ?? 72;
    const ttlExpiresAt = new Date(now.getTime() + maxTtlHours * 60 * 60 * 1000);

    await Preview.findByIdAndUpdate(previewRecord._id, {
      $set: {
        status: 'RUNNING',
        url: previewUrl,
        ramUsageMb,
        lastAccessedAt: now,
        ttlExpiresAt,
      },
    });

    await notifyGithub(options, {
      status: 'Healthy',
      previewUrl,
      commitSha,
      ramUsage: `${ramUsageMb} MiB`,
    });

    console.log(`Preview PR #${prNumber} is RUNNING at ${previewUrl} (${ramUsageMb} MiB)`);
  } catch (error) {
    console.error(`Deploy failed for PR #${prNumber}:`, error.message);

    if (previewRecord?._id) {
      await Preview.findByIdAndUpdate(previewRecord._id, {
        $set: { status: 'FAILED' },
      });
    }
    await notifyGithub(options, {
      status: 'Failed',
      commitSha,
    }).catch(() => {});
    throw error;
  } finally {
    await disconnectDB();
  }
}
