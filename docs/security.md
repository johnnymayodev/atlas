# Security model

Atlas can power-cycle and update containers, so it is built to be safe even
if CT 111 itself is breached.

- **LAN only.** Atlas is never added to the Cloudflare tunnel (CT 101).
- **Proxmox API token** `atlas@pve!app`, privilege-separated, with a custom
  role `AtlasOps` = `VM.Audit, VM.PowerMgmt, Sys.Audit, Datastore.Audit` on
  `/`. It can read status and start, stop and reboot guests. It can't change
  config, disks, network, users or storage. Atlas verifies the API's
  certificate against the Proxmox cluster CA (`pve-root-ca.pem`), never with
  TLS checks off. Shutdown, stop and reboot of CT 111 (Atlas itself) are
  refused, and those actions on CT 101 (the tunnel) need a second confirm. See
  `proxmox-api.md`.
- **SSH key** in `/etc/pve/priv/authorized_keys` on the host with
  `from="192.168.1.111",restrict,command="/usr/local/sbin/atlas-ctl"`. The
  key can run only `atlas-ctl`, which accepts fixed verbs (`inventory`,
  `update`, `status`, `log`, `rollback`, `finalize`) and only CT IDs listed in
  the root-owned `/etc/atlas/cts.conf` on the host. Atlas can't add CTs or
  change what a recipe runs.
- **What `atlas-ctl` accepts.** Over SSH it reads only
  `SSH_ORIGINAL_COMMAND`, which must match
  `^(inventory|update|status|log|rollback|finalize)( [1-9][0-9]{0,8})?$`.
  Anything else, including an interactive login, gets a usage message. The
  internal `job` verb that systemd-run uses to start the detached work is
  only accepted from argv with no SSH session. The `ATLAS_CTL_*` path
  overrides used by the tests are dropped when `SSH_CONNECTION` is set (and
  sshd on the host only passes `LANG` and `LC_*` through). `cts.conf` is
  validated strictly: an unknown key or a value outside its pattern stops
  atlas-ctl. Job and restore records in `/var/lib/atlas-ctl` are parsed as
  key=value text, never sourced, and `log` only reads a path under
  `/var/log/atlas`.
- **Job logs** (`/var/log/atlas`, 30 days) pass through a redaction filter:
  `--token <value>` and any `…TOKEN…=`, `…SECRET…=` or `…PASSWORD…=` value
  become `[redacted]`, so the cloudflared tunnel token in
  `/root/cloudflared.sh` never reaches a log or Atlas.
- **If CT 111 is breached**, the attacker can see status, power-cycle CTs, and
  run allowlisted updates and rollbacks. They get no host shell, no config
  changes and no secrets from other CTs.
- **Container**: runs as uid 1000, not root. No `docker.sock` mount. Only
  `/var/lib/atlas` is writable from the CT.
- **Sign-in** (planned): one admin password hashed with argon2id
  (`Bun.password`). Sessions live in SQLite with an
  `HttpOnly; Secure; SameSite=Strict` cookie and a 12 h idle timeout. Login is
  limited to 5 tries per 15 min per IP. Every POST needs a same-origin check.
  HTTPS uses a self-signed cert, like the Proxmox UI.
- **Secrets** (API token secret, password hash, session key) live in
  `/root/atlas.env` on CT 111 (mode 600), loaded with `env_file`. The SSH key
  and TLS cert live in `/var/lib/atlas`. Never in the repo, the image or logs.
