# Security model

Atlas can power-cycle and update containers, shrink their disks, and upgrade the
system packages of containers and VMs, so it is
built to limit the damage even if its own container is breached.

- **LAN only.** Never expose Atlas through a public reverse proxy or tunnel.
- **Proxmox API token** `atlas@pve!app`, privilege-separated, with a custom
  role `AtlasOps` = `VM.Audit, VM.PowerMgmt, Sys.Audit, Datastore.Audit` on
  `/`. It can read status and start, stop and reboot guests. It can't change
  config, disks, network, users or storage. The optional
  `VM.GuestAgent.Audit` (`host-setup.md`) adds reading what guest agents report,
  not running anything in a VM. Package updates in a VM don't use the token: they go
  through the SSH key below. By default on LAN, Atlas accepts
  Proxmox's self-signed HTTPS certificate; placing the cluster CA at
  `/data/pve-root-ca.pem` (or setting `ATLAS_PVE_CA`) enables strict CA
  verification. Shutdown, stop and reboot of Atlas's own CT
  (`ATLAS_SELF_CT`, or auto-detected during pairing) are refused, and those
  actions on the CTs in `ATLAS_CRITICAL_CTS` need a second confirm. See
  `proxmox-api.md`.
- **SSH key** in `/etc/pve/priv/authorized_keys` on the host with
  `restrict,command="/usr/local/sbin/atlas-ctl"`. Atlas auto-generates an
  ed25519 keypair in `/data/ssh/id_ed25519` (mode 600) on first pairing. The
  key can run only `atlas-ctl`, which accepts fixed verbs (`inventory`,
  `version`, `update`, `shrink-plan`, `shrink`, `apt-plan`, `apt`, `status`, `log`, `rollback`, `finalize`).
  Which CTs they take:
  - `update` only takes CT IDs listed in the root-owned `/etc/atlas/cts.conf` on
    the host. It's the only verb that runs something a recipe names. Atlas can't
    add CTs or change what a recipe runs.
  - `shrink-plan` and `shrink` take any CT. The caller picks the CT and a whole
    number of GiB, nothing else: the storage, the mounts and every other option
    come from the CT's own config. The size has to be within the limits
    atlas-ctl works out itself.
  - `apt-plan` and `apt` take any CT or VM that runs, Atlas's own included.
    `apt-plan` takes only the ID, and looks whether apt and sudo work. For `apt`,
    the caller picks the ID, one of three modes (`update`, `upgrade`, `full`) and whether to use sudo.
    No package name, option or command ever comes from Atlas: the scripts that run
    in the CT or VM are fixed text in atlas-ctl. What gets installed comes from the
    package sources set up in it. Starting it in several at once is one such `apt`
    per CT or VM, with the same checks.
  - `rollback` and `finalize` take any CT, but only act on a restore point
    atlas-ctl recorded itself. The path of an archive never comes from Atlas.
- **Atlas's own CT is never shrunk.** The job would take Atlas down and a failure
  couldn't be rolled back from the UI. The server refuses it for `ATLAS_SELF_CT`,
  and atlas-ctl refuses any CT with `auto_rollback = yes`. atlas-ctl can't tell
  otherwise which CT Atlas runs in. Shrinking a CT in `ATLAS_CRITICAL_CTS` needs
  the same second confirm as stopping it.
- **Atlas's own updates** go through the same verbs. An attacker in Atlas's
  container could start its update or rollback, but not choose the image: that
  is in the compose file in the CT, which the container can't write. Atlas
  can't update `atlas-ctl`, because whoever can replace it is root on the host.
  It only compares checksums (`version`) and shows the command to run there.
  That's a reminder, not an integrity check: the script reports on itself.
- **Host pairing** (`server/src/pairing.ts`) uses a random 256-bit one-time
  token (valid 15 min, created only by an authenticated admin via
  `POST /api/pair/start`). `POST /api/pair/complete` accepts only a validated
  `SHA256:…` host key fingerprint and optional numeric `selfCt` and consumes
  the token on success. The setup script runs as root on the host. Besides
  installing `atlas-ctl` and the key, it adds what Atlas's API token lacks to the
  role `AtlasOps` and prints it. Which privileges those can be is fixed in
  `server/src/setup.ts` (the ones above), it takes none away, and it leaves a role
  with another name alone. So a privilege you removed from `AtlasOps` on purpose
  comes back when you run the command again. Use a role with another name to
  prevent that.
- **SSH client** (`server/src/atlas-ctl.ts`, the `ssh2` package). The host
  key is pinned: `ATLAS_SSH_HOST_KEY` (or the fingerprint saved during pairing)
  is compared on every connection, and a mismatch stops the connection before
  the key is offered. There is no default: without it Atlas doesn't connect.
  (ssh2 accepts any host key when no `hostVerifier` is set, so one is always
  set.) No password or keyboard-interactive login. Each call opens a new
  connection with a fixed command line (`<verb>`, `<verb> <id>`,
  `shrink <id> <gib>` or `apt <id> <mode> [sudo]`), a timeout and an 8 MiB output cap.
  At most 6 are open at once and the rest wait, because sshd drops logins when many
  come in together. The private key is read from `/data/ssh/id_ed25519`
  and never logged or put in an error message.
