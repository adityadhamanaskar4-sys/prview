import fs from 'node:fs/promises';
import path from 'node:path';
import { loadPreviewConfig } from '../core/config.js';
import { getComposeProjectName } from '../core/composeGen.js';
import { runCompose } from '../core/dockerRunner.js';
import { upsertPrComment } from '../core/githubBot.js';
import { Preview } from '../models/Preview.js';
import { connectDB, disconnectDB } from '../core/db.js';

export async function destroyCommand(options) {
  const prNumber = Number(options.pr);
  if (!prNumber || Number.isNaN(prNumber)) {
    throw new Error('A valid --pr <num> flag is required.');
  }

  const repoDir = path.resolve(options.dir || process.cwd());
  await connectDB();

  try {
    const config = loadPreviewConfig(repoDir);
    const projectName = config.project;

    const preview = await Preview.findOne({ project: projectName, prNumber });
    const composeProject = preview?.composeProject || getComposeProjectName(projectName, prNumber);
    const generatedFile = path.join(repoDir, '.prview', `docker-compose.pr-${prNumber}.yml`);

    const fileExists = await fs
      .access(generatedFile)
      .then(() => true)
      .catch(() => false);

    const composeArgs = fileExists
      ? [
          '--project-directory',
          repoDir,
          '-p',
          composeProject,
          '-f',
          generatedFile,
          'down',
          '-v',
          '--remove-orphans',
        ]
      : ['-p', composeProject, 'down', '-v', '--remove-orphans'];

    console.log(`Tearing down ${composeProject}...`);
    await runCompose(composeArgs, repoDir);

    await Preview.findOneAndUpdate(
      { project: projectName, prNumber },
      {
        $set: { status: 'DESTROYED' },
      }
    );

    const token = process.env.GITHUB_TOKEN;
    const repoSlug = options.repo || process.env.GITHUB_REPOSITORY || preview?.repo;
    if (options.notify && token && repoSlug && repoSlug.includes('/')) {
      const [owner, repo] = repoSlug.split('/');
      await upsertPrComment({
        token,
        owner,
        repo,
        prNumber,
        deploymentData: {
          status: 'Destroyed',
          previewUrl: preview?.url,
          commitSha: preview?.commitSha,
        },
      });
    }

    console.log(`Preview PR #${prNumber} marked as DESTROYED.`);
  } finally {
    await disconnectDB();
  }
}
