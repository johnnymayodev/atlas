# Update, shrink and package update flow

`atlas-ctl` (source: `host/atlas-ctl`, installed as
`/usr/local/sbin/atlas-ctl` on the Proxmox host) does every change Atlas makes
to a CT or a VM, apart from power actions. Atlas reaches it only through the
forced-command SSH key (see `security.md`).

The CTs it may update, and how, are listed in the root-owned
`/etc/atlas/cts.conf` (`host/cts.conf.example` documents every key). Shrinking a
root disk needs no entry there: it works for every CT except Atlas's own. Updating
system packages with apt needs none either, and works for VMs too.

## Verbs

| Verb | What it does | Output |
|---|---|---|
| `inventory` | Reads every CT in `cts.conf` | One JSON line per CT, then one per container in it |
| `version` | The script's own SHA-256, also when `cts.conf` has a mistake. Atlas compares it with the `atlas-ctl` it comes with | `{"sha256":"…"}` |
| `update <id>` | Runs preflight, then starts a detached update job | `{"ct":207,"job":"update","unit":"atlas-update-207"}` |
| `shrink-plan <id>` | How small the root disk can get, or why it can't. Changes nothing | See below |
| `shrink <id> <gib>` | Runs the same checks, then starts a detached job that moves the CT onto a root disk of `<gib>` GiB | `{"ct":207,"job":"shrink","unit":"atlas-shrink-207"}` |
| `apt-plan <id>` | Runs the checks of `apt`, and says whether sudo is installed in the CT or VM and works without a password. Changes nothing | `{"ct":207,"sudo":false}` |
| `apt <id> <update\|upgrade\|full> [sudo]` | Checks that apt can run there, then starts a detached job that runs it in the CT or VM | `{"ct":207,"job":"apt","unit":"atlas-apt-207"}` |
| `status <id>` | Last job and open restore point | `{"ct":207,"job":{…}\|null,"restore":{…}\|null}` |
| `log <id>` | The last job's log, secrets redacted | Plain text |
| `rollback <id>` | Starts a detached job that restores the restore point | `{"ct":207,"job":"rollback","unit":"atlas-rollback-207"}` |
| `finalize <id>` | Keeps the update or the smaller disk: deletes the restore point | `{"ct":207,"finalized":true}` |

Only `update` needs the CT in `cts.conf`. `status`, `log`, `rollback` and
`finalize` take any CT ID, but only touch what atlas-ctl has its own record of.
After `apt` in a VM, `status` and `log` take the VM's ID. Proxmox gives a CT and a
VM never the same ID. The JSON calls it `ct` for a VM too.

Inventory lines:

```json
{"type":"ct","ct":207,"recipe":"compose","state":"running","free_bytes":5368709120,"min_free_gib":2,"restore_method":"snapshot","quiesce":false,"restore":null}
{"type":"container","ct":207,"name":"/gitea","image":"gitea/gitea:1","image_id":"sha256:…","state":"running","health":"healthy","compose_project":"root","compose_service":"gitea","repo_digests":["gitea/gitea@sha256:…"]}
{"type":"other","ct":204,"state":"running","restore":{"kind":"vzdump","name":"…","created":1800000000}}
```

An `other` line is a CT that isn't in `cts.conf` and has an open restore point,
from a shrink.

`min_free_gib`, `restore_method` (`snapshot`, or `vzdump` when the CT has a
bind mount) and `quiesce` say what an update would do. The UI shows them before
the user confirms.

Starting `pct` is the slow part of an inventory, so it runs as few of them as it
can: one `pct list` for every CT's state, then one `pct exec` per running CT
that reads the free space, containers and image digests together. Bind mounts
come from `/etc/pve/lxc/<id>.conf`. Up to 4 CTs are read at the same time. If
one of them can't be read, the whole inventory fails instead of leaving it out,
because Atlas drops CTs that aren't listed.

`shrink-plan` answers with:

```json
{"ct":207,"state":"running","size_bytes":34359738368,"used_bytes":11811160064,"min_gib":15,"max_gib":31,"storage":"local-lvm","archive_storage":"local","archive_free_bytes":65498251264,"archive_need_bytes":14173392076,"bind_mounts":["/mnt/files"],"blocked":null}
```

`blocked` is the first reason the CT can't be shrunk now. The numbers are still
there when it could read them, and `null` when it couldn't.

`status` job object: `kind` (`update`, `shrink`, `rollback` or `apt`), `status`, `started` and
`finished` (Unix seconds, `finished` is `null` while running), `message`, and
`resolution` (`kept`, `rolled-back` or `null`). The restore object is
`{"kind":"snapshot"|"vzdump","name":…,"created":…}`.

