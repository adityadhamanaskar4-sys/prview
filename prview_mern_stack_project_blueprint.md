# PRView: Self-Hosted Ephemeral Pull-Request Preview Framework (MERN Edition)

> **A zero-dashboard CLI tool, control-plane API, and reusable GitHub Action that turns any Docker Compose repository into an isolated Pull-Request Preview Platform with scale-to-zero idle sleep and automated quality gates.**

---

## 1. Executive Summary & Architecture

**PRView** is a self-hosted DevOps tool and framework designed to run on a single Linux host (or local Docker Desktop during development). Instead of forcing teams to manually configure subdomains, SSL certificates, or duplicate databases for every feature branch, developers drop a single `preview.yaml` manifest into their repository.

When a Pull Request opens or updates on GitHub, PRView dynamically rewrites the repository's Compose configuration to isolate networks and strip host port collisions, deploys the branch behind **Traefik**, seeds an isolated database, runs automated health/performance checks, and posts a live preview link directly to the PR thread.

### High-Level Architecture

```text
+-----------------------+        GitHub Actions        +-----------------------------------+
|  Developer GitHub PR  | ---------------------------> |  Reusable Action (prview-action)  |
+-----------------------+   (opened / sync / closed)   +-----------------------------------+
                                                                         |
                                                         Builds image & calls PRView CLI/API
                                                                         v
+------------------------------------------------------------------------------------------------+
|                                  Host Machine (Ubuntu / Docker)                                |
|                                                                                                |
|   Internet / Browser ---> [ Traefik v3 Reverse Proxy ] <--- (Read-Only) [ docker-socket-proxy ]|
|                                   |            |                                               |
|            +----------------------+            +----------------------+                        |
|            v                                                          v                        |
|   +-----------------------------------+                    +--------------------------------+  |
|   |   PRView Control Plane (MERN)     |                    |   Isolated PR Stacks (-p pr-N) |  |
|   |  - Node.js / Express CLI & API    |                    |  - pr-42-frontend (React)      |  |
|   |  - MongoDB (Preview State & Logs) |                    |  - pr-42-api (Node/Express)    |  |
|   |  - React Status Dashboard (Opt.)  |                    |  - pr-42-db (Seeded MongoDB)   |  |
|   |  - Idle Reaper & Wake Interceptor |                    +--------------------------------+  |
|   +-----------------------------------+                                                        |
+------------------------------------------------------------------------------------------------+
```

---

## 2. Tech Stack (MERN + DevOps Layer)

| Layer | Technology | Role in PRView |
| :--- | :--- | :--- |
| **CLI & Control Plane API** | **Node.js (v22 LTS) + Express** | Executes `prview` CLI commands (`init`, `deploy`, `destroy`, `reap`, `ls`), generates Compose overrides, manages Docker lifecycle, and exposes REST endpoints for webhooks/wake-proxy. |
| **State & Telemetry Store** | **MongoDB (Mongoose)** | Stores preview environment records (`prNumber`, `repo`, `commitSha`, `status`, `lastAccessedAt`, `ramUsageMb`, `ttlExpiresAt`) and audit logs. |
| **Observability UI (Optional)** | **React + Vite + Tailwind CSS** | Lightweight read-only status board (`status.preview.<domain>`) showing live/sleeping PR environments, RAM consumption, and one-click wake/destroy triggers. |
| **Sample Target Workload** | **MERN Reference App** | Multi-container sample repository (React frontend + Express API + MongoDB with fixture seeding) used to validate multi-PR isolation and hooks. |
| **Ingress & Routing** | **Traefik v3 + Let's Encrypt** | Dynamically routes `pr-<number>.<repo>.preview.<domain>` via Docker container labels and records JSON access logs. |
| **Container Security** | **`tecnativa/docker-socket-proxy`** | Exposes strictly filtered Docker API permissions to Traefik so raw `/var/run/docker.sock` is never exposed directly. |
| **CI/CD Integration** | **GitHub Actions + GHCR** | Builds branch images, triggers deployments, runs Lighthouse/smoke checks, and updates sticky PR comments. |

