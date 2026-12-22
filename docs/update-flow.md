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
| `update <id>` | Runs preflight, then starts a detached update job | `{"ct":107,"job":"update","unit":"atlas-update-107"}` |
| `status <id>` | Last job and open restore point | `{"ct":107,"job":{…}\|null,"restore":{…}\|null}` |
| `log <id>` | The last job's log, secrets redacted | Plain text |
| `rollback <id>` | Starts a detached job that restores the restore point | `{"ct":107,"job":"rollback","unit":"atlas-rollback-107"}` |
| `finalize <id>` | Keeps the update: deletes the restore point | `{"ct":107,"finalized":true}` |

Inventory lines:

```json
{"type":"ct","ct":107,"recipe":"compose","state":"running","free_bytes":5368709120,"min_free_gib":2,"restore_method":"snapshot","quiesce":false,"restore":null}
{"type":"container","ct":107,"name":"/ntfy","image":"binwiederhier/ntfy:v2","image_id":"sha256:…","state":"running","health":"healthy","compose_project":"root","compose_service":"ntfy","repo_digests":["binwiederhier/ntfy@sha256:…"]}
```

`min_free_gib`, `restore_method` (`snapshot`, or `vzdump` when the CT has a
bind mount) and `quiesce` say what an update would do. The UI shows them before
the user confirms.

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
| `rolled-back` | Rollback finished | dropped |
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
   - A bind mount in `pct config` (`mpN: /host/path`, e.g. 102 and 110):
     `vzdump --mode snapshot --storage local --compress zstd`, because
     `pct snapshot` refuses bind mounts.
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
   - `kuma`: `docker stop` and `rm uptime-kuma`, then
     `docker run -d --restart=unless-stopped -p 80:3001 -v uptime-kuma:/app/data --name uptime-kuma <image>`
     (what `/root/kuma.sh` does, minus its data copy: the restore point
     covers that).
   - `cloudflared`: `docker rm -f` the containers that ran the image before
     the pull (looked up with `ancestor=<image>` before pulling, since the tag
     moves), then `bash <dir>/cloudflared.sh`.
8. **Health**: every 5 s until `health_timeout` (default 180 s), every
   container in scope must be `running` and either have no healthcheck or be
   `healthy`, and the optional `probe` URL must answer 2xx/3xx. Failure ends
   `failed`; the restore point is kept and the prune skipped.
9. **Prune**: `docker image prune -f` (dangling images only), only after a
   healthy result. The job ends `healthy`.
10. **Keep or Roll back** (the user decides in Atlas):
    - `finalize`: deletes the snapshot, or the archive with its `.log` and
      `.notes` files. Resolution becomes `kept`.
    - `rollback`, snapshot: `pct rollback <id> <snap> --start 1`, then delete
      the snapshot.
    - `rollback`, vzdump: `pct stop`, `pct restore <id> <archive> --force 1
      --storage local-lvm`, `pct start`, then delete the archive. A failed
      restore leaves the CT stopped and the archive in place
      (`rollback-failed`).

Atlas never edits `.env` or compose files and never runs `docker system
prune`, `volume prune` or `image prune -a`. Major version moves stay manual.
