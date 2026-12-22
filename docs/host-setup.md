# Set up Atlas

Installs Atlas in its own container on a Proxmox VE host and connects the two.

**Host** is a root shell on the Proxmox host. **Atlas CT** is a root shell in
the container Atlas runs in (`pct enter <id>` on the host). Do the steps in
order, and don't go on until a step's check passes. Step 3 is the first that
gives Atlas access to anything.

You need:

- Proxmox VE with LXC containers that run Docker apps.
- A free CT ID and a free LAN address for Atlas.
- An amd64 host. The image isn't built for other platforms.

## Your values

Set these in every shell you open, **Host** and **Atlas CT**. The commands
below use them. The values here are examples.

```bash
CTID=211                # ID of the container Atlas runs in
ATLAS_IP=192.0.2.211    # its address
HOST_IP=192.0.2.10      # the Proxmox host's address
NODE=pve                # the Proxmox node's name (run `hostname` on the host)
VERSION=v0.2.0          # the Atlas release you're installing
```

Releases are listed at https://github.com/johnnymayodev/atlas/releases.

## 1. Create a container with Docker

Create an unprivileged Debian or Ubuntu container with ID `$CTID`, the fixed
address `$ATLAS_IP`, the `nesting=1` feature and "Start at boot" on. 1 core,
512 MB of memory and 8 GB of disk are enough.

