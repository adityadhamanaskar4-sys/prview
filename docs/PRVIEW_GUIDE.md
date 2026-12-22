# PRView Project Guide

PRView is a self-hosted preview platform for pull requests. It creates an isolated Docker Compose environment for each PR, routes traffic through Traefik, records lifecycle state in MongoDB, and automatically sleeps or destroys previews when they are no longer needed.

This guide describes the hardened setup for dedicated build servers or disposable VMs.

## Architecture

```text
GitHub pull request
        |
        v
GitHub Action -> prview deploy/destroy
        |
        v
Host control plane
  - PRView CLI
  - MongoDB state database
  - Docker Compose
        |
        +--> Traefik :80 -> preview containers on proxy-net
        |
        +--> Wake proxy :3001 (private host interface)

Admin dashboard -> authenticated /api endpoints
```

The public port is Traefik's preview entrypoint. The control API must be restricted to a private interface, VPN, or SSH tunnel.

## Repository layout

| Path | Purpose |
| --- | --- |
| `packages/cli` | CLI, lifecycle logic, Compose generator, API, reaper |
| `packages/dashboard` | React/Vite status dashboard |
| `infra/traefik` | Traefik, Docker socket proxy, MongoDB |
| `action/action.yml` | Composite GitHub Action |
| `examples/preview.yaml` | Sample target-repository configuration |
| `examples/prview.yaml` | Sample GitHub Actions workflow |
| `docs` | Operational and security documentation |

## Lifecycle states

```text
BUILDING -> RUNNING -> SLEEPING -> RUNNING
    |          |           |
    +----------+-----------+----> DESTROYED

Any deployment failure -> FAILED
```

- `BUILDING`: Compose is starting and health checks have not completed.
- `RUNNING`: The preview is healthy and serving traffic.
- `SLEEPING`: Containers are stopped after inactivity but state is retained.
- `FAILED`: Deployment or health checking failed.
- `DESTROYED`: Containers and volumes were removed.

## Security model

PRView treats PR source code as untrusted. The preview host must be a dedicated build VM with no production credentials.

The Compose generator rejects common host-escape settings, including privileged mode, host namespaces, added capabilities, devices, Docker socket mounts, host-gateway mappings, absolute host mounts, and unauthorized external networks. It also strips PR-defined Traefik labels, enforces `lifecycle.memory_limit` (`mem_limit`), supports optional `security.auth_mode: basic` (via `PRVIEW_BASIC_AUTH_USERS`), and ensures relative mounts stay inside the repository.

The GitHub token is removed from Docker Compose and shell-hook child environments. Post-deploy hooks are disabled unless both the repository configuration and CLI flag explicitly enable them.

This is defense in depth, not a complete container sandbox. Recreate the VM regularly for high-risk or untrusted workloads.

## Quick start

Install Docker, Node.js 20 or newer, and Git on a dedicated build VM.

```bash
cd packages/cli
npm ci
chmod +x bin/prview.js
sudo npm link   # or `npm link` on Windows

# Generates .env files (0600), creates networks, and starts Traefik + MongoDB
prview setup
```

`prview` automatically loads `~/.prview/.env` at startup, so `PRVIEW_MONGO_URI` and `PRVIEW_ADMIN_TOKEN` are available across interactive shells, `cron`, and GitHub Actions.

Start the control API on a private interface:

```bash
export PRVIEW_ALLOWED_ORIGINS='http://127.0.0.1:5173'
prview serve --port 3001 --bind <private-host-ip>
```

The selected bind address must be reachable by the Traefik container through `host.docker.internal`. If that is not possible on the host OS, use a firewall rule allowing only the Docker bridge and keep the API token enabled.

## Deploy manually

From a target repository containing `preview.yaml`:

```bash
prview deploy --pr 42 --sha <commit-sha> --branch feature/demo --repo owner/repo --dir . --notify
```

Inspect previews:

```bash
prview ls
prview ls --all
```

Generate the Compose file without deploying:

```bash
prview gen --pr 42 --dir .
```

Destroy a preview:

```bash
prview destroy --pr 42 --repo owner/repo --dir . --notify
```

Run cleanup:

```bash
prview reap --log-path infra/traefik/logs/access.log
prview reap --dry-run
```

## Wake proxy and dashboard

The public Traefik fallback sends unknown preview hosts to the wake proxy. Sleeping previews are started on demand and return a short refresh page while health checking completes.

The administrative API requires:

```http
Authorization: Bearer <PRVIEW_ADMIN_TOKEN>
```

The dashboard can be run locally:

```bash
cd packages/dashboard
npm ci
npm run dev
```

Enter the admin token in the dashboard. It is kept in session storage only.

## GitHub integration

Copy `examples/prview.yaml` into `.github/workflows/prview.yaml`. Configure the repository action with a token stored as a GitHub secret. Fork pull requests require the `safe-to-preview` label before deployment.

Use the least-privilege token possible. Do not use a token that can administer the repository or access production infrastructure.

## Hook policy

For untrusted repositories, leave hooks disabled. For a trusted internal repository:

```yaml
security:
  allow_post_deploy_hooks: true

hooks:
  post_deploy: "docker compose -p {{project}} exec -T server npm run db:seed"
```

Then deploy with `--allow-hooks`.

## Operations checklist

- Run PRView on a dedicated VM.
- Keep MongoDB on the private `state-net`, not `proxy-net`.
- Set `PRVIEW_MONGO_URI`, `PRVIEW_ADMIN_TOKEN`, and `PRVIEW_MONGO_ROOT_PASSWORD` outside the repository.
- Restrict port 3001 with a firewall or VPN.
- Keep port 80/443 for preview traffic only.
- Rotate admin and GitHub tokens.
- Monitor CPU, memory, disk, Docker image count, and container count.
- Run the reaper from cron or a scheduled service.
- Recreate the VM after suspicious workloads.

## Tests and build

```bash
npm --prefix packages/cli test
npm --prefix packages/dashboard run build
```
