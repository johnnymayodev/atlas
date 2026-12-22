# atlas

A LAN-only web app for a Proxmox VE host: container status, Docker image update
checks, one-click updates with a restore point, and start/stop/reboot.

Runs as a Docker Compose service. See [deploy/docker-compose.yml](deploy/docker-compose.yml)
and [docs/](docs/). To install it, follow [docs/host-setup.md](docs/host-setup.md).

```bash
bun install
bun run dev      # API on :8080, UI on http://localhost:5173
```
