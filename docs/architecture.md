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
  Docker `HEALTHCHECK` calls it.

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

More tables (update-check results, sessions, restore points) arrive with
their features.

## Status

Built: the scaffold, the host script `atlas-ctl` (`host/`, see
`update-flow.md`) and the registry checker (`server/src/registry.ts`, see
`update-check.md`) and the Proxmox API client (`server/src/proxmox.ts`, see
`proxmox-api.md`). Not built yet: sign-in and TLS, and the real UI.