---

## 3. Core & Differentiating Features

### Core Engine Features (v1 MVP)
1. **Declarative `preview.yaml` Manifest:** Drop-in configuration file defining the Compose path, target ingress service/port, `/healthz` probe route, and resource limits.
2. **Dynamic `docker-compose.override.yml` Generator:** Automatically parses an existing `docker-compose.yml`, strips conflicting host port bindings (`3000:3000`, `27017:27017`), namespaces networks via Compose project names (`-p pr-42`), and injects Traefik routing labels.
3. **Zero-Config Subdomains:** Supports custom wildcard domains (`*.preview.yourdomain.com`) as well as zero-cost local/IP testing via `*.localhost` and `*.sslip.io`.
4. **Sticky GitHub PR Comment Bot:** Maintains a single updating comment on the PR showing live status (`Building` -> `Healthy` -> `Sleeping` -> `Destroyed`), preview URL, commit SHA, and container memory footprint.
5. **Hardened Docker Socket Boundary:** Isolates Docker daemon access through `docker-socket-proxy` on an `--internal` Docker network.
6. **Automatic Teardown & Orphan Garbage Collector:** Destroys containers, networks, and named volumes (`docker compose -p pr-42 down -v`) on PR close/merge, backed by a scheduled GitHub API reconciliation check so closed PRs never leak resources.

### Standout Differentiators (v2 Upgrades)
7. **Scale-to-Zero Idle Auto-Sleep & Wake-on-Request:**
   * A background Node.js cron worker inspects Traefik's JSON access logs and stops (`docker compose stop`) PR stacks idle for 30+ minutes, reclaiming host RAM while keeping database volumes intact.
   * When a reviewer visits a sleeping preview URL, an Express wake-up interceptor holds the HTTP request, starts the stopped containers, polls `/healthz`, and proxies the browser seamlessly once healthy.
8. **Ephemeral Seeded Database Hooks:** Executes `post_deploy` lifecycle hooks (e.g., `node scripts/seed.js`) inside each PR's isolated MongoDB instance so reviewers test realistic data without touching shared staging databases.
9. **Host Admission Control & Per-PR Quotas:** Enforces container memory/CPU caps and checks free host RAM before launching new previews—queuing or warning on the PR if utilization crosses 85%.
10. **Fork Security & Preview Access Gate:** Blocks external fork PRs from accessing host deployment credentials unless labeled `safe-to-preview`, and supports optional Basic Auth or signed token middleware on preview URLs.

---

## 4. Repository Directory Layout

```text
prview/
├── packages/
│   ├── cli/                        # Node.js CLI & Control Plane (@prview/cli)
│   │   ├── bin/prview.js           # CLI entrypoint (commander.js)
│   │   ├── src/
│   │   │   ├── commands/           # init.js, deploy.js, destroy.js, reap.js, wake.js, ls.js
│   │   │   ├── core/
│   │   │   │   ├── composeGen.js   # Parses docker-compose.yml & writes override YAML
│   │   │   │   ├── dockerRunner.js # Executes isolated docker compose -p pr-N commands
│   │   │   │   ├── healthPoller.js # Polls /healthz until HTTP 200 or timeout
│   │   │   │   └── githubBot.js    # Creates/updates sticky PR comments via Octokit
│   │   │   ├── models/
│   │   │   │   └── Preview.js      # Mongoose schema for PR state, timestamps & metrics
│   │   │   └── server/
│   │   │       └── wakeProxy.js    # Express wake-on-request interceptor & status API
│   │   └── package.json
│   └── dashboard/                  # Optional React + Vite + Tailwind live status UI
│       ├── src/
│       └── package.json
├── infra/
│   └── traefik/
│       ├── docker-compose.yml      # Persistent Traefik v3 + docker-socket-proxy + Control MongoDB
│       └── traefik.yml             # Static Traefik config with JSON access logs
├── action/
│   └── action.yml                  # Reusable GitHub Action for adopting repositories
├── examples/
│   └── mern-demo-app/              # Reference MERN app (React + Express + MongoDB + seed script)
│       ├── client/
│       ├── server/
│       ├── docker-compose.yml
│       └── preview.yaml
└── README.md
```

---

## 5. Sample `preview.yaml` Configuration Schema

Any MERN (or Docker Compose) repository adopts PRView by adding this file to its root:

```yaml
version: 1
project: mern-task-tracker
compose_file: docker-compose.yml

ingress:
  service: client               # Compose service receiving external HTTP traffic
  port: 5173                    # Internal container port (host port binding is auto-stripped)
  healthcheck_path: /healthz

lifecycle:
  idle_sleep_minutes: 30        # Stop containers after 30 mins of zero HTTP traffic
  max_ttl_hours: 72             # Hard expiration limit
  memory_limit: "1024m"         # Per-stack memory guardrail

security:
  auth_mode: none               # none | basic
  require_label_for_forks: "safe-to-preview"

hooks:
  post_deploy: "docker compose -p {{project}} exec -T server npm run db:seed"
```

---

## 6. Day-by-Day Implementation Roadmap (4 Hours / Day)

### Day 1: Host Ingress & Socket Security (4 Hours)
* **Goal:** Establish the Traefik v3 + `docker-socket-proxy` foundation locally (Windows 11 Docker Desktop or Ubuntu server).
* **Tasks:**
  1. Create external Docker networks: `docker network create proxy-net` and `docker network create --internal socket-net`.
  2. Configure `infra/traefik/traefik.yml` with `exposedByDefault: false` and JSON access logging (`/var/log/traefik/access.log`).
  3. Deploy `infra/traefik/docker-compose.yml` running `tecnativa/docker-socket-proxy` (read-only `CONTAINERS=1`, `NETWORKS=1`), `traefik:v3`, and the internal `prview-state-db` (MongoDB).
  4. Verify dynamic routing using a dummy `traefik/whoami` container at `http://pr-1.localhost` and verify `socket-proxy` blocks `POST` requests with `403 Forbidden`.

### Day 2: `preview.yaml` Parser & Compose Override Generator (4 Hours)
* **Goal:** Build the core Node.js engine that turns any standard MERN `docker-compose.yml` into a conflict-free PR stack.
* **Tasks:**
  1. Initialize `packages/cli` with `commander`, `js-yaml`, `zod` (for strict `preview.yaml` validation), and `mongoose`.
  2. Implement `composeGen.js`:
     * Reads the target repo's `docker-compose.yml`.
     * Removes hardcoded `ports:` and `container_name:` fields across all services so `pr-1` and `pr-2` never collide.
     * Attaches the ingress service (`client` or `server`) to `proxy-net` and injects dynamic Traefik labels (`Host(\`pr-${pr}.${domain}\`)`).
     * Writes `.prview/docker-compose.pr-${pr}.override.yml`.
  3. Unit-test override generation against `examples/mern-demo-app/docker-compose.yml`.

### Day 3: Core CLI Commands (`deploy`, `destroy`, `ls`) & MongoDB State (4 Hours)
* **Goal:** Manage isolated Compose stacks end-to-end from the command line and persist environment state in MongoDB.
* **Tasks:**
  1. Define the `Preview` Mongoose model (`prNumber`, `repo`, `branch`, `commitSha`, `url`, `status`, `lastAccessedAt`, `createdAt`).
  2. Implement `prview deploy --pr <num> --sha <sha>`:
     * Checks host memory headroom before deployment.
     * Runs `docker compose -p pr-<num> -f docker-compose.yml -f .prview/docker-compose.pr-<num>.override.yml up -d --build`.
     * Polls `/healthz` until HTTP `200`, executes `hooks.post_deploy` (seeding the PR's isolated MongoDB), and saves status `RUNNING` to `prview-state-db`.
  3. Implement `prview destroy --pr <num>` (`down -v --remove-orphans` + state update) and `prview ls` (formatted CLI table).

### Day 4: Reusable GitHub Action & Sticky PR Comment Bot (4 Hours)
* **Goal:** Automate deployments on GitHub Pull Requests and post real-time feedback to reviewers.
* **Tasks:**
  1. Build `githubBot.js` using `@octokit/rest` to find-or-create a single sticky comment identified by a hidden HTML marker (`<!-- prview-bot-comment -->`).
  2. Author `action/action.yml` supporting `opened`, `synchronize`, `reopened`, and `closed` events:
     * Enforce fork guardrails (`github.event.pull_request.head.repo.fork` requires the `safe-to-preview` label).
     * Build/push branch Docker images to GHCR or deploy via SSH/self-hosted runner.
     * Update the PR comment with preview URL, commit SHA, and container RAM usage (`docker stats --no-stream`).

### Day 5: Sample MERN App & End-to-End MVP Verification (4 Hours)
* **Goal:** Validate the complete v1 MVP with two simultaneous pull requests on a real MERN application.
* **Tasks:**
  1. Scaffold `examples/mern-demo-app` (React + Vite UI, Express REST API with `/healthz`, MongoDB, and `npm run db:seed`).
  2. Open **PR #1** (adds a new UI banner + seed tasks) and **PR #2** (changes API response + separate seed tasks) simultaneously.
  3. Verify complete network/database isolation between `pr-1` and `pr-2`, push an update commit to PR #1 to confirm zero-downtime rollover, and merge PR #1 to verify full container/volume removal.

### Day 6: Scale-to-Zero Idle Reaper & Orphan Garbage Collector (4 Hours)
* **Goal:** Prevent idle PR containers from exhausting host RAM and ensure closed PRs never leak resources.
* **Tasks:**
  1. Implement `prview reap`:
     * Parses Traefik's `/var/log/traefik/access.log` to update `lastAccessedAt` in MongoDB for each `pr-<num>` host.
     * Stops (`docker compose -p pr-<num> stop`) any `RUNNING` stack idle longer than `idle_sleep_minutes`, updating MongoDB status to `SLEEPING`.
     * `prview reap` destroys `RUNNING` or `SLEEPING` stacks past `ttlExpiresAt`; when `GITHUB_TOKEN` is set, it also checks each active PR and destroys stacks whose PR is closed. Teardown runs `docker compose -p <composeProject> down -v --remove-orphans` and marks the preview `DESTROYED`.
  2. Install `infra/cron/prview-reap.cron` in the host user's crontab to run `prview reap` every 5 minutes.

### Day 7: Wake-on-Request Proxy, React Status Board & `v0.1.0` Release (4 Hours)
* **Goal:** Seamlessly wake sleeping previews on browser visit, ship the React observability dashboard, and tag `v0.1.0`.
* **Tasks:**
  1. Build `wakeProxy.js` (Express middleware): when Traefik routes a `SLEEPING` preview subdomain to the wake proxy, render a lightweight "Waking up PR #42..." loading page (or hold the request), trigger `docker compose -p pr-<num> start`, wait for `/healthz`, and redirect back to the live app.
  2. Build `packages/dashboard` (React + Tailwind) consuming `GET /api/previews` to display active/sleeping environments, RAM usage, and manual Wake/Destroy buttons.
  3. Finalize `README.md` with architecture diagrams, quickstart steps, and tag `v0.1.0`.

---

## 7. Verification & Acceptance Checklist

- [ ] **Socket Least-Privilege:** `docker exec prview-traefik` cannot stop/exec containers via `socket-proxy` (`403 Forbidden`).
- [ ] **Multi-PR Isolation:** Two concurrent MERN PRs run with distinct React builds and isolated MongoDB data without port conflicts.
- [ ] **Sticky PR Comment:** Pushing 3 commits to the same PR updates 1 comment instead of posting 3 separate comments.
- [ ] **Idle Auto-Sleep & Wake:** Stopping traffic for 30 minutes pauses PR containers and frees RAM; revisiting the URL wakes the stack automatically with database state preserved.
- [ ] **Clean Teardown:** Closing/merging a PR removes all containers, custom networks, and named MongoDB volumes within 60 seconds.