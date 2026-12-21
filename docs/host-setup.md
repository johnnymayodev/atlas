# Host setup (draft)

The full numbered guide is written in Part 7 of the plan. Every server step is
run by the user, says which machine it runs on, and ends with a check.

Outline:

1. **Host**: take a `vzdump` of a test CT (107) as a first safety net.
2. **Host**: create CT 111 `atlas` (Debian 13, unprivileged, `nesting=1`,
   192.168.1.111, `onboot=1`) and install Docker in it.
3. **Host**: create role `AtlasOps`, user `atlas@pve` and token `atlas@pve!app`.
4. **Host**: install `atlas-ctl` and `/etc/atlas/cts.conf`, and add the
   restricted SSH key.
5. **CT 111**: `mkdir -p /var/lib/atlas && chown 1000:1000 /var/lib/atlas`,
   create the SSH key and TLS cert there, write `/root/atlas.env` (mode 600),
   copy `deploy/docker-compose.yml` to `/root/docker-compose.yml`, then
   `docker compose up -d`.
6. **Mac**: open Atlas and sign in.
