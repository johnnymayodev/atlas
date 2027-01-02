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
                     host root ──pct exec──▶ CTs in cts.conf
                               ──vzdump, pct restore──▶ CTs (rollback, shrink)
                               ──pct exec, qm guest exec──▶ apt in CTs and VMs
```

## Runtime

- One process: `bun server/src/main.ts`. It opens the DB, applies pending
  Drizzle migrations from `drizzle/`, and serves on `ATLAS_PORT`.
- With `NODE_ENV=production` it also serves `web/dist`. Unknown non-API paths
  return `index.html`, so client-side routes work on reload.
- `GET /api/health` checks the DB and answers `{ "ok": true }`. The image's
  Docker `HEALTHCHECK` calls it over HTTP on 8080.
- At startup Atlas reads `atlas-ctl status` for every CT in `managed_cts` in the
  background, because its own update or rollback ends while it's down (see
  `update-flow.md`).
- A request may take up to 255 s before the server drops it, because a check
  waits for every CT and registry.
- With a cert in `/data/tls/`, the app is on HTTPS 8443 and 8080 redirects
  (see `security.md`). `bun server/src/main.ts hash-password` prints the
  `ATLAS_PASSWORD_HASH` line instead of starting the server.

## Deployment

A single `docker-compose.yml` pulls the published image
(`ghcr.io/johnnymayodev/atlas`, moving major tag `v0`), passes the Proxmox API
URL and token as environment variables, and mounts a named Docker volume
(`atlas_data:/data`). See `deploy/docker-compose.yml` and `host-setup.md`.

First-run settings (the admin password created in the browser, the paired SSH
host key fingerprint, and auto-detected `self_ct`) live in SQLite's `settings`
table; env vars take precedence when set.

## Data

| Table | Purpose |
|---|---|
| `events` | Activity history: CT ID, kind, message, time |
| `sessions` | Signed-in sessions: SHA-256 of the cookie token, created, last seen |
| `settings` | Persisted runtime settings: `password_hash`, `ssh_host_key`, `self_ct` |
| `managed_cts` | What atlas-ctl last said per managed CT: recipe, free disk, restore point, job, and what an update would do (disk needed, restore method, quiesce). Also the job and restore point of CTs that aren't in `cts.conf` but were shrunk, and the job of CTs and VMs that apt ran in; their recipe is empty |
| `image_checks` | The last check of each container's image: status, remote digest, reason |

`events.ct_id` 0 means the whole host (a Check now).

## Server modules

| File | Job |
|---|---|
| `routes.ts` | `/api` routes, error to status mapping (see `api.md`) |
| `pairing.ts` | Auto-generates Atlas's SSH keypair and serves the one-command host pairing flow |
| `settings.ts` | Read/write helpers for SQLite `settings` |
| `ops.ts` | Joins Proxmox, atlas-ctl and the registry; writes `managed_cts`, `image_checks`, `events` |
| `setup.ts` | The setup checks: what has to be done outside Atlas, and how (see `api.md`) |
| `api-types.ts` | Types of the API answers, shared with the web app (types only) |
| `services.ts` | Builds and reloads the Proxmox and atlas-ctl clients from config + settings |
| `atlas-ctl.ts` | SSH client for the `atlas-ctl` verbs |
| `proxmox.ts`, `registry.ts`, `auth.ts`, `server.ts` | Proxmox API, registry checks, sign-in, HTTP/HTTPS |
