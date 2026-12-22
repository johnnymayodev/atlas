# Host setup

Sets up CT 111 and connects it to the Proxmox host. You run every step.
**Host** is a root shell on `pve` (`ssh pve`), **CT 111** is a shell from
`pct enter 111` on the host, and **Mac** is a clone of this repo at the
version you're installing.

Needs a published image (`releasing.md`). Do the steps in order, and don't go
on until a step's check passes. Steps 1–3 only add things. Step 5 is the first
that gives Atlas access to anything.

## 1. Host: back up CT 107

Atlas's first real update will be ntfy, so keep a full copy of it.

```bash
vzdump 107 --storage local --mode snapshot --compress zstd
```

**Check:** `pvesm list local --content backup` lists a `vzdump-lxc-107-…tar.zst`.

**If it goes wrong:** nothing in CT 107 changes. Delete a broken file with
`pvesm free <volume ID>`.

## 2. Host: create CT 111

1. Make sure the address is free. This must show 100% packet loss:

   ```bash
   ping -c 2 192.168.1.111
   ```

2. Create it, with the same settings as the other small Docker CTs:

   ```bash
   pct create 111 local:vztmpl/debian-13-standard_13.6-1_amd64.tar.zst \
     --hostname atlas --cores 1 --memory 512 --swap 512 \
     --rootfs local-lvm:8 --unprivileged 1 --features nesting=1 --onboot 1 \
     --net0 name=eth0,bridge=vmbr0,firewall=1,ip=192.168.1.111/24,gw=192.168.1.1
   pct start 111
   ```

**Check:** `pct exec 111 -- ping -c 2 deb.debian.org` gets answers.

**If it goes wrong:** "volume … does not exist" means the template has a newer
name; `pveam list local` shows it.

**Undo:** `pct stop 111 && pct destroy 111`. Read the ID twice: this deletes
the container and its disk.

## 3. CT 111: install Docker

From Docker's own apt repository, like the other CTs:

```bash
apt-get update
apt-get install -y ca-certificates curl openssl openssh-client
install -m 0755 -d /etc/apt/keyrings
curl -fsSL https://download.docker.com/linux/debian/gpg -o /etc/apt/keyrings/docker.asc
chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/debian trixie stable" \
  > /etc/apt/sources.list.d/docker.list
apt-get update
apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
```

**Check:** `docker run --rm hello-world` prints "Hello from Docker!".

**If it goes wrong:** a permission error from `runc` usually means nesting is
off. `pct config 111` on the host must show `features: nesting=1`.

## 4. CT 111: make the keys and the certificate

```bash
mkdir -p /var/lib/atlas/ssh /var/lib/atlas/tls
ssh-keygen -t ed25519 -N "" -C atlas@ct111 -f /var/lib/atlas/ssh/id_ed25519
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 825 \
  -subj "/CN=atlas" -addext "subjectAltName=IP:192.168.1.111" \
  -keyout /var/lib/atlas/tls/key.pem -out /var/lib/atlas/tls/cert.pem
chmod 600 /var/lib/atlas/tls/key.pem
```

Then on the **Host**, copy the Proxmox CA certificate, which lets Atlas check
it's really talking to your host:

```bash
pct push 111 /etc/pve/pve-root-ca.pem /var/lib/atlas/pve-root-ca.pem
```

Back in **CT 111**, give it all to the user Atlas runs as:

```bash
chown -R 1000:1000 /var/lib/atlas
```

**Check:** `ls -lnR /var/lib/atlas` shows owner `1000 1000` everywhere, and
`-rw-------` on `id_ed25519` and `key.pem`.

**Undo:** `rm -r /var/lib/atlas`.

The certificate lasts 825 days. To renew it, run the `openssl`, `chmod` and
`chown` commands again, then `docker restart atlas`.

## 5. Host: install atlas-ctl and allow the SSH key

`atlas-ctl` is the only command Atlas's key can run. `cts.conf` lists the CTs
it may touch (see `update-flow.md`).

1. **Mac**, in the repo:

   ```bash
   scp host/atlas-ctl pve:/root/atlas-ctl.new
   scp host/cts.conf.example pve:/root/cts.conf.new
   ```

2. **Host:** install both.

   ```bash
   install -o root -g root -m 755 /root/atlas-ctl.new /usr/local/sbin/atlas-ctl
   install -d -o root -g root -m 755 /etc/atlas
   install -o root -g root -m 644 /root/cts.conf.new /etc/atlas/cts.conf
   rm /root/atlas-ctl.new /root/cts.conf.new
   ```

3. **Host:** read `/etc/atlas/cts.conf` and remove any CT that Atlas shouldn't
   update. Then check it:

   ```bash
   atlas-ctl inventory
   ```

   It prints one JSON line per listed CT and one per Docker container. It
   changes nothing.

4. **Host:** back up `authorized_keys`, then add the key. This file also holds
   your own login keys, so only ever append to it (`>>`).

   ```bash
   cp /etc/pve/priv/authorized_keys /root/authorized_keys.before-atlas
   KEY=$(pct exec 111 -- cut -d' ' -f1,2 /var/lib/atlas/ssh/id_ed25519.pub)
   case $KEY in
     "ssh-ed25519 AAAA"*) printf 'from="192.168.1.111",restrict,command="/usr/local/sbin/atlas-ctl" %s atlas@ct111\n' "$KEY" >> /etc/pve/priv/authorized_keys ;;
     *) echo "No key found, nothing added" ;;
   esac
   tail -n 1 /etc/pve/priv/authorized_keys
   ```

   The last line must start with `from="192.168.1.111",restrict,command=`.
   Without that part the key would be a full root login.

