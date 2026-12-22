# PRView Security Guide

## Trust boundary

PR source code, Dockerfiles, Compose files, package scripts, and repository hooks are untrusted inputs. The build VM is the security boundary.

Do not run PRView on a host that contains production Docker workloads, cloud credentials, SSH keys, or unrestricted internal network access.

## Current protections

- Unique Compose project names per repository and PR.
- Generated preview routing labels replace PR-provided Traefik labels.
- Per-service memory caps enforced via `lifecycle.memory_limit` (`mem_limit`).
- Optional Traefik Basic Auth gate via `security.auth_mode: basic` and `PRVIEW_BASIC_AUTH_USERS`.
- Host escape Compose settings are rejected.
- Repository-relative mounts cannot escape the repository root.
- Docker socket mounts are rejected.
- GitHub tokens are removed from child Docker and hook processes.
- Admin API requires a bearer token when started through `prview serve`.
- Wildcard CORS is disabled.
- Traefik's insecure dashboard is disabled.
- MongoDB is isolated on a separate internal network and uses root authentication.
- Fork PRs require the `safe-to-preview` label in the sample workflow.

## Remaining risks

Container isolation is not a complete sandbox. Docker runtime vulnerabilities, malicious builds, resource exhaustion, or kernel vulnerabilities can still affect the VM. Use disposable infrastructure and keep the host patched.

The public wake endpoint can be abused to repeatedly start previews. Add firewalling, rate limiting, and a wake concurrency limit before exposing the service broadly.

## Secrets

Store secrets only in `~/.prview/.env` (created with `0600` permissions by `prview setup`), `infra/traefik/.env`, the host service manager, or GitHub Actions secrets. Never commit them to `preview.yaml`, Compose files, tracked `.env` files, documentation, or generated artifacts.

Required operational secrets:

```text
PRVIEW_MONGO_ROOT_USERNAME
PRVIEW_MONGO_ROOT_PASSWORD
PRVIEW_MONGO_URI
PRVIEW_ADMIN_TOKEN
PRVIEW_BASIC_AUTH_USERS (required only when security.auth_mode: basic)
GITHUB_TOKEN (only for GitHub comment operations)
```

## Incident response

If a preview host may be compromised:

1. Stop accepting new deployments.
2. Revoke and rotate GitHub/admin/MongoDB credentials.
3. Stop the VM or disconnect it from the network.
4. Preserve logs if required.
5. Destroy and recreate the VM from a known-good image.
6. Review GitHub comments, workflow logs, Docker events, and Traefik access logs.