- **What `atlas-ctl` accepts.** Over SSH it reads only
  `SSH_ORIGINAL_COMMAND`, which must match
  `^((inventory|version|update|shrink-plan|apt-plan|status|log|rollback|finalize)( [1-9][0-9]{0,8})?|shrink [1-9][0-9]{0,8} [1-9][0-9]{0,3}|apt [1-9][0-9]{0,8} (update|upgrade|full)( sudo)?)$`.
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
- **If Atlas's container is breached**, the attacker can see status, power-cycle
  CTs, run allowlisted updates and rollbacks, shrink the disk of any CT that
  passes the checks, and upgrade the packages of any running CT or VM. They get no
  host shell, no config changes beyond the root disk's size, and no secrets from
  other CTs or VMs. What shrinking adds to the damage:
  - Any CT can be taken down for as long as its backup and restore take, also one
    that isn't in `cts.conf`.
  - A rollback loses what was written in the CT since the shrink, so shrinking
    and rolling back later destroys that data. Deleting the restore point
    (`finalize`) only removes the way back.
  - Snapshots, extra disks and the host's other backups aren't touched: atlas-ctl
    refuses such CTs, and never prunes backups.
  - To rule it out for one CT, turn on **Protection** in its options in Proxmox.

  What package updates add:
  - Services in any running CT or VM can restart at a moment of the attacker's
    choosing, and an upgrade can't be undone with Atlas. They can't pick the
    packages or versions.
  - The log of the job has what apt prints, such as the names of packages and package
    sources. Keep passwords for a source in `/etc/apt/auth.conf.d`, not in its URL.
  - This is the only way Atlas runs anything in a VM. To rule it out for one VM, turn off
    **QEMU Guest Agent** in its options in Proxmox. Then Atlas can't show how full
    its disks are either.
- **Backups of whole CTs.** A vzdump restore point has every file of the CT in it.
  Only root can read it on the host, and Atlas never reads it. It stays until
  you keep or roll back.
- **Container**: runs as uid 1000, not root. No `docker.sock` mount. Only
  `/var/lib/atlas` is writable from the CT.
- **Sign-in**: one admin password, stored only as an argon2id hash
  (`Bun.password`) either in SQLite (created in the browser on first visit via
  `POST /api/setup-password`) or in `ATLAS_PASSWORD_HASH` (env var takes
  precedence). `POST /api/setup-password` is refused (409) once a password
  exists. Code: `server/src/auth.ts`.
  - Every `/api/*` path except `health`, `login`, `logout`, `session`,
    `setup-password`, and the token-gated pairing endpoints needs a session
    (401 otherwise).
  - Sessions live in SQLite. The `atlas_session` cookie holds a random 256-bit
    token; the DB stores only its SHA-256, so a copied DB can't be used as a
    cookie. Cookie: `HttpOnly; SameSite=Strict; Path=/`, plus `Secure`
    whenever served over `https://`. Sessions end after 12 h without a request
    (`Max-Age` follows along).
  - Sign-in is limited to 5 attempts per 15 min per client IP (sliding
    window, 429 with `Retry-After`). The attempt is counted before the
    password check, so parallel guesses can't slip past; a correct password
    clears the count. The count is in memory. The IP comes from the socket:
    nothing proxies Atlas, so `X-Forwarded-For` is ignored.
  - **Same-origin check** on every request that isn't GET, HEAD or OPTIONS
    (except `POST /api/pair/complete`, which requires a one-time Bearer token),
    JSON included: `Origin` must equal Atlas's own origin, or, if a browser
    leaves it out, `Sec-Fetch-Site` must be `same-origin`. Anything else is a
    403. (Hono's `csrf` middleware only checks form content types, so it
    isn't used.) A DNS-rebinding page could pass this check, but it carries
    no Atlas cookie, so it can only reach the rate-limited login.
- **HTTP & optional HTTPS**: by default Atlas serves plain HTTP on port 8080
  so a fresh `docker compose up -d` works on a LAN without generating
  certificates. When `/data/tls/cert.pem` and `key.pem` are mounted, Atlas
  serves HTTPS on 8443 (map 443) and port 8080 redirects to `https://` with
  a 308 (still answering `/api/health`).
- **Secrets** (API token secret, optional password hash) live in Compose env
  configuration or SQLite under `/data`, and the SSH key lives in
  `/data/ssh/id_ed25519` (mode 600). Never in the repo, the image or logs.
  If `ATLAS_PASSWORD_HASH` is set in an env file, keep single quotes around it
  so Compose doesn't expand `$`; Atlas refuses to start with a hash that isn't
  argon2id and doesn't echo it.
