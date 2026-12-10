import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COMMENT_MARKER,
  formatPrComment,
  upsertPrComment,
} from '../src/core/githubBot.js';
import { parseMemUsageToMb } from '../src/core/dockerRunner.js';
import { parseRepoSlug } from '../src/commands/comment.js';

test('formatPrComment renders Building, Healthy, Failed, and Destroyed states with marker', () => {
  const building = formatPrComment({ status: 'Building...', commitSha: 'abcdef123456' });
  assert.ok(building.includes(COMMENT_MARKER));
  assert.ok(building.includes('Building...'));
  assert.ok(building.includes('`abcdef1`'));

  const healthy = formatPrComment({
    status: 'Healthy',
    previewUrl: 'http://pr-42.localhost',
    commitSha: '1234567890',
    ramUsage: '128.5 MiB',
  });
  assert.ok(healthy.includes('[http://pr-42.localhost](http://pr-42.localhost)'));
  assert.ok(healthy.includes('128.5 MiB'));

  const failed = formatPrComment({ status: 'Failed', commitSha: 'deadbeef' });
  assert.ok(failed.includes('Failed'));

  const destroyed = formatPrComment({
    status: 'Destroyed',
    previewUrl: 'http://pr-42.localhost',
  });
  assert.ok(destroyed.includes('Destroyed'));
  assert.ok(destroyed.includes('~http://pr-42.localhost~'));
});

test('upsertPrComment creates a new comment when no marker exists', async () => {
  let created = null;
  let updated = null;

  const mockOctokit = {
    rest: {
      issues: {
        async listComments() {
          return { data: [{ id: 10, body: 'Some unrelated reviewer comment' }] };
        },
        async createComment(payload) {
          created = payload;
          return { data: { id: 99, html_url: 'https://github.com/o/r/pull/1#issuecomment-99' } };
        },
        async updateComment(payload) {
          updated = payload;
          return { data: { id: payload.comment_id } };
        },
      },
    },
  };

  const res = await upsertPrComment({
    octokit: mockOctokit,
    owner: 'acme',
    repo: 'app',
    prNumber: 1,
    deploymentData: { status: 'Healthy', previewUrl: 'http://pr-1.localhost' },
  });

  assert.equal(res.id, 99);
  assert.ok(created);
  assert.equal(updated, null);
  assert.ok(created.body.includes(COMMENT_MARKER));
});

test('upsertPrComment updates existing sticky comment instead of duplicating', async () => {
  let created = null;
  let updated = null;

  const mockOctokit = {
    rest: {
      issues: {
        async listComments() {
          return {
            data: [
              { id: 10, body: 'LGTM' },
              { id: 42, body: `${COMMENT_MARKER}\nold status` },
            ],
          };
        },
        async createComment(payload) {
          created = payload;
          return { data: { id: 99 } };
        },
        async updateComment(payload) {
          updated = payload;
          return { data: { id: payload.comment_id } };
        },
      },
    },
  };

  const res = await upsertPrComment({
    octokit: mockOctokit,
    owner: 'acme',
    repo: 'app',
    prNumber: 7,
    deploymentData: { status: 'Destroyed' },
  });

  assert.equal(res.id, 42);
  assert.equal(created, null);
  assert.ok(updated);
  assert.equal(updated.comment_id, 42);
  assert.ok(updated.body.includes('Destroyed'));
});

test('parseMemUsageToMb parses B, KiB, MiB, and GiB strings', () => {
  assert.equal(Math.round(parseMemUsageToMb('512KiB / 8GiB') * 10) / 10, 0.5);
  assert.equal(parseMemUsageToMb('142.4MiB / 7.65GiB'), 142.4);
  assert.equal(parseMemUsageToMb('1.5GiB / 8GiB'), 1536);
  assert.equal(parseMemUsageToMb('invalid'), 0);
});

test('parseRepoSlug validates owner/repo format', () => {
  assert.deepEqual(parseRepoSlug('acme/mern-app'), { owner: 'acme', repo: 'mern-app' });
  assert.throws(() => parseRepoSlug('invalid-slug'), /Invalid --repo/);
});
