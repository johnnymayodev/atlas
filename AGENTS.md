# AGENTS.md

Atlas is a LAN-only web app that shows the state of the Proxmox containers on
the user's homelab host, checks their Docker apps for new images, and updates
them with one click. It runs in CT 111 (192.168.1.111) as a Docker Compose
service and is **never** exposed to the internet.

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
- `deploy/docker-compose.yml`: the file that goes in `/root` of CT 111.
- `docs/`: how Atlas works. Update it in the same change when behavior changes.

## Rules

- **Never add an endpoint that runs arbitrary commands or shells.** Atlas
  reaches the host only through the Proxmox API token and the forced-command
  SSH key (`atlas-ctl` verbs). See `docs/security.md`.
- Never mount `/var/run/docker.sock` into the Atlas container.
- Never log secrets (API token, password hash, session key, SSH key).
- Atlas never edits a CT's `.env` or compose files and never runs
  `docker system prune`, `volume prune` or `image prune -a`.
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
| `ATLAS_PASSWORD_HASH` | unset | argon2id hash of the admin password (secret; `bun server/src/main.ts hash-password` makes the line). Unset: sign-in disabled |
| `ATLAS_TLS_PORT` | `8443` | HTTPS port inside the container |
| `ATLAS_PUBLIC_HTTPS_PORT` | `443` | Port HTTP requests are redirected to |
| `ATLAS_TLS_CERT` / `ATLAS_TLS_KEY` | `<data dir>/tls/cert.pem` / `key.pem` | HTTPS is on only when both exist |
| `ATLAS_PVE_URL` | `https://192.168.1.99:8006` | Proxmox API |
| `ATLAS_PVE_NODE` | `pve` | Proxmox node name |
| `ATLAS_PVE_TOKEN_ID` | `atlas@pve!app` | API token ID |
| `ATLAS_PVE_TOKEN_SECRET` | unset | API token secret (secret: `/root/atlas.env`) |
| `ATLAS_PVE_CA` | `<data dir>/pve-root-ca.pem` | Proxmox cluster CA used to verify the API's cert |
| `ATLAS_SSH_HOST` / `ATLAS_SSH_PORT` / `ATLAS_SSH_USER` | `192.168.1.99` / `22` / `root` | Where atlas-ctl runs |
| `ATLAS_SSH_KEY` | `<data dir>/ssh/id_ed25519` | Private key forced to atlas-ctl (secret) |
| `ATLAS_SSH_HOST_KEY` | `SHA256:ak2DpNvpQgiVfLAVhrBgQpmwSq5jIOFC8Z3kcOfq3Bg` | Pinned host key fingerprint |
