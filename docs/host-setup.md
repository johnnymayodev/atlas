# Host setup (draft)

The full numbered guide is written in Part 7 of the plan. Every server step is
run by the user, says which machine it runs on, and ends with a check.

Outline:

1. **Host**: take a `vzdump` of a test CT (107) as a first safety net.
2. **Host**: create CT 111 `atlas` (Debian 13, unprivileged, `nesting=1`,
   192.168.1.111, `onboot=1`) and install Docker in it.
3. **Host**: create role `AtlasOps`, user `atlas@pve` and token `atlas@pve!app`.
4. **Host**: install `host/atlas-ctl` as `/usr/local/sbin/atlas-ctl`
   (root, 755) and `host/cts.conf.example` as `/etc/atlas/cts.conf` (root,
   644), and add the restricted SSH key. atlas-ctl creates
   `/var/lib/atlas-ctl` and `/var/log/atlas` itself.
5. **CT 111**: `mkdir -p /var/lib/atlas && chown 1000:1000 /var/lib/atlas`,
   copy the host's `/etc/pve/pve-root-ca.pem` to
   `/var/lib/atlas/pve-root-ca.pem`, create the SSH key and TLS cert there, write `/root/atlas.env` (mode 600),
   copy `deploy/docker-compose.yml` to `/root/docker-compose.yml`, then
   `docker compose up -d`.
6. **Mac**: open Atlas and sign in.