Then in the **Atlas CT**, install Docker Engine and the Compose plugin with
[Docker's guide](https://docs.docker.com/engine/install/), and the tools used
below:

```bash
apt-get install -y curl openssl openssh-client
```

**Check:** `docker run --rm hello-world` prints "Hello from Docker!".

**If it goes wrong:** a permission error from `runc` usually means nesting is
off. `pct config $CTID` on the host must show `features: nesting=1`.

Atlas can also run on another machine on your LAN that has Docker. Then leave
out `ATLAS_SELF_CT` in step 5, and copy files with `scp` where this guide uses
`pct`.

## 2. Make the keys and the certificate

1. **Atlas CT:**

   ```bash
   mkdir -p /var/lib/atlas/ssh /var/lib/atlas/tls
   ssh-keygen -t ed25519 -N "" -C atlas -f /var/lib/atlas/ssh/id_ed25519
   openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 825 \
     -subj "/CN=atlas" -addext "subjectAltName=IP:$ATLAS_IP" \
     -keyout /var/lib/atlas/tls/key.pem -out /var/lib/atlas/tls/cert.pem
   chmod 600 /var/lib/atlas/tls/key.pem
   ```

2. **Host:** copy the Proxmox CA certificate, which lets Atlas check it's
   really talking to your host.

   ```bash
   pct push $CTID /etc/pve/pve-root-ca.pem /var/lib/atlas/pve-root-ca.pem
   ```

3. **Atlas CT:** give it all to the user Atlas runs as.

   ```bash
   chown -R 1000:1000 /var/lib/atlas
   ```

**Check:** `ls -lnR /var/lib/atlas` shows owner `1000 1000` everywhere, and
`-rw-------` on `id_ed25519` and `key.pem`.

**Undo:** `rm -r /var/lib/atlas`.

The certificate lasts 825 days. To renew it, run the `openssl`, `chmod` and
`chown` commands again, then `docker restart atlas`.

## 3. Install atlas-ctl and allow the SSH key

`atlas-ctl` is a script on the Proxmox host and the only command Atlas's key
can run. `cts.conf` lists the containers it may touch (see `update-flow.md`).

1. **Host:** download both files, and read them before you install them.

   ```bash
   cd /root
   curl -fsSLo atlas-ctl.new https://raw.githubusercontent.com/johnnymayodev/atlas/$VERSION/host/atlas-ctl
   curl -fsSLo cts.conf.new https://raw.githubusercontent.com/johnnymayodev/atlas/$VERSION/host/cts.conf.example
   ```

2. **Host:** install them.

   ```bash
   install -o root -g root -m 755 atlas-ctl.new /usr/local/sbin/atlas-ctl
   install -d -o root -g root -m 755 /etc/atlas
   install -o root -g root -m 644 cts.conf.new /etc/atlas/cts.conf
   rm atlas-ctl.new cts.conf.new
   ```

3. **Host:** open `/etc/atlas/cts.conf`. Replace the example sections with the
   containers Atlas should update. The file explains every key. Leave out
   Atlas's own container. Then check it:

   ```bash
   atlas-ctl inventory
   ```

   It prints one JSON line per listed CT and one per Docker container. It
   changes nothing.

4. **Host:** back up `authorized_keys`, then add the key. This file can also
   hold your own login keys, so only ever append to it (`>>`).

   ```bash
   cp /etc/pve/priv/authorized_keys /root/authorized_keys.before-atlas
   KEY=$(pct exec $CTID -- cut -d' ' -f1,2 /var/lib/atlas/ssh/id_ed25519.pub)
   case $KEY in
     "ssh-ed25519 AAAA"*) printf 'from="%s",restrict,command="/usr/local/sbin/atlas-ctl" %s atlas-ctl-key\n' "$ATLAS_IP" "$KEY" >> /etc/pve/priv/authorized_keys ;;
     *) echo "No key found, nothing added" ;;
   esac
   tail -n 1 /etc/pve/priv/authorized_keys
   ```

   The last line must start with `from="<Atlas's address>",restrict,command=`.
   Without that part the key would be a full root login.

5. **Host:** print the fingerprint of the host's SSH key. You need the
   `SHA256:…` part now and in step 5.

   ```bash
   ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
   ```

**Check:** keep this host shell open, and make sure you can still log in to
the host the way you normally do. Then in the **Atlas CT**:

```bash
ssh -i /var/lib/atlas/ssh/id_ed25519 root@$HOST_IP inventory
ssh -i /var/lib/atlas/ssh/id_ed25519 root@$HOST_IP id
```

- The first connection asks about the host key. It must be the fingerprint
  from part 5.
- `inventory` prints the JSON lines.
- `id` must be refused with a usage message. If it prints `uid=0(root)`, undo
  this step now.

**If it goes wrong:** a password prompt means the key wasn't accepted. Press
Ctrl+C and compare the line in `authorized_keys` with `id_ed25519.pub`.

**Undo:** `sed -i '/ atlas-ctl-key$/d' /etc/pve/priv/authorized_keys`, then
`rm /usr/local/sbin/atlas-ctl /etc/atlas/cts.conf`.

## 4. Create the API token

It can read status and start or stop guests, nothing else (`proxmox-api.md`).

**Host:**

```bash
pveum role add AtlasOps --privs "VM.Audit,VM.PowerMgmt,Sys.Audit,Datastore.Audit"
pveum user add atlas@pve --comment "Atlas"
pveum acl modify / --users atlas@pve --roles AtlasOps
pveum user token add atlas@pve app --privsep 1
pveum acl modify / --tokens 'atlas@pve!app' --roles AtlasOps
```

The fourth command prints the token's secret (`value`) **once**. Save it in
your password manager now.

**Check:** `pveum user token permissions atlas@pve app` lists only those four
privileges.

**If it goes wrong:** lost the secret? Run
`pveum user token remove atlas@pve app`, then the last two commands again.

**Undo:** `pveum user delete atlas@pve && pveum role delete AtlasOps`. This
removes the token too.

## 5. Write the settings

All in the **Atlas CT**. This guide keeps `atlas.env` and
`docker-compose.yml` in `/root`.

1. Make the password line. Type the password you want for Atlas, at least 12
   characters. It asks twice and shows nothing while you type:

   ```bash
   docker run --rm -it ghcr.io/johnnymayodev/atlas:$VERSION bun server/src/main.ts hash-password
   ```

2. Create the file so only root can read it:

   ```bash
   install -m 600 /dev/null /root/atlas.env
   ```

3. Open it in an editor and fill in your own values:

   ```
   ATLAS_PASSWORD_HASH='$argon2id$…'
   ATLAS_PVE_URL=https://192.0.2.10:8006
   ATLAS_PVE_NODE=pve
   ATLAS_PVE_TOKEN_SECRET=<the value from step 4>
   ATLAS_SSH_HOST_KEY=SHA256:<the fingerprint from step 3>
   ATLAS_SELF_CT=211
   ```

   - Keep the single quotes around the hash. Without them Docker Compose
     damages it.
   - `ATLAS_PVE_URL` uses the host's address (`$HOST_IP`).
   - `ATLAS_SELF_CT` is Atlas's own container (`$CTID`), so Atlas never stops
     itself.

4. Optional lines:

   | Line | What it does |
   |---|---|
   | `ATLAS_CRITICAL_CTS=201,204` | Stopping or rebooting these CTs needs a second confirm. Useful for a reverse proxy, a tunnel or DNS |
   | `ATLAS_PVE_STORAGE=local-zfs` | The storage whose usage the overview shows. Default: `local-lvm` |

**Check:** the token works and Proxmox's certificate is trusted. This prints
`200` and doesn't show the secret:

```bash
(TOKEN=$(sed -n 's/^ATLAS_PVE_TOKEN_SECRET=//p' /root/atlas.env)
 printf 'Authorization: PVEAPIToken=atlas@pve!app=%s\n' "$TOKEN" |
   curl -sS -o /dev/null -w '%{http_code}\n' -H @- \
     --cacert /var/lib/atlas/pve-root-ca.pem \
     https://$HOST_IP:8006/api2/json/nodes/$NODE/lxc)
```

**If it goes wrong:** `401` is a wrong secret. A certificate error means
`pve-root-ca.pem` from step 2 is missing, or the host's certificate doesn't
list the address you used. If you gave Proxmox its own certificate (ACME, for
example), put that certificate's CA in `pve-root-ca.pem` and use the name it
was issued for in `ATLAS_PVE_URL`.

## 6. Start Atlas

**Atlas CT:**

```bash
cd /root
curl -fsSLO https://raw.githubusercontent.com/johnnymayodev/atlas/$VERSION/deploy/docker-compose.yml
docker compose up -d
```

**Check:** after about 30 seconds `docker ps` says `(healthy)`, and
`docker logs atlas` says `atlas listening on https :8443`.

**If it goes wrong:**

| `docker logs atlas` says | Do this |
|---|---|
| `HTTPS off` | The files in `/var/lib/atlas/tls` are missing (step 2) |
| `not an argon2id hash` | The single quotes in `atlas.env` are missing (step 5) |
| `EACCES` or `unable to open database file` | `chown -R 1000:1000 /var/lib/atlas` |

After changing `atlas.env`, run `docker compose up -d` again. A plain
`docker restart` doesn't read it.

**Undo:** `docker compose down`. The data stays in `/var/lib/atlas`.

## 7. Sign in

1. Open `https://<Atlas's address>` in a browser. It warns because the
   certificate is self-signed, like the Proxmox UI's.
2. Before accepting, compare the certificate's SHA-256 fingerprint with the
   one from the **Atlas CT**:

   ```bash
   openssl x509 -in /var/lib/atlas/tls/cert.pem -noout -fingerprint -sha256
   ```

3. Sign in and press **Check now**.

**Check:** all your containers show with CPU and memory, and the ones in
`cts.conf` get an update status. Checking changes nothing. If something isn't
set up, Atlas says which setting or file is missing.

Atlas is for your LAN only. Don't put it behind a public reverse proxy or
tunnel.

Make a full backup of a container before you update it with Atlas for the
first time. Restore points live on the same host as the container.

## Update Atlas

**Atlas CT:**

```bash
cd /root && docker compose pull && docker compose up -d
```

If the release changed `host/atlas-ctl`, install the new one first (step 3,
parts 1 and 2, `atlas-ctl` only, so your `cts.conf` stays as it is).

To go back, set `image:` in `docker-compose.yml` to the older version's full
tag and run `docker compose up -d`.

## Remove Atlas

1. Keep or roll back any open restore point in Atlas first.
2. **Host:** undo step 3, then step 4.
3. **Host:** `rm -r /var/lib/atlas-ctl /var/log/atlas` deletes its job records
   and logs.
4. Remove the container Atlas ran in.
