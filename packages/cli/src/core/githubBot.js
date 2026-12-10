import { Octokit } from '@octokit/rest';

export const COMMENT_MARKER = '<!-- prview-bot-comment -->';

/**
 * Formats the PR deployment status into a clean Markdown table with a hidden HTML marker.
 *
 * @param {Object} params
 * @param {'Building...' | 'Healthy' | 'Sleeping' | 'Destroyed' | 'Failed'} params.status
 * @param {string} [params.previewUrl]
 * @param {string} [params.commitSha]
 * @param {string} [params.ramUsage]
 * @param {Date | string} [params.updatedAt]
 * @returns {string}
 */
export function formatPrComment({
  status,
  previewUrl,
  commitSha,
  ramUsage,
  updatedAt = new Date(),
}) {
  const statusBadges = {
    'Building...': '🟡 **Building...**',
    Healthy: '🟢 **Healthy**',
    Sleeping: '💤 **Sleeping**',
    Destroyed: '🗑️ **Destroyed**',
    Failed: '🔴 **Failed**',
  };

  const formattedStatus = statusBadges[status] || status;

  const formattedUrl =
    status === 'Healthy' && previewUrl
      ? `[${previewUrl}](${previewUrl})`
      : previewUrl
        ? `~${previewUrl}~`
        : '_Pending_';

  const shortSha = commitSha ? `\`${commitSha.slice(0, 7)}\`` : '_N/A_';
  const formattedRam = ramUsage || '_N/A_';
  const timestamp =
    updatedAt instanceof Date ? updatedAt.toISOString() : updatedAt;

  return `${COMMENT_MARKER}
### 🚀 PR Preview Environment

| Attribute | Details |
| :--- | :--- |
| **Status** | ${formattedStatus} |
| **Preview URL** | ${formattedUrl} |
| **Commit** | ${shortSha} |
| **RAM Usage** | ${formattedRam} |
| **Last Updated** | ${timestamp} |
`;
}

/**
 * Finds an existing PR preview comment using COMMENT_MARKER and updates it,
 * or creates a new comment if none exists.
 *
 * @param {Object} params
 * @param {Octokit} [params.octokit] - Optional pre-configured Octokit instance
 * @param {string} [params.token] - GitHub token (used if octokit instance is not provided)
 * @param {string} params.owner - Repository owner
 * @param {string} params.repo - Repository name
 * @param {number} params.prNumber - Pull request number
 * @param {Object} params.deploymentData - Data passed to formatPrComment
 * @returns {Promise<Object>} GitHub API response data for the created/updated comment
 */
export async function upsertPrComment({
  octokit: providedOctokit,
  token,
  owner,
  repo,
  prNumber,
  deploymentData,
}) {
  const octokit = providedOctokit || new Octokit({ auth: token });
  const body = formatPrComment(deploymentData);

  const { data: comments } = await octokit.rest.issues.listComments({
    owner,
    repo,
    issue_number: prNumber,
    per_page: 100,
  });

  const existingComment = comments.find(
    (comment) => comment.body && comment.body.includes(COMMENT_MARKER)
  );

  if (existingComment) {
    const { data } = await octokit.rest.issues.updateComment({
      owner,
      repo,
      comment_id: existingComment.id,
      body,
    });
    return data;
  }

  const { data } = await octokit.rest.issues.createComment({
    owner,
    repo,
    issue_number: prNumber,
    body,
  });
  return data;
}