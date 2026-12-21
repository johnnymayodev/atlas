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
5. **CT 111**: `mkdir -p /var/lib/atlas/ssh`,
   copy the host's `/etc/pve/pve-root-ca.pem` to
   `/var/lib/atlas/pve-root-ca.pem`, and create the SSH key with
   `ssh-keygen -t ed25519 -N "" -f /var/lib/atlas/ssh/id_ed25519`, then
   `chown -R 1000:1000 /var/lib/atlas` (the key stays mode 600). Its `.pub` goes in the host's
   `authorized_keys` line from step 4. The host key needs no `known_hosts`:
   Atlas pins it with `ATLAS_SSH_HOST_KEY` (the default is the host's key).
6. **CT 111**: make the self-signed HTTPS cert in `/var/lib/atlas/tls/`
   (`cert.pem`, `key.pem`, readable by uid 1000) with `openssl`, with
   `subjectAltName=IP:192.168.1.111`.
7. **CT 111**: write `/root/atlas.env` (mode 600) with the
   `ATLAS_PASSWORD_HASH='…'` line from
   `docker run --rm -it ghcr.io/johnnymayodev/atlas:v0 bun server/src/main.ts hash-password`
   (keep the single quotes) and `ATLAS_PVE_TOKEN_SECRET=…`.
8. **CT 111**: copy `deploy/docker-compose.yml` to `/root/docker-compose.yml`,
   then `docker compose up -d`.
9. **Mac**: open `https://192.168.1.111`, accept the cert, and sign in.
