# PRView

> Self-hosted ephemeral Pull-Request preview framework for Docker Compose & MERN repositories, powered by Traefik v3, `docker-socket-proxy`, MongoDB, and GitHub Actions.

## Architecture

```text
Developer GitHub PR ──► action/action.yml (self-hosted runner)
                              │
                              ▼
                     prview CLI (@prview/cli)
                        ├── Compose Rewriter (strips ports & container_name)
                        ├── Health Poller & post_deploy Hooks
                        ├── Sticky PR Comment Bot (@octokit/rest)
                        └── Idle Reaper & Wake-on-Request Proxy
                              │
   Browser ──► Traefik v3 (:80) ──► Live PR Stacks (proxy-net)
                  │                     └── Isolated per-PR networks & DBs
                  └──► Fallback (priority 1) ──► Wake Proxy & API (:3001)
                                                      └── React Status Board
```

## Quickstart

### 1. Install & Link the CLI
```bash
cd packages/cli
npm install
chmod +x bin/prview.js
sudo npm link   # or `npm link` on Windows
```

### 2. Bootstrap Credentials & Control Plane (One Command)
```bash
prview setup
```
This automatically generates strong MongoDB & admin credentials in `~/.prview/.env` and `infra/traefik/.env` (`0600`), creates `proxy-net` and `socket-net`, and starts Traefik v3, `docker-socket-proxy`, and `prview-state-db` (MongoDB 7).
Because `prview` auto-loads `~/.prview/.env` on startup, interactive shells, `cron`, and GitHub Actions (`bash --noprofile --norc`) all pick up `PRVIEW_MONGO_URI` and `PRVIEW_ADMIN_TOKEN` automatically.

> Pass `--skip-docker` to write `.env` files only, or `--force` to rotate credentials.

### 3. Add `preview.yaml` to Your Target Repository
```yaml
version: 1
project: mern-demo-app
compose_file: docker-compose.yml

ingress:
  service: client
  port: 80
  healthcheck_path: /healthz

lifecycle:
  idle_sleep_minutes: 30
  max_ttl_hours: 72
  memory_limit: "1024m"

security:
  # Keep false for untrusted PRs. Enabling this permits the repository shell hook.
  allow_post_deploy_hooks: false

hooks:
  post_deploy: "docker compose -p {{project}} exec -T server npm run db:seed"
```

### 4. Deploy, Inspect, Sleep, & Wake
```bash
# Deploy a PR preview locally
prview deploy --pr 42 --sha abc1234 --dir /path/to/repo

# List active previews
prview ls

# Sleep idle previews & garbage-collect expired/closed PRs
prview reap --log-path infra/traefik/logs/access.log

# Start the wake-on-request proxy & dashboard REST API (port 3001)
# Uses PRVIEW_ADMIN_TOKEN from ~/.prview/.env automatically
prview serve --port 3001 --bind <private-host-ip>

# Tear down a preview
prview destroy --pr 42 --dir /path/to/repo
```

### 5. Run the React Status Dashboard
```bash
cd packages/dashboard
npm install
npm run dev
```

The serve command requires `PRVIEW_ADMIN_TOKEN`. The dashboard sends this token
as a bearer token; it is kept in the browser session only. Set
`PRVIEW_ALLOWED_ORIGINS` to the dashboard origin when the dashboard is hosted
separately. On build servers, restrict port 3001 to a private/VPN interface or
use an SSH tunnel. Do not expose it directly to the Internet.

The CLI must use an authenticated MongoDB URI when the infrastructure Compose
file is used:

```bash
export PRVIEW_MONGO_URI='mongodb://prview_admin:<password>@127.0.0.1:27017/prview?authSource=admin'
```

For trusted repositories only, enable `security.allow_post_deploy_hooks` and
pass `--allow-hooks` to `prview deploy`. Hooks are disabled by default because
they execute repository-controlled shell commands.

When `security.auth_mode: basic` is set in `preview.yaml`, set
`PRVIEW_BASIC_AUTH_USERS` (Traefik `htpasswd` format, e.g. `admin:$apr1$...`)
in `~/.prview/.env` or the runner environment. Each service also receives
`mem_limit` from `lifecycle.memory_limit`.

## Tests
```bash
npm --prefix packages/cli test
```

## Documentation

- [Project guide](docs/PRVIEW_GUIDE.md)
- [Security guide](docs/SECURITY.md)
- [Operations runbook](docs/OPERATIONS.md)
- [Global access guide](docs/GLOBAL_ACCESS.md)
- [Sample preview.yaml](examples/preview.yaml)
- [Sample GitHub workflow](examples/prview.yaml)
- [PDF documentation](output/pdf/PRView-Project-Guide.pdf)
- [Global Access PDF](output/pdf/PRView-Global-Access.pdf)
