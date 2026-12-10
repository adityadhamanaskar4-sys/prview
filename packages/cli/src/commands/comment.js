import { upsertPrComment } from '../core/githubBot.js';

/**
 * Parse "owner/repo" into { owner, repo }.
 * @param {string} slug
 * @returns {{ owner: string, repo: string }}
 */
export function parseRepoSlug(slug) {
  const parts = String(slug || '').split('/');
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new Error(`Invalid --repo "${slug}". Expected format: owner/repo`);
  }
  return { owner: parts[0], repo: parts[1] };
}

export async function commentCommand(options) {
  const prNumber = Number(options.pr);
  if (!prNumber || Number.isNaN(prNumber)) {
    throw new Error('A valid --pr <num> flag is required.');
  }

  const token = options.token || process.env.GITHUB_TOKEN;
  if (!token) {
    throw new Error('GitHub token is required via --token or GITHUB_TOKEN env var.');
  }

  const { owner, repo } = parseRepoSlug(options.repo || process.env.GITHUB_REPOSITORY);
  const ramUsage =
    options.ram !== undefined && options.ram !== '' ? `${options.ram} MiB` : undefined;

  const result = await upsertPrComment({
    token,
    owner,
    repo,
    prNumber,
    deploymentData: {
      status: options.status,
      previewUrl: options.url,
      commitSha: options.sha || process.env.GITHUB_SHA,
      ramUsage,
    },
  });

  console.log(`Updated PR #${prNumber} comment (${options.status}): ${result.html_url || result.id}`);
}
