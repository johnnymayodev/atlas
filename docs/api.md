# API

Every route here needs a session cookie (401 without one). Every POST also
has to pass the same-origin check (403). See `security.md`. Code:
`server/src/routes.ts` (routes) and `server/src/ops.ts` (what they do). The
answers' types are in `server/src/api-types.ts`, which the web app uses too.

No route runs a command of the caller's choosing. atlas-ctl gets a fixed verb
and a CT ID that matches `^[1-9][0-9]{2,8}$`. Proxmox gets one of four power
actions.

## Routes

| Route | Answer |
|---|---|
| `POST /api/setup-password` | First-run only: creates the admin password (≥12 chars), stores its argon2id hash in SQLite, and signs in. 409 once a password exists |
| `POST /api/pair/start` | Ensures Atlas's SSH keypair exists, creates a 15-min one-time pairing token, and returns `{command, publicKey, expiresAt, paired}` |
| `POST /api/pair/manual` | Saves a manually entered SSH host key fingerprint (`{"hostKey": "SHA256:..."}`) and activates `atlas-ctl` |
| `GET /api/pair/setup.sh?token=…` | Serves the one-time Proxmox host setup script (token-authenticated) |
| `GET /api/pair/atlas-ctl?token=…` | Serves the bundled `host/atlas-ctl` script (token-authenticated) |
| `POST /api/pair/complete` | Bearer-token callback from the host setup script with `{hostKey, selfCt?}`; saves settings, activates `atlas-ctl`, and consumes the token |
| `GET /api/overview` | Atlas's `version`, host, CTs, VMs, [disk warnings](#disk-warnings), `dockerUpdatesEnabled`, last check time, the 20 latest events |
| `POST /api/check` | Check now: `atlas-ctl inventory`, then the registry for every image. For a CT with an open restore point it also reads `atlas-ctl status`, so the UI knows how that job ended. Answers with the new overview |
| `GET /api/events?limit=50&ct=207` | Latest events (1–500). With `ct`, that CT's events plus host-wide ones |
| `GET /api/cts/:id` | One CT, with fresh `atlas-ctl status` if it's managed, and its 50 latest events |
| `GET /api/host/history?range=day` | Past CPU and memory use of the host. See [History](#history) |
| `GET /api/cts/:id/history?range=day` | The same for one CT |
| `GET /api/cts/:id/job` | `atlas-ctl status`: the job and the open restore point |
| `GET /api/cts/:id/log` | The last job's log, as plain text |
| `POST /api/cts/:id/update` | Start an update. 202 with `{ct, job, unit}` |
| `POST /api/cts/:id/rollback` | Start a rollback to the restore point. 202 |
| `POST /api/cts/:id/finalize` | Keep the update and delete the restore point |
| `POST /api/cts/:id/power` | Body `{"action": "start\|shutdown\|stop\|reboot", "confirmOutage": true?}`. 202 with `{upid}` |
| `GET /api/tasks/:upid` | Proxmox task status for that UPID |

`job`, `log`, `update`, `rollback` and `finalize` only work on managed CTs:
CTs in `/etc/atlas/cts.conf` that a Check now has seen. Others get 404.

## Overview

- **Host**: CPU, memory, uptime and PVE version from `/nodes/<node>/status`, plus
  the usage of `ATLAS_PVE_STORAGE`.
- **CTs**: every CT Proxmox lists, plus managed CTs Proxmox didn't return.
  Each has its IP (from `net0` in the CT config, cached 10 min), `self`
  (`ATLAS_SELF_CT`: no shutdown, stop or reboot; updates work if it's managed) and `outageWarning` (set for
  the CTs in `ATLAS_CRITICAL_CTS`).
- **managed**: what atlas-ctl and the registry said at the last check: recipe,
  free disk, restore point, job, and each container's image with its status
  (`up-to-date`, `update`, `pinned`, `unknown`, see `update-check.md`). Also
  what an update would do, for the confirm dialog: `minFreeGib` (free disk it
  needs), `restoreMethod` (`snapshot` or `vzdump`) and `quiesce` (the stack
  stops while the restore point is taken).
- **vms**: every VM but templates, with `maxdisk` (the size of its boot disk),
  `filesystems` and `usage`: `live`, or why there are no filesystems (`stopped`,
  `waiting`, `no-permission`, `no-agent`). Guest agents are asked at most once a
  minute, and the overview waits 1.5 s for them at most. `vmsError` is set when
  only the VMs couldn't be read.
- **proxmoxError**: why host and CT numbers are missing, if they are. Managed
  CTs still show from the stored check.

### Disk warnings

`disk` in the overview. The rules are in `server/src/disk.ts`.

```json
{
  "thresholds": {"warn": 80, "critical": 90},
  "warnings": [
    {"kind": "vm", "id": 303, "name": "nas", "mount": "/srv", "level": "critical",
     "used": 484257562624, "total": 515396075520, "percent": 93}
  ],
  "overcommit": {"allocated": 1069446856704, "total": 876173328384}
}
```

- **warnings**: everything at or above a threshold (`ATLAS_DISK_WARN_PERCENT`,
  `ATLAS_DISK_CRITICAL_PERCENT`), the fullest first. `percent` is rounded down.
  - `ct`: the root disk of a running CT. Proxmox doesn't report other mount points.
  - `vm`: one filesystem of a VM whose `usage` is `live`. Without that only the
    allocated size is known, which says nothing about how full it is.
  - `storage`: `ATLAS_PVE_STORAGE`. `id` is null.
- **overcommit**: set when the disks of all guests, also stopped ones, add up to
  more than the storage holds. It counts the `maxdisk` Proxmox lists: one root or
  boot disk per guest, whichever storage it's on. So it's a hint, not a warning:
  extra disks are missing, and disks on another storage are counted. Plain LVM,
  which can't be overcommitted, never has it.

## History

`{"points": [{"at": 1800000000000, "cpu": 0.12, "mem": 536870912}]}`, oldest
first. `at` is in ms, `cpu` is 0–1 of the cores, `mem` is in bytes. `cpu` and
`mem` are null where Proxmox recorded nothing, e.g. while a CT was off.

| `range` | One point per |
|---|---|
| `hour` | minute |
| `day` (default) | 5 minutes |
| `week` | 30 minutes |

Any other range is a 400. The numbers come from Proxmox's own records on every
request. Atlas stores none, so a container has history from before Atlas was
installed.

## Errors

Errors are JSON `{"error": "…"}`.

| Status | When |
|---|---|
| 400 | Bad CT ID, bad body, bad task ID, or atlas-ctl usage error (`kind: "usage"`) |
| 404 | CT not found, or not managed |
| 409 | atlas-ctl refused (`kind: "refused"`: preflight failed, a job is running, no restore point), or a power guard (`code: "self"` or `"confirm-required"`) |
| 502 | atlas-ctl config error or SSH failure (`kind: "config"` or `"transport"`), or the Proxmox API failed |
| 503 | A service isn't set up: no Proxmox URL, token secret, CA file, SSH key or host key pin. The message names what's missing |
| 500 | Anything else. Details go to the server log, not the response |

## Events

Each action writes an event: `check` (CT 0, the whole host), `update`,
`rollback`, `finalize` and `power`. A job's result (healthy, failed, rolled
back…) is logged the first time Atlas reads the finished job's status, and
only once. After an update or rollback finishes with changes, Atlas re-checks
that CT's images in the background.
