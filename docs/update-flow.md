# Update flow (planned)

Not built yet. This is the design `atlas-ctl` (on the Proxmox host) will
follow for `update <id>`.

1. **Preflight**: CT running, recipe known, at least 2 GiB free in the CT, no
   unfinished restore point. Any failure stops before anything changes.
2. **Restore point**, taken before the pull:
   - CT without bind mounts: `pct snapshot <id> atlas_<ts>`.
   - CT with bind mounts (102, 110): `vzdump --mode snapshot --storage local`,
     because `pct snapshot` refuses bind mounts.
   - CTs marked `quiesce=yes` (102, 106) get `docker compose stop` first.
3. **Pull** images for the tags already in use. Nothing new → drop the restore
   point and stop.
4. **Recreate**: `docker compose up -d --remove-orphans` (or the CT's recipe).
5. **Health**: every container running, healthchecks healthy, optional probe
   URL answers 2xx/3xx, within `health_timeout` (default 180 s).
6. **Prune**: `docker image prune -f` only, and only after a healthy result.
7. **Keep or Roll back**: Keep deletes the restore point. Roll back restores
   it, then deletes it. Either way, nothing is left behind.

Atlas never edits `.env` or compose files. Digest-pinned images are reported
as "pinned" and never updated. Major version moves stay manual.