**Check:** keep this host shell open. From the **Mac**, `ssh pve hostname`
still works. Then in **CT 111**:

```bash
ssh -i /var/lib/atlas/ssh/id_ed25519 root@192.168.1.99 inventory
ssh -i /var/lib/atlas/ssh/id_ed25519 root@192.168.1.99 id
```

- The first connection asks about the host key. It must be
  `SHA256:ak2DpNvpQgiVfLAVhrBgQpmwSq5jIOFC8Z3kcOfq3Bg`.
- `inventory` prints the JSON lines.
- `id` must be refused with a usage message. If it prints `uid=0(root)`, undo
  this step now.

**If it goes wrong:** a password prompt means the key wasn't accepted. Press
Ctrl+C and compare the line in `authorized_keys` with `id_ed25519.pub`.

**Undo:** `sed -i '/ atlas@ct111$/d' /etc/pve/priv/authorized_keys`, then
`rm /usr/local/sbin/atlas-ctl /etc/atlas/cts.conf`.

## 6. Host: create the API token

It can read status and start or stop guests, nothing else (`proxmox-api.md`).

```bash
pveum role add AtlasOps --privs "VM.Audit,VM.PowerMgmt,Sys.Audit,Datastore.Audit"
pveum user add atlas@pve --comment "Atlas ops app"
pveum acl modify / --users atlas@pve --roles AtlasOps
pveum user token add atlas@pve app --privsep 1
pveum acl modify / --tokens 'atlas@pve!app' --roles AtlasOps
```

The fourth command prints the token's secret (`value`) **once**. Save it in
1Password now.

**Check:** `pveum user token permissions atlas@pve app` lists only those four
privileges.

**If it goes wrong:** lost the secret? Run
`pveum user token remove atlas@pve app`, then the last two commands again.

**Undo:** `pveum user delete atlas@pve && pveum role delete AtlasOps`. This
removes the token too.

## 7. CT 111: write the settings

1. Make the password line. Type the password you want for Atlas, at
   least 12 characters. It asks twice and shows nothing while you type:

   ```bash
   docker run --rm -it ghcr.io/johnnymayodev/atlas:v0 bun server/src/main.ts hash-password
   ```

2. Create the file so only root can read it, then open it:

   ```bash
   install -m 600 /dev/null /root/atlas.env
   nano /root/atlas.env
   ```

3. Put in these two lines. Keep the single quotes around the hash: without
   them Docker Compose damages it.

   ```
   ATLAS_PASSWORD_HASH='$argon2id$…'
   ATLAS_PVE_TOKEN_SECRET=<the value from step 6>
   ```

**Check:** the token works and Proxmox's certificate is trusted. This prints
`200` and doesn't show the secret:

```bash
(. /root/atlas.env
 printf 'Authorization: PVEAPIToken=atlas@pve!app=%s\n' "$ATLAS_PVE_TOKEN_SECRET" |
   curl -sS -o /dev/null -w '%{http_code}\n' -H @- \
     --cacert /var/lib/atlas/pve-root-ca.pem \
     https://192.168.1.99:8006/api2/json/nodes/pve/lxc)
```

**If it goes wrong:** `401` is a wrong secret. A certificate error means
`pve-root-ca.pem` from step 4 is missing or wrong. If step 1 says
`unauthorized` or `denied`, the image isn't public yet (`releasing.md`).

## 8. CT 111: start Atlas

1. **Mac**, in the repo:

   ```bash
   scp deploy/docker-compose.yml pve:/root/atlas-compose.yml
   ```

2. **Host:**

   ```bash
   pct push 111 /root/atlas-compose.yml /root/docker-compose.yml && rm /root/atlas-compose.yml
   ```

3. **CT 111:**

   ```bash
   cd /root && docker compose up -d
   ```

**Check:** after about 30 seconds `docker ps` says `(healthy)`, and
`docker logs atlas` says `atlas listening on https :8443`.

**If it goes wrong:**

| `docker logs atlas` says | Do this |
|---|---|
| `HTTPS off` | The files in `/var/lib/atlas/tls` are missing (step 4) |
| `not an argon2id hash` | The single quotes in `atlas.env` are missing (step 7) |
| `EACCES` or `unable to open database file` | `chown -R 1000:1000 /var/lib/atlas` |

After changing `atlas.env`, run `docker compose up -d` again. A plain
`docker restart` doesn't read it.

**Undo:** `docker compose down`. The data stays in `/var/lib/atlas`.

## 9. Mac: sign in

1. Open https://192.168.1.111. The browser warns because the certificate is
   self-signed, like the Proxmox UI's.
2. Before accepting, compare the certificate's SHA-256 fingerprint with the
   one from **CT 111**:

   ```bash
   openssl x509 -in /var/lib/atlas/tls/cert.pem -noout -fingerprint -sha256
   ```

3. Sign in and press **Check now**.

**Check:** all your containers show with CPU and memory, and the ones in
`cts.conf` get an update status. Checking changes nothing.

Don't add Atlas to the Cloudflare tunnel. It's for the LAN only.

## Update Atlas

**CT 111:**

```bash
cd /root && docker compose pull && docker compose up -d && docker image prune -f
```

If the release changed `host/atlas-ctl`, install the new one first (step 5,
parts 1 and 2, `atlas-ctl` only, so your `cts.conf` stays as it is).

To go back, set `image:` in `/root/docker-compose.yml` to the older version,
for example `ghcr.io/johnnymayodev/atlas:v0.1.0`, and run
`docker compose up -d`.

## Remove Atlas

1. Keep or roll back any open restore point in Atlas first.
2. **Host:** undo step 5, then step 6, then step 2.
3. **Host:** `rm -r /var/lib/atlas-ctl /var/log/atlas` deletes its job records
   and logs.
