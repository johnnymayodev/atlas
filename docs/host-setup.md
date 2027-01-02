# Set up Atlas

Atlas runs as a single Docker Compose service on your LAN (either inside its
own unprivileged LXC container on Proxmox or on another Docker host).

You need:

- Proxmox VE (amd64 image).
- Docker and the Compose plugin on the host or CT that runs Atlas.

## 1. Create a Proxmox API token

Run this once as root on your **Proxmox host**. The token can only read status
and start/stop/reboot containers (`proxmox-api.md`):

```bash
pveum role add AtlasOps --privs "VM.Audit,VM.PowerMgmt,Sys.Audit,Datastore.Audit"
pveum user add atlas@pve --comment "Atlas"
pveum acl modify / --users atlas@pve --roles AtlasOps
pveum user token add atlas@pve app --privsep 1
pveum acl modify / --tokens 'atlas@pve!app' --roles AtlasOps
```

Copy the `value` printed by `pveum user token add` — Proxmox only shows it once.

*(Prefer the Proxmox UI? Create role `AtlasOps` with those four privileges,
create user `atlas@pve`, add token `app` with Privilege Separation enabled, and
grant `AtlasOps` on `/` to both the user and token.)*

## 2. Start Atlas with Docker Compose

Copy [deploy/docker-compose.yml](../deploy/docker-compose.yml) to any folder,
paste your Proxmox URL and token secret into `environment:`, and start it:

```yaml
services:
  atlas:
    image: ghcr.io/johnnymayodev/atlas:v0
    container_name: atlas
    restart: unless-stopped
    ports:
      - "8080:8080"
    environment:
      ATLAS_PVE_URL: https://192.0.2.10:8006
      ATLAS_PVE_TOKEN_ID: atlas@pve!app
      ATLAS_PVE_TOKEN_SECRET: <the token value from step 1>
    volumes:
      - /etc/localtime:/etc/localtime:ro
      - atlas_data:/data

volumes:
  atlas_data:
```

```bash
docker compose up -d
```

Open `http://<atlas-host>:8080` in your browser, create an admin password (at
least 12 characters), and you're in. All of your Proxmox LXC containers, host
stats, and start/stop/reboot controls work immediately.

## 3. Enable Docker updates (optional)

Proxmox's API can't inspect or update Docker containers running inside your
LXCs. To unlock Docker image update checks and one-click updates with
snapshots/rollbacks:

1. Click **Enable updates** in Atlas.
2. Copy the one-line command it shows and run it as root on your **Proxmox host**.

That command:

- Installs `/usr/local/sbin/atlas-ctl` (matching your running Atlas image).
- Appends Atlas's auto-generated SSH public key to `/etc/pve/priv/authorized_keys`
  with `restrict,command="/usr/local/sbin/atlas-ctl"` (backing up the file to
  `/root/authorized_keys.before-atlas` first).
- Adds what Atlas's API token lacks to the role `AtlasOps`, and prints what it
  added. That's the four privileges from step 1 and, on Proxmox VE 9 or later, the
  read-only `VM.GuestAgent.Audit` for [VM disk usage](#see-how-full-vm-disks-are).
  If the token or its user doesn't have the role, they get it on `/`. Nothing is
  taken away, and a role with another name stays as it is.
- Scans your running LXC containers for Docker Compose apps and creates
  `/etc/atlas/cts.conf` (leaving any existing `cts.conf` untouched).
- Sends the host's SSH key fingerprint (and Atlas's own CT ID, if detected)
  back to Atlas so updates start working immediately without restarting Atlas.

You can edit `/etc/atlas/cts.conf` at any time to add `script` recipes, enable
`quiesce = yes` for databases, add health `probe` URLs, or remove containers.
See [host/cts.conf.example](../host/cts.conf.example) for every option.

The same command unlocks **Shrink disk**, which moves a container onto a smaller
root disk. That works for every container except Atlas's own, also for those that
aren't in `cts.conf`. The container is off while it's backed up and restored, and
the backup needs space on the `local` storage (`dump_storage` in `cts.conf`) until
you choose Keep or Roll back.

It also unlocks **Update packages**, which runs `apt update`, `apt upgrade -y` or
both in a running container or VM, through sudo if you like and it's there. That works for everything
with apt (Debian, Ubuntu and the like), and needs no entry in `cts.conf`. The button on
the Guests page does it in several at once, each with its own choices. There's no
restore point for it, so take a snapshot in Proxmox first if you want one. A VM needs
`qemu-guest-agent` installed and running, and **Options → QEMU Guest Agent** turned on in Proxmox. The
VM has to be shut down and started once after turning it on.

Make a full backup of a container before updating or shrinking it with Atlas for
the first time. Restore points live on the same host as the container.

## When something doesn't work

Open **Settings** in Atlas. It lists everything outside Atlas that it needs, like
the token's permissions, `atlas-ctl` and `cts.conf`, and shows the steps for
whatever is missing. Atlas also shows a notice when something there needs you,
for example after an update.

## Optional hardening & settings

Everything below is optional — Atlas works out of the box without any of it.

