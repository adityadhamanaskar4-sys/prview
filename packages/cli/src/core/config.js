import fs from 'node:fs';
import path from 'node:path';
import yaml from 'js-yaml';
import { z } from 'zod';

export const PreviewConfigSchema = z.object({
  version: z.literal(1),
  project: z.string().min(1).regex(/^[a-z0-9-]+$/, 'project must be lowercase alphanumeric/hyphens'),
  compose_file: z.string().min(1).default('docker-compose.yml'),
  domain: z.string().min(1).default('localhost'),

  ingress: z.object({
    service: z.string().min(1),
    port: z.number().int().positive(),
    healthcheck_path: z.string().startsWith('/').default('/healthz'),
  }),

  lifecycle: z
    .object({
      idle_sleep_minutes: z.number().int().positive().default(30),
      max_ttl_hours: z.number().int().positive().default(72),
      memory_limit: z.string().min(1).default('1024m'),
    })
    .prefault({}),

  security: z
    .object({
      auth_mode: z.enum(['none', 'basic']).default('none'),
      require_label_for_forks: z.string().min(1).default('safe-to-preview'),
      allow_post_deploy_hooks: z.boolean().default(false),
    })
    .prefault({}),

  hooks: z
    .object({
      post_deploy: z.string().optional(),
    })
    .prefault({}),
});

/**
 * Load and validate preview.yaml from a repository root.
 * @param {string} repoDir
 * @returns {z.infer<typeof PreviewConfigSchema>}
 */
export function loadPreviewConfig(repoDir) {
  const configPath = path.join(repoDir, 'preview.yaml');
  if (!fs.existsSync(configPath)) {
    throw new Error(`preview.yaml not found in ${repoDir}`);
  }

  const raw = fs.readFileSync(configPath, 'utf8');
  const parsed = yaml.load(raw);
  const result = PreviewConfigSchema.safeParse(parsed);

  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `${i.path.join('.') || '<root>'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid preview.yaml: ${issues}`);
  }

  return result.data;
}