Exit codes: `0` ok, `1` refused (preflight failed, a job is running, no
restore point, apt can't run there), `2` bad command or an update of a CT that isn't in `cts.conf`,
`3` bad config or internal error. The reason is on stderr.

## Jobs

`update`, `shrink`, `rollback` and `apt` return at once. The work runs in a transient systemd
unit (`systemd-run --unit=atlas-<kind>-<id> --collect`), so it survives the
SSH session ending. Atlas polls `status <id>` and reads `log <id>`.

- One job per CT or VM at a time: the job holds `flock` on
  `/run/lock/atlas-<id>.lock`, and systemd refuses a second unit with the same
  name. `finalize` takes the same lock.
- State lives in `/var/lib/atlas-ctl/<id>.job` and `<id>.restore` (key=value
  files, written only by atlas-ctl, never sourced).
- Logs go to `/var/log/atlas/<id>-<YYYYmmdd-HHMMSS>-<kind>.log`. Logs older
  than 30 days are deleted on every run.

Job statuses:

| Status | Meaning | Restore point |
|---|---|---|
| `queued` | Unit started, job not yet running | – |
| `running` | Job in progress | – |
| `healthy` | Updated and healthy, or on the smaller disk. Waiting for Keep or Roll back | open |
| `up-to-date` | No new image | dropped |
| `error` | Stopped before any container changed (preflight, restore point, pull), or before a shrink deleted the old disk | dropped / none |
| `failed` | Recreate, health check or quiesce restart failed, or the CT didn't start on its smaller disk | open |
| `rolled-back` | Rollback finished, or an update with `auto_rollback` or a shrink failed and was undone | dropped |
| `rollback-failed` | Rollback failed | kept |
| `listed` | `apt … update` finished: the package lists are new, and nothing was installed | none |
| `upgraded` | `apt … upgrade` or `full` finished and packages were upgraded | none |
| `interrupted` | Derived by `status`: the record says running (or queued for over 60 s) but no process holds the lock, e.g. after a host reboot | as left |

## Update steps

1. **Preflight**, run by `update` before the job starts and again inside it:
   no open restore point, CT running, at least `min_free_gib` (default 2) GiB
   free on the CT's `/`, and at least one container in the recipe's scope.
   Any failure stops before anything changes.
2. **Quiesce** (`quiesce = yes`, compose only): `docker compose stop`.
3. **Restore point**:
   - No bind mount: `pct snapshot <id> atlas_<YYYYmmddHHMMSS>`.
   - A bind mount in `pct config` (`mpN: /host/path`):
     `vzdump --mode snapshot --storage <dump_storage> --compress zstd`, because
     `pct snapshot` refuses bind mounts. `dump_storage` (default `local`) and
     its folder `dump_dir` (default `/var/lib/vz/dump`) are set together at the
     top of `cts.conf`. atlas-ctl records which storage the CT's root disk is
     on and whether the CT is unprivileged, for a rollback.
   - A vzdump leaves out extra disks without `backup=1`. Then the log warns that
     this update can't be rolled back with Atlas.
   - If this fails, a quiesced stack is started again and the job ends `error`.
4. **Quiesce end**: `docker compose start`. If the stack doesn't start, the
   job ends `failed` with the restore point kept.
5. **Pull** the tags already in use. If the pull fails, the restore point is
   dropped and the job ends `error` ("no container changed").
6. **Compare**: for each container in scope, its image ID against the ID its
   tag now points at. Digest-pinned refs (`@sha256:`) never count as new.
   Nothing new → drop the restore point, `up-to-date`.
7. **Recreate** by recipe:
   - `compose`: `docker compose up -d --remove-orphans` in `dir`.
   - `script`, for a container started with `docker run`: `docker stop` and
     `docker rm -f` the old container, then `bash <script>` in the CT. The old
     container is looked up before the pull, since the tag moves: by name if
     `container` is set, otherwise every container that runs `image`. Preflight
     checks that the script exists. The script should only start the container
     (`docker run -d …`); the pull, the restore point and the prune are
     atlas-ctl's job.
8. **Health**: every 5 s until `health_timeout` (default 180 s), every
   container in scope must be `running` and either have no healthcheck or be
   `healthy`, and the optional `probe` URL must answer 2xx/3xx. Failure ends
   `failed`; the restore point is kept and the prune skipped. With
   `auto_rollback = yes`, a failed recreate or health check rolls back right
   away instead, in the same job. It ends `rolled-back` (or `rollback-failed`),
   with what went wrong as its message.
9. **Prune**: `docker image prune -f` (dangling images only), only after a
   healthy result. The job ends `healthy`.
10. **Keep or Roll back** (the user decides in Atlas), see below.

## Keep or Roll back

The same after an update and a shrink.

- **`finalize`** deletes the snapshot, or the archive with its `.log` and
  `.notes` files. Resolution becomes `kept`. It refuses when the CT has no root
  disk, because then the archive is the only copy of it.
- **`rollback`, snapshot**: `pct rollback <id> <snap> --start 1`, then delete the
  snapshot.
- **`rollback`, vzdump**: `pct stop`, then `pct restore <id> <archive> --force 1
  --storage <its root disk's storage> --unprivileged <as it was>`, then `pct
  start`, then delete the archive. Proxmox takes the disk size, bind mounts and
  `devN` entries from the archive. A CT that was off before a shrink stays off.
  - It refuses when the CT has disks that aren't in the archive, because the
    restore would delete them.
  - A failed restore leaves the CT stopped and the archive in place
    (`rollback-failed`). Roll back can be tried again, also when the failed one
    left a locked CT without a disk, or no CT at all.

`--unprivileged` comes from the record, so the result doesn't depend on Proxmox's
default. Records of an older atlas-ctl don't have it, and then it's left out.

## Shrink steps

Proxmox can't make a CT's root disk smaller. So atlas-ctl backs the CT up and
restores it onto a new, smaller disk.

1. **Checks**, run by `shrink-plan`, by `shrink` before the job starts, and again
   inside the job. Any of these stops it:
   - The CT has an open restore point, or a job runs for it.
   - It has `auto_rollback = yes`, which marks Atlas's own CT. Atlas checks its
     own CT as well (see `security.md`).
   - It's not running or stopped, or it's locked, protected or a template.
   - It has a second disk, an unused disk or snapshots. The restore would delete
     those, and they aren't in the backup.
   - It has config changes that wait for a restart.
   - `/etc/vzdump.conf` has `exclude-path`, so the backup would miss files.
   - Another backup runs on the host.
   - There's too little space for the backup (1.2 × what's in use) in `dump_dir`,
     or on the root disk's storage. Proxmox makes the new disk before it deletes
     the old one. On plain `lvm` storage that takes the whole new size. Other
     types need 1 GiB free.
   - The size is out of range. The smallest is 1.25 × what's in use plus 1 GiB,
     at least 4 GiB, and more for a CT with very many small files. The largest
     is the next whole GiB below the current size.
