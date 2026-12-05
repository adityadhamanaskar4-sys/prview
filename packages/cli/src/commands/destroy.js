import fs from 'node:fs/promises';
import path from 'node:path';
import { loadPreviewConfig } from '../core/config.js';
import { runCompose } from '../core/dockerRunner.js';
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
    const composeProject = preview?.composeProject || `pr-${prNumber}`;
    const generatedFile = path.join(repoDir, '.prview', `docker-compose.pr-${prNumber}.yml`);

    const fileExists = await fs
      .access(generatedFile)
      .then(() => true)
      .catch(() => false);

    if (fileExists) {
      console.log(`Tearing down ${composeProject}...`);
      await runCompose(
        [
          '--project-directory',
          repoDir,
          '-p',
          composeProject,
          '-f',
          generatedFile,
          'down',
          '-v',
          '--remove-orphans',
        ],
        repoDir
      );
    } else {
      console.warn(`Compose file not found at ${generatedFile}, skipping docker teardown.`);
    }

    await Preview.findOneAndUpdate(
      { project: projectName, prNumber },
      {
        $set: { status: 'DESTROYED' },
      }
    );

    console.log(`Preview PR #${prNumber} marked as DESTROYED.`);
  } finally {
    await disconnectDB();
  }
}
