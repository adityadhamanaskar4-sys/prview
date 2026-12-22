# PRView Operations Runbook

## Start infrastructure

```bash
# Generates .env files (0600), creates networks, and starts Traefik + MongoDB
prview setup
```

## Start control service

```bash
# PRVIEW_MONGO_URI and PRVIEW_ADMIN_TOKEN are auto-loaded from ~/.prview/.env
export PRVIEW_ALLOWED_ORIGINS='http://127.0.0.1:5173'

prview serve --port 3001 --bind <private-host-ip>
```

## Scheduled cleanup

Run this every five minutes:

```bash
prview reap --log-path /path/to/infra/traefik/logs/access.log
```

Use `--dry-run` before enabling a new cleanup schedule.

## Useful commands

```bash
prview ls
prview gen --pr 42 --dir /path/to/repository
prview deploy --pr 42 --dir /path/to/repository
prview destroy --pr 42 --dir /path/to/repository
docker ps
docker compose -f infra/traefik/docker-compose.yml ps
```

## Troubleshooting

### Preview health check times out

Check:

```bash
docker ps
curl -H 'Host: pr-42.localhost' http://127.0.0.1/healthz
docker logs prview-traefik
```

Confirm that the ingress service listens on the port declared in `preview.yaml` and that it is attached to `proxy-net` in the generated Compose file.

### Wake proxy is unreachable

Confirm the host bind address is reachable from the Traefik container:

```bash
docker exec prview-traefik wget -qO- http://host.docker.internal:3001/healthz
```

Then check the firewall and `PRVIEW_BIND_HOST`/`--bind` value.

### Admin API returns 401

Send the configured token:

```bash
curl -H "Authorization: Bearer $PRVIEW_ADMIN_TOKEN" http://127.0.0.1:3001/api/previews
```

### MongoDB connection fails

Check the database container and URI:

```bash
docker compose -f infra/traefik/docker-compose.yml ps prview-state-db
echo "$PRVIEW_MONGO_URI"
```

The URI must include `authSource=admin` when using the configured root user.
