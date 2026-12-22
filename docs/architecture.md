# Architecture

```
Browser ──HTTP(S)──▶ Atlas CT: Docker container "atlas" (uid 1000)
                       ├─ Hono API  /api/*
                       ├─ built React app (everything else, SPA fallback)
                       └─ SQLite /data/atlas.db  (CT path /var/lib/atlas)
                             │
          Proxmox API token  │  status, start/shutdown/stop/reboot
                             ▼
                     host:8006 Proxmox API
                             │
     forced-command SSH key  │  atlas-ctl verbs only
                             ▼
                     host root ──pct exec──▶ allowlisted CTs
```

## Runtime

- One process: `bun server/src/main.ts`. It opens the DB, applies pending
  Drizzle migrations from `drizzle/`, and serves on `ATLAS_PORT`.
- With `NODE_ENV=production` it also serves `web/dist`. Unknown non-API paths
  return `index.html`, so client-side routes work on reload.
- `GET /api/health` checks the DB and answers `{ "ok": true }`. The image's
  Docker `HEALTHCHECK` calls it over HTTP on 8080.
- With a cert in `/data/tls/`, the app is on HTTPS 8443 and 8080 redirects
  (see `security.md`). `bun server/src/main.ts hash-password` prints the
  `ATLAS_PASSWORD_HASH` line instead of starting the server.

## Deployment

A `docker-compose.yml` in Atlas's own container pulls a published image, and
`docker compose up -d` starts the production build. The image is
`ghcr.io/johnnymayodev/atlas`, with a moving major tag (`v0`). `/var/lib/atlas`
in the container is mounted at `/data`. See `deploy/docker-compose.yml` and
`host-setup.md`.

Everything that differs between servers is a setting: env vars for Atlas
(listed in `AGENTS.md`) and `/etc/atlas/cts.conf` for `atlas-ctl`. Required
settings have no default; Atlas starts without them and says what's missing.

## Data

| Table | Purpose |
|---|---|
| `events` | Activity history: CT ID, kind, message, time |
| `sessions` | Signed-in sessions: SHA-256 of the cookie token, created, last seen |
| `managed_cts` | What atlas-ctl last said per managed CT: recipe, free disk, restore point, job, and what an update would do (disk needed, restore method, quiesce) |
| `image_checks` | The last check of each container's image: status, remote digest, reason |

`events.ct_id` 0 means the whole host (a Check now).

## Server modules

| File | Job |
|---|---|
| `routes.ts` | `/api` routes, error to status mapping (see `api.md`) |
| `ops.ts` | Joins Proxmox, atlas-ctl and the registry; writes `managed_cts`, `image_checks`, `events` |
| `api-types.ts` | Types of the API answers, shared with the web app (types only) |
| `services.ts` | Builds the Proxmox and atlas-ctl clients from config, or says what's missing |
| `atlas-ctl.ts` | SSH client for the `atlas-ctl` verbs |
| `proxmox.ts`, `registry.ts`, `auth.ts`, `server.ts` | Proxmox API, registry checks, sign-in, HTTP/HTTPS |
