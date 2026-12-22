# Architecture

```
Browser ──HTTP(S)──▶ CT 111: Docker container "atlas" (uid 1000)
                       ├─ Hono API  /api/*
                       ├─ built React app (everything else, SPA fallback)
                       └─ SQLite /data/atlas.db  (CT path /var/lib/atlas)
                             │
          Proxmox API token  │  status, start/shutdown/stop/reboot
                             ▼
                     pve:8006 Proxmox API
                             │
     forced-command SSH key  │  atlas-ctl verbs only
                             ▼
                     pve root ──pct exec──▶ allowlisted CTs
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

Atlas runs like the other Docker apps on the host: a `docker-compose.yml` in
`/root` of CT 111 that pulls a published image. `docker compose up -d` starts
the production build. The image is `ghcr.io/johnnymayodev/atlas`, with a
moving major tag (`v0`) like Zerobyte and Homarr use. `/var/lib/atlas` on the
CT is mounted at `/data`. See `deploy/docker-compose.yml`.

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

## Status

Built: the host script `atlas-ctl` (`host/`, see `update-flow.md`), the
registry checker (`update-check.md`), the Proxmox API client
(`proxmox-api.md`), sign-in with HTTPS (`security.md`), the `/api` routes
(`api.md`), the web UI (`web-ui.md`), and image publishing (`releasing.md`).
Nothing is deployed to the server yet; `host-setup.md` is the guide for that.
