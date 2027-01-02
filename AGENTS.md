# AGENTS.md

Atlas is a LAN-only web app that shows the state of the containers on a Proxmox
host, checks their Docker apps for new images, and updates them with one click.
It runs in its own container as a Docker Compose service and is **never**
exposed to the internet.

This is a public project that anyone can run on their own server.

## Commands

| Task | Command |
|---|---|
| Install deps | `bun install` |
| Dev (API on :8080, Vite on :5173 with `/api` proxied) | `bun run dev` |
| Dev with a made-up homelab, no server needed (password `atlas-dev-stub`) | `bun run dev:stub` |
| Typecheck | `bun run typecheck` |
| Tests | `bun test` |
| Build web assets | `bun run build` |
| Run production build locally | `bun run build && bun run start` |
| New DB migration after editing `server/src/db/schema.ts` | `bun run db:generate` |
| Build the image | `docker build -t atlas:dev .` |

Before a commit, run `bun run typecheck && bun test && bun run build`.

## Layout

- `server/src/`: Hono app on `Bun.serve`. `app.ts` builds the routes,
  `main.ts` starts the server, `config.ts` reads env vars, `db/` holds the
  Drizzle schema and client (`bun:sqlite`).
- `drizzle/`: generated SQL migrations. They run at startup. Don't edit them by hand.
- `web/`: Vite + React + Tailwind v4 + shadcn/ui on Base UI (`@base-ui/react`).
  `web/src/components/ui/` holds shadcn-style components.
- `deploy/docker-compose.yml`: the Compose file people install.
- `docs/`: how Atlas works. Update it in the same change when behavior changes.

## Rules

- **Nothing here may be specific to one person's server.** No real addresses,
  container IDs, host keys, hostnames, app lists or personal scripts in code,
  defaults, docs, UI text, tests or examples. Anything that differs per setup
  is an env var or a `cts.conf` key. Examples use 192.0.2.x addresses, CT IDs
  from 201 and well-known images.
- **Never add an endpoint that runs arbitrary commands or shells.** Atlas
  reaches the host only through the Proxmox API token and the forced-command
  SSH key (`atlas-ctl` verbs). See `docs/security.md`.
- Never mount `/var/run/docker.sock` into the Atlas container.
- Never log secrets (API token, password hash, session key, SSH key).
- Atlas never edits a CT's `.env` or compose files and never runs
  `docker system prune`, `volume prune` or `image prune -a`.
- **Nobody should have to read a changelog to keep Atlas working.** Anything people
  have to do outside Atlas (on the host, to the API token, in the compose file or
  in `cts.conf`) needs a check in `server/src/setup.ts`, in the same change. It
  finds out by itself whether that was done, and says how to do it. The Settings
  page and the notices show it. See "Setup checks" in `docs/api.md`. If the setup
  command (`server/src/pairing.ts`) can do it, let it, so people only ever need
  that one command on the host.
- Dark mode is true black with white text. Follow the system color scheme. No
  looping animations or spinners.
- Ask before adding a dependency.

## Env vars

| Var | Default | Meaning |
|---|---|---|
| `ATLAS_PORT` | `8080` | HTTP port inside the container (only redirects once HTTPS is on) |
| `ATLAS_DATA_DIR` | `./.data` (image: `/data`) | SQLite DB, later TLS and SSH files |
| `ATLAS_WEB_DIST` | `web/dist` | Built web assets (production only) |
| `NODE_ENV` | unset (image: `production`) | `production` serves the web app |
| `ATLAS_VERSION` | `dev` (image: the release tag) | Shown in the UI. Set by the release build, not by people |
| `ATLAS_PASSWORD_HASH` | unset | Optional argon2id hash of the admin password (secret; `bun server/src/main.ts hash-password` makes the line). When unset, the admin password is created on first visit in the web UI and stored in SQLite |
| `ATLAS_TLS_PORT` | `8443` | HTTPS port inside the container |
| `ATLAS_PUBLIC_HTTPS_PORT` | `443` | Port HTTP requests are redirected to when HTTPS is on |
| `ATLAS_TLS_CERT` / `ATLAS_TLS_KEY` | `<data dir>/tls/cert.pem` / `key.pem` | Optional; HTTPS turns on when both exist, otherwise Atlas serves plain HTTP |
| `ATLAS_PVE_URL` | unset | Proxmox API, e.g. `https://192.0.2.10:8006`. Required |
| `ATLAS_PVE_NODE` | auto-detected | Proxmox node name. Auto-detected from `/api2/json/nodes` when unset |
| `ATLAS_PVE_TOKEN_ID` | `atlas@pve!app` | API token ID |
| `ATLAS_PVE_TOKEN_SECRET` | unset | API token secret (secret). Required |
| `ATLAS_PVE_CA` | `<data dir>/pve-root-ca.pem` | Optional Proxmox cluster CA. Used when present; otherwise LAN self-signed certs are accepted |
| `ATLAS_PVE_STORAGE` | `local-lvm` | Storage whose usage the overview shows |
| `ATLAS_CHECK_HOURS` | `24` | Hours between the checks Atlas runs by itself once the host is paired. Whole number up to 168. `0`: only on Check now |
| `ATLAS_DISK_WARN_PERCENT` / `ATLAS_DISK_CRITICAL_PERCENT` | `80` / `90` | How full a CT, VM or storage has to be for a warning, and for a critical one. Whole percent, the first below the second |
| `ATLAS_SELF_CT` | unset | The CT Atlas runs in. Atlas refuses to stop, reboot or shrink it (also auto-detected during host pairing) |
| `ATLAS_CRITICAL_CTS` | unset | CT IDs, comma-separated, whose shutdown, stop, reboot and shrink need a second confirm |
| `ATLAS_SSH_HOST` / `ATLAS_SSH_PORT` / `ATLAS_SSH_USER` | host of `ATLAS_PVE_URL` / `22` / `root` | Where atlas-ctl runs |
| `ATLAS_SSH_KEY` | `<data dir>/ssh/id_ed25519` | Private key forced to atlas-ctl (secret; auto-generated on first pairing) |
| `ATLAS_SSH_HOST_KEY` | unset | Pinned ed25519 host key fingerprint, `SHA256:…` (saved automatically by host pairing, or set manually) |
