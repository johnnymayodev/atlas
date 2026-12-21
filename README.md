# atlas

A LAN-only ops app for a Proxmox homelab: container status, Docker image
update checks, one-click updates with a restore point, and start/stop/reboot.

Runs as a Docker Compose service. See [deploy/docker-compose.yml](deploy/docker-compose.yml)
and [docs/](docs/).

```bash
bun install
bun run dev      # API on :8080, UI on http://localhost:5173
```