2. **Shut down** with `pct shutdown`, up to 180 s. A CT that was off skips this.
   It's done before the backup, because `vzdump --mode stop` would start the CT
   again after it.
3. **Back up**: `vzdump <id> --mode stop --compress zstd --stdexcludes 0
   --remove 0 --lockwait 1 --tmpdir /var/tmp --dumpdir <dump_dir>`.
   `--stdexcludes 0` keeps files in `/tmp` and the like, and `--remove 0` keeps
   the host's own retention away from other backups of the CT.
4. **Check the backup** with `zstd -t`. Also that the CT's config didn't change
   meanwhile, that there's still space, and for a CT that was off, that its files
   fit. Up to here nothing was deleted: if something fails, the CT starts again
   if it was on, the archive is deleted, and the job ends `error`.
5. **Record the restore point**, so from here on a rollback is possible.
6. **Restore** with `pct restore <id> <archive> --rootfs <storage>:<gib>[,options]
   --unprivileged <0|1> --devN … --force 1`. This deletes the old disk.
7. **Add the bind mounts again** with `pct set <id> --mpN …`. They aren't part of
   the restore: Proxmox would mount the host's folders first and unpack into them
   what the CT has below the mount point.
8. **Compare the config** with the one from before. `unprivileged`, the disk size
   and every `mpN`, `devN`, `features` and `lxc.*` line have to match. Any other
   difference is only logged.
9. If 6, 7 or 8 fails, atlas-ctl **puts the original back** from the archive, with
   the old size. The job ends `rolled-back`, or `rollback-failed` with the
   archive kept. If Proxmox hadn't deleted the old disk yet, it ends `error`.
10. **Start** the CT if it was on, and wait until it runs. A CT in `cts.conf` also
    gets the health check of an update. If this fails, the job ends `failed` and
    the user decides. Otherwise it ends `healthy`.

`vzdump`, `pct restore`, `pct set` and `pct start` run with umask 022. With
atlas-ctl's own 077, root in an unprivileged CT couldn't enter the folders they
make.

