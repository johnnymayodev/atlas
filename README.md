# atlas

A LAN-only web app for a Proxmox VE host: container and VM status, Docker image update
checks, one-click updates with a restore point, apt updates in containers and VMs,
start/stop/reboot, and moving a container onto a smaller disk.

## Quick start

1. Create a Proxmox API token on your host (see [docs/host-setup.md](docs/host-setup.md)).
2. Copy [deploy/docker-compose.yml](deploy/docker-compose.yml), paste your
   Proxmox URL and API token into `environment`, and run:

   ```bash
   docker compose up -d
   ```

3. Open `http://<this-host>:8080`, create your admin password, and view your
   containers.
4. *(Optional)* Click **Enable updates** in Atlas and run the one-line
   command on your Proxmox host to unlock Docker image checks, one-click
   updates and package updates, in one or several containers and VMs at once.

## Development

```bash
bun install
bun run dev      # API on :8080, UI on http://localhost:5173
```