| Setting | Purpose |
|---|---|
| `ATLAS_PVE_NODE` | Required only if your Proxmox cluster has more than one node (auto-detected for single-node hosts). |
| `ATLAS_PVE_STORAGE` | Storage pool shown in the overview. Default: `local-lvm`. |
| `ATLAS_CHECK_HOURS` | How often Atlas checks app health and images by itself, in hours. Default: `24`. `0` turns that off, and Atlas only checks when you press Check now. |
| `ATLAS_DISK_WARN_PERCENT` / `ATLAS_DISK_CRITICAL_PERCENT` | How full a disk has to be for an amber and for a red warning. Default: `80` and `90`. |
| **VM disk usage** | See [below](#see-how-full-vm-disks-are). |
| `ATLAS_SELF_CT` | CT ID Atlas runs in (refuses to stop, reboot or shrink itself; auto-detected during step 3 if Atlas runs in an LXC). |
| `ATLAS_CRITICAL_CTS` | Comma-separated CT IDs whose stop, shutdown, reboot or shrink requires a second confirm (e.g. `201,204`). |
| `ATLAS_PASSWORD_HASH` | Pre-set the admin password hash via env var (`docker run --rm -it ghcr.io/johnnymayodev/atlas:v0 bun server/src/main.ts hash-password`). |
| **Strict Proxmox CA check** | Copy `/etc/pve/pve-root-ca.pem` into `/data/pve-root-ca.pem` (or mount it and set `ATLAS_PVE_CA`). When present, Atlas verifies the Proxmox certificate against it. |
| **Built-in HTTPS** | Mount `cert.pem` and `key.pem` at `/data/tls/` and expose `"443:8443"` (and `"80:8080"` for redirects). Atlas serves HTTPS automatically when both files exist. |

Atlas is for your LAN only. Don't expose it to the public internet.

### Forgot the admin password

Make a new hash, and give it to Atlas as `ATLAS_PASSWORD_HASH`. It wins over
the password you created in the browser.

```sh
docker run --rm -it ghcr.io/johnnymayodev/atlas:v0 bun server/src/main.ts hash-password
```

The command asks for the new password and prints one line. Save that line,
with its single quotes, in a file named `atlas.env` next to Atlas's
`docker-compose.yml`. Add `env_file: atlas.env` to the `atlas` service, then
run `docker compose up -d`. Don't put the hash under `environment:`, where
Compose would read its `$` signs as variables.

### See how full VM disks are

Proxmox can't look inside a VM, so without this Atlas only shows the size of its
disk and can't warn about it. Containers and storage need nothing extra.

This needs **Proxmox VE 9 or later**, and one more read-only privilege in Atlas's
role. The command from step 3 adds it. Without that command, add it yourself:

```bash
pveum role modify AtlasOps --append 1 --privs VM.GuestAgent.Audit
```

Then, for each VM, install `qemu-guest-agent` in it and turn on **Options → QEMU
Guest Agent** in Proxmox. The VM has to be shut down and started once after that.

The privilege lets Atlas ask guest agents for information. It can't run commands
or read files in a VM. **Update packages** in a VM doesn't need it: that goes through
`atlas-ctl`. Proxmox VE 8 has no such read-only privilege (only
`VM.Monitor`, which allows far more), so leave it out there.

## Update Atlas

If Atlas runs in a CT on this Proxmox host, it can update itself: it shows up on
the Updates page like any other container. Atlas takes a restore point, replaces
its own container and comes back after a short while. If the new version doesn't
get healthy, the Proxmox host puts the old one back by itself.

The command from step 3 sets this up when it creates `/etc/atlas/cts.conf`. If
you already had that file, open Atlas's container in Atlas and press **Set up
Atlas updates**. Run the command it shows, add the lines it prints to
`cts.conf`, and press **Check now**. They look like this:

```ini
[211]
recipe = compose
dir = /opt/atlas
auto_rollback = yes
```

`dir` is the folder with Atlas's compose file. Run the command before you add the
lines: an older `atlas-ctl` doesn't know `auto_rollback` and stops at it.

If Atlas doesn't come back, run `atlas-ctl status 211` and
`atlas-ctl rollback 211` as root on the Proxmox host.

On another Docker host, or to do it by hand:

```bash
docker compose pull && docker compose up -d
```

An update doesn't change `atlas-ctl` on the Proxmox host. Atlas tells you when it
no longer matches: press **Show the command** in that notice, or **Update
atlas-ctl** on the Host page, and run the command as root on the Proxmox host. You
can also copy the release's `host/atlas-ctl` to `/usr/local/sbin/atlas-ctl` and
press **Check again** on the Host page. Your existing
`/etc/atlas/cts.conf` is kept untouched.

## Remove Atlas

1. Keep or roll back any open restore point in Atlas first.
2. Stop and remove the Compose stack (`docker compose down -v` to also remove the volume).
3. On the **Proxmox host** (if you ran step 3):
   ```bash
   sed -i '/ atlas-ctl-key$/d' /etc/pve/priv/authorized_keys
   rm -rf /usr/local/sbin/atlas-ctl /etc/atlas /var/lib/atlas-ctl /var/log/atlas
   ```
4. On the **Proxmox host**, remove the API token and role:
   ```bash
   pveum user delete atlas@pve && pveum role delete AtlasOps
   ```
