# Security model

Atlas can power-cycle and update containers, so it is built to be safe even
if its own container is breached.

- **LAN only.** Never expose Atlas through a public reverse proxy or tunnel.
- **Proxmox API token** `atlas@pve!app`, privilege-separated, with a custom
  role `AtlasOps` = `VM.Audit, VM.PowerMgmt, Sys.Audit, Datastore.Audit` on
  `/`. It can read status and start, stop and reboot guests. It can't change
  config, disks, network, users or storage. Atlas verifies the API's
  certificate against the Proxmox cluster CA (`pve-root-ca.pem`), never with
  TLS checks off. Shutdown, stop and reboot of Atlas's own CT
  (`ATLAS_SELF_CT`) are refused, and those actions on the CTs in
  `ATLAS_CRITICAL_CTS` need a second confirm. See `proxmox-api.md`.
- **SSH key** in `/etc/pve/priv/authorized_keys` on the host with
  `from="<Atlas's address>",restrict,command="/usr/local/sbin/atlas-ctl"`. The
  key can run only `atlas-ctl`, which accepts fixed verbs (`inventory`,
  `update`, `status`, `log`, `rollback`, `finalize`) and only CT IDs listed in
  the root-owned `/etc/atlas/cts.conf` on the host. Atlas can't add CTs or
  change what a recipe runs.
- **SSH client** (`server/src/atlas-ctl.ts`, the `ssh2` package). The host
  key is pinned: `ATLAS_SSH_HOST_KEY` (the host's ed25519 key) is compared on
  every connection, and a mismatch stops the connection before the key is
  offered. There is no default: without it Atlas doesn't connect. (ssh2 accepts
  any host key when no `hostVerifier` is set, so one is always set.) No password or
  keyboard-interactive login. Each call opens a new connection with a fixed
  command line (`<verb>` or `<verb> <id>`), a timeout and an 8 MiB output cap.
  The private key is read from `/data/ssh/id_ed25519` and never logged or put
  in an error message.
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
  become `[redacted]`, so a token in a `script` recipe's script doesn't reach
  a log or Atlas in those forms.
- **If Atlas's container is breached**, the attacker can see status, power-cycle CTs, and
  run allowlisted updates and rollbacks. They get no host shell, no config
  changes and no secrets from other CTs.
- **Container**: runs as uid 1000, not root. No `docker.sock` mount. Only
  `/var/lib/atlas` is writable from the CT.
- **Sign-in**: one admin password, stored only as an argon2id hash
  (`Bun.password`) in `ATLAS_PASSWORD_HASH`. Without it, sign-in is disabled
  (503). Code: `server/src/auth.ts`.
  - Every `/api/*` path except `health`, `login`, `logout` and `session` needs
    a session (401 otherwise).
  - Sessions live in SQLite. The `atlas_session` cookie holds a random 256-bit
    token; the DB stores only its SHA-256, so a copied DB can't be used as a
    cookie. Cookie: `HttpOnly; Secure; SameSite=Strict; Path=/`. Sessions end
    after 12 h without a request (`Max-Age` follows along). `Secure` is left
    off only in development over plain `http://` (Safari drops Secure cookies
    on localhost).
  - Sign-in is limited to 5 attempts per 15 min per client IP (sliding
    window, 429 with `Retry-After`). The attempt is counted before the
    password check, so parallel guesses can't slip past; a correct password
    clears the count. The count is in memory. The IP comes from the socket:
    nothing proxies Atlas, so `X-Forwarded-For` is ignored.
  - **Same-origin check** on every request that isn't GET, HEAD or OPTIONS,
    JSON included: `Origin` must equal Atlas's own origin, or, if a browser
    leaves it out, `Sec-Fetch-Site` must be `same-origin`. Anything else is a
    403. (Hono's `csrf` middleware only checks form content types, so it
    isn't used.) A DNS-rebinding page could pass this check, but it carries
    no Atlas cookie, so it can only reach the rate-limited login.
- **HTTPS**: with `/data/tls/cert.pem` and `key.pem` present, Atlas serves
  HTTPS on 8443 (compose maps 443), and port 8080 (mapped to 80) only answers
  `/api/health` for the Docker healthcheck and redirects everything else to
  `https://` with a 308. The cert is self-signed, made with `openssl`
  during setup, like the Proxmox UI's. Without the files Atlas serves plain HTTP (dev).
- **Secrets** (API token secret, password hash) live in
  `atlas.env` next to the Compose file (mode 600), loaded with `env_file`. The SSH key
  (`/var/lib/atlas/ssh/id_ed25519`) and TLS cert live in `/var/lib/atlas`. Never in the repo, the image or logs.
  The password hash must stay single-quoted in `atlas.env`: compose expands
  `$` in unquoted `env_file` values, which mangles an argon2 hash. Atlas
  refuses to start with a hash that isn't argon2id and doesn't echo it.
