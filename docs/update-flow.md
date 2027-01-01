# Update flow

`atlas-ctl` (source: `host/atlas-ctl`, installed as
`/usr/local/sbin/atlas-ctl` on the Proxmox host) does every change Atlas makes
inside a CT. Atlas reaches it only through the forced-command SSH key (see
`security.md`). The CTs it may touch, and how, are listed in the root-owned
`/etc/atlas/cts.conf` (`host/cts.conf.example` documents every key).

## Verbs

| Verb | What it does | Output |
|---|---|---|
| `inventory` | Reads every allowlisted CT | One JSON line per CT, then one per container in it |
| `update <id>` | Runs preflight, then starts a detached update job | `{"ct":207,"job":"update","unit":"atlas-update-207"}` |
| `status <id>` | Last job and open restore point | `{"ct":207,"job":{…}\|null,"restore":{…}\|null}` |
| `log <id>` | The last job's log, secrets redacted | Plain text |
| `rollback <id>` | Starts a detached job that restores the restore point | `{"ct":207,"job":"rollback","unit":"atlas-rollback-207"}` |
| `finalize <id>` | Keeps the update: deletes the restore point | `{"ct":207,"finalized":true}` |

Inventory lines:

```json
{"type":"ct","ct":207,"recipe":"compose","state":"running","free_bytes":5368709120,"min_free_gib":2,"restore_method":"snapshot","quiesce":false,"restore":null}
{"type":"container","ct":207,"name":"/gitea","image":"gitea/gitea:1","image_id":"sha256:…","state":"running","health":"healthy","compose_project":"root","compose_service":"gitea","repo_digests":["gitea/gitea@sha256:…"]}
```

`min_free_gib`, `restore_method` (`snapshot`, or `vzdump` when the CT has a
bind mount) and `quiesce` say what an update would do. The UI shows them before
the user confirms.

Starting `pct` is the slow part of an inventory, so it runs as few of them as it
can: one `pct list` for every CT's state, then one `pct exec` per running CT
that reads the free space, containers and image digests together. Bind mounts
come from `/etc/pve/lxc/<id>.conf`. Up to 4 CTs are read at the same time. If
one of them can't be read, the whole inventory fails instead of leaving it out,
because Atlas drops CTs that aren't listed.

`status` job object: `kind` (`update` or `rollback`), `status`, `started` and
`finished` (Unix seconds, `finished` is `null` while running), `message`, and
`resolution` (`kept`, `rolled-back` or `null`). The restore object is
`{"kind":"snapshot"|"vzdump","name":…,"created":…}`.

Exit codes: `0` ok, `1` refused (preflight failed, a job is running, no
restore point), `2` bad command or a CT not in `cts.conf`, `3` bad config or
internal error. The reason is on stderr.

## Jobs

`update` and `rollback` return at once. The work runs in a transient systemd
unit (`systemd-run --unit=atlas-<kind>-<id> --collect`), so it survives the
SSH session ending. Atlas polls `status <id>` and reads `log <id>`.

- One job per CT at a time: the job holds `flock` on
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
| `healthy` | Updated and healthy. Waiting for Keep or Roll back | open |
| `up-to-date` | No new image | dropped |
| `error` | Stopped before any container changed (preflight, restore point, pull) | dropped / none |
| `failed` | Recreate, health check or quiesce restart failed | open |
| `rolled-back` | Rollback finished, or an update with `auto_rollback` failed and was undone | dropped |
| `rollback-failed` | Rollback failed | kept |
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
     on, for a rollback.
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
10. **Keep or Roll back** (the user decides in Atlas):
    - `finalize`: deletes the snapshot, or the archive with its `.log` and
      `.notes` files. Resolution becomes `kept`.
    - `rollback`, snapshot: `pct rollback <id> <snap> --start 1`, then delete
      the snapshot.
    - `rollback`, vzdump: `pct stop`, `pct restore <id> <archive> --force 1
      --storage <its root disk's storage>`, `pct start`, then delete the archive. A failed
      restore leaves the CT stopped and the archive in place
      (`rollback-failed`).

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
  run as root (see `security.md`). `host-setup.md` says when to do that by hand.

The setup script writes this section when it makes a new `cts.conf` and Atlas
runs in a CT with Compose and the published image. It never changes an existing
`cts.conf`; it prints the lines to add.

Atlas never edits `.env` or compose files and never runs `docker system
prune`, `volume prune` or `image prune -a`. Major version moves stay manual.
