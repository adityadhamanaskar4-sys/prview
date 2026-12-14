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

### 1. Start the Host Control Plane (Traefik + Socket Proxy + MongoDB)
```bash
docker network create proxy-net
docker network create --internal socket-net
cd infra/traefik
docker compose up -d
```

### 2. Install & Link the CLI
```bash
cd packages/cli
npm install
sudo npm link   # or `npm link` on Windows
```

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
prview serve --port 3001

# Tear down a preview
prview destroy --pr 42 --dir /path/to/repo
```

### 5. Run the React Status Dashboard
```bash
cd packages/dashboard
npm install
npm run dev
```

## Tests
```bash
npm --prefix packages/cli test
```