If the host goes down in the middle, the job shows as `interrupted`. From step 5
on there's a restore point, so Roll back works. Before it, the CT is unchanged
but may be off, and a backup may be left in `dump_dir`. After a crash during a
restore, `pct rescan --vmid <id>` lists a disk that's left over as unused.

If you deleted a CT on purpose, its restore point can't be kept, and rolling back
brings the CT back. To clear it, delete the archive in `dump_dir` and
`/var/lib/atlas-ctl/<id>.restore` on the host.

`apt` uses some of the others too: `up-to-date` when there was nothing to upgrade,
`error` when it stopped before any package was upgraded, and `failed` when the
upgrade itself failed.

## Package update steps

`apt <id> <mode> [sudo]` does what these commands do in the CT or VM:

| Mode | Same as |
|---|---|
| `full` | `apt update && apt upgrade -y` |
| `update` | `apt update` |
| `upgrade` | `apt upgrade -y`, with the package lists that are there |

With `sudo`, every command in the CT or VM runs through `sudo -n`. atlas-ctl is
root there anyway, so it's only needed where a sudo rule or log matters. Atlas asks
`apt-plan` first, and only offers sudo where it works.

**There's no restore point.** An upgrade can't be rolled back with Atlas. Take a
snapshot in Proxmox first if you want one.

1. **Checks**, run by `apt-plan`, by `apt` before the job starts, and again inside it. Any of these stops it:
   - There's no such CT or VM on this host, or it isn't running.
   - It has an open restore point. A rollback would undo the upgrade as well.
   - It has no `apt-get`.
   - `sudo` was asked for, and isn't installed there or wants a password.
   - For a VM: its guest agent doesn't answer, it has no systemd, or apt still runs
     in it from an earlier job.
2. **Update the package lists** (`update` and `full`): `apt-get update`. When it
   fails, the job ends `error`. apt only warns when it can't reach one of its
   servers, and uses the old list. Then `update` ends `error`, and `full` goes on
   and says so at the end.
3. **Count** what can be upgraded, with a simulated upgrade. `update` ends here,
   `listed`. With nothing to upgrade, the others end `up-to-date`.
4. **Upgrade** (`upgrade` and `full`): `apt-get -y --with-new-pkgs upgrade`, which is
   what `apt upgrade -y` does. It never removes a package. apt asks nothing
   (`DEBIAN_FRONTEND=noninteractive`), and a configuration file someone changed
   stays as it is (`--force-confdef --force-confold`). When another apt runs, it
   waits up to 5 minutes for it. A failure ends the job `failed`.
5. The job ends `upgraded`. The message has the number of packages, and says when
   `/var/run/reboot-required` is there. Atlas never reboots anything by itself.

atlas-ctl looks for that file only once, when the job ends, and `status` keeps saying
what it found. Atlas takes "needs a reboot" out of the message once the uptime
Proxmox reports says the guest booted after the job ended, or while it's off. The rest of the
message stays. Proxmox counts a VM's uptime from when its QEMU process started, so a
`reboot` inside a VM doesn't show there. Reboot the VM from Proxmox (Reboot, or shut it down
and start it), or run "Update packages" again, which replaces the message.

A CT is reached with `pct exec`. A VM is reached with `qm guest exec`, through the
QEMU guest agent. In a VM apt runs in its own systemd unit
(`atlas-apt-update` or `atlas-apt-upgrade`), because an upgrade of the guest agent would otherwise
take apt down with it. atlas-ctl reads its output from `/run/atlas-apt` in the VM
every few seconds. When the VM doesn't answer for 5 minutes, the job ends `error`
or `failed`, and its log says that apt may still be running.

## Atlas updates itself

Atlas's own CT can be in `cts.conf` like any other, and is updated by the same
job. That works because the job runs on the Proxmox host, so it goes on while
Atlas's container is replaced.

What's different:

- **`auto_rollback = yes`**, so a version that doesn't start is undone without
  the Roll back button, which would be gone with it. It can't be combined with
  `quiesce = yes`: the restore point would hold a stopped stack, which Docker
  doesn't start again after a rollback.
- **A rollback takes Atlas's database back too.** When Atlas starts, it reads
  `status` for every managed CT, so it knows about jobs that ran since.
- **atlas-ctl isn't updated with it.** Atlas can't replace what it's allowed to
  run as root (see `security.md`). Atlas
  says when it doesn't match, and `host-setup.md` has how to do that by hand.

The setup script writes this section when it makes a new `cts.conf` and Atlas
runs in a CT with Compose and the published image. It never changes an existing
`cts.conf`; it prints the lines to add.

Atlas never edits `.env` or compose files and never runs `docker system
prune`, `volume prune` or `image prune -a`. Major version moves stay manual.
