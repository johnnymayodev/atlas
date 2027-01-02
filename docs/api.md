# API

Every route here needs a session cookie (401 without one). Every POST also
has to pass the same-origin check (403). See `security.md`. Code:
`server/src/routes.ts` (routes) and `server/src/ops.ts` (what they do). The
answers' types are in `server/src/api-types.ts`, which the web app uses too.

No route runs a command of the caller's choosing. atlas-ctl gets a fixed verb,
a CT or VM ID that matches `^[1-9][0-9]{2,8}$` and, for a shrink, a whole number of GiB
from 1 to 9999, or for apt one of three modes and whether to use sudo. Proxmox gets one of four power actions.

## Routes

| Route | Answer |
|---|---|
| `POST /api/setup-password` | First-run only: creates the admin password (≥12 chars), stores its argon2id hash in SQLite, and signs in. 409 once a password exists |
| `POST /api/pair/start` | Ensures Atlas's SSH keypair exists, creates a 15-min one-time pairing token, and returns `{command, publicKey, expiresAt, expiresIn, paired}` |
| `POST /api/pair/manual` | Saves a manually entered SSH host key fingerprint (`{"hostKey": "SHA256:..."}`) and activates `atlas-ctl` |
| `GET /api/pair/setup.sh?token=…` | Serves the one-time Proxmox host setup script (token-authenticated) |
| `GET /api/pair/atlas-ctl?token=…` | Serves the bundled `host/atlas-ctl` script (token-authenticated) |
| `POST /api/pair/complete` | Bearer-token callback from the host setup script with `{hostKey, selfCt?}`; saves settings, activates `atlas-ctl`, and consumes the token |
| `GET /api/overview` | Atlas's `version`, host, CTs, VMs, [disk warnings](#disk-warnings), [setup checks](#setup-checks), `dockerUpdatesEnabled`, last check time, `checking` (a check runs right now, whoever started it), the 20 latest events |
| `POST /api/check` | Check now: `atlas-ctl inventory`, then the registry for every image. For a CT with an open restore point it also reads `atlas-ctl status`, so the UI knows how that job ended. Answers with the new overview |
| `POST /api/atlas-ctl/check` | Ask the host which `atlas-ctl` it has. Answers with `atlasCtl` as in the [overview](#overview), also when the host can't be reached |
| `POST /api/setup/check` | Look at everything outside Atlas again, for Check again in Settings. Reads the token's permissions and asks the host for its `atlas-ctl`. Does a whole check when one of the [setup checks](#setup-checks) that come from it isn't `ok`. Answers with the new overview |
| `GET /api/events?limit=50&ct=207` | Latest events (1–500). With `ct`, only the events of that CT or VM, without the host-wide checks |
| `GET /api/cts/:id` | One CT, with fresh `atlas-ctl status` if it's managed or has a job or restore point, and its 50 latest events |
| `GET /api/host/history?range=day` | Past CPU and memory use of the host. See [History](#history) |
| `GET /api/cts/:id/history?range=day` | The same for one CT |
| `GET /api/vms/:id/history?range=day` | The same for one VM |
| `GET /api/cts/:id/job` | `atlas-ctl status`: the job and the open restore point. Also for a VM's ID, after apt ran in it |
| `GET /api/cts/:id/log` | The last job's log, as plain text. Also for a VM's ID |
| `POST /api/cts/:id/update` | Start an update. 202 with `{ct, job, unit}` |
| `POST /api/cts/:id/rollback` | Start a rollback to the restore point. 202 |
| `POST /api/cts/:id/finalize` | Keep the update or the smaller disk, and delete the restore point |
| `GET /api/cts/:id/shrink` | What a shrink could do. See [Shrink](#shrink). Takes a few seconds |
| `POST /api/cts/:id/shrink` | Body `{"gib": 16, "confirmOutage": true?}`. Start moving the CT onto a root disk of that size. 202 with `{ct, job, unit}` |
| `GET /api/guests/:id/apt` | Asks `atlas-ctl apt-plan` whether apt in that CT or VM can go through sudo, and changes nothing: `{"sudo": false}`. 409 with the reason when apt can't run there. Takes a few seconds |
| `POST /api/guests/:id/apt` | Body `{"mode": "update\|upgrade\|full", "sudo": true?}`. Start apt in a CT or a VM: get the package lists, upgrade the packages, or both. 202 with `{ct, job, unit}` |
| `POST /api/guests/apt` | The same in several at once, each with its own mode and sudo. Body `{"guests": [{"id": 201, "mode": "update\|upgrade\|full", "sudo": true?}]}`. See [Apt in several at once](#apt-in-several-at-once) |
| `POST /api/cts/:id/power` | Body `{"action": "start\|shutdown\|stop\|reboot", "confirmOutage": true?}`. 202 with `{upid}` |
| `GET /api/tasks/:upid` | Proxmox task status for that UPID |

`update` only works on managed CTs: CTs in `/etc/atlas/cts.conf` that a Check now
has seen. `job`, `log`, `rollback` and `finalize` also work on other CTs that
Atlas knows a job or a restore point of, from a shrink or from apt. Others get 404. The
shrink routes work on every CT but Atlas's own. The apt routes work on every CT and
VM that runs; what else it needs is in `update-flow.md`. Follow it with `job` and
`log`. There's nothing to keep or roll back after it.

### Apt in several at once

`POST /api/guests/apt` starts one apt job per entry and answers 202 once each has
started or been refused:

```json
{"results": [{"id": 201, "error": null}, {"id": 202, "error": "a job is already running for 202", "kind": "refused"}]}
```

- One that can't start doesn't stop the others. `error` says why, and `kind` is as
  in [Errors](#errors).
- The list needs 1 entry or more. When one entry is bad, or an ID is in it
  twice, the answer is 400 and nothing starts.
- The jobs run at the same time. Atlas's own CT is started last, because an
  upgrade in it can restart Atlas.
- The server starts all of them, also when the browser leaves before the answer.

## Overview

- **Host**: CPU, memory, uptime and PVE version from `/nodes/<node>/status`, plus
  the usage of `ATLAS_PVE_STORAGE`.
- **CTs**: every CT Proxmox lists, plus managed CTs Proxmox didn't return.
  Each has its IP (from `net0` in the CT config, cached 10 min), `self`
  (`ATLAS_SELF_CT`: no shutdown, stop, reboot or shrink; updates work if it's managed) and `outageWarning` (set for
  the CTs in `ATLAS_CRITICAL_CTS`).
- **job** and **restore** of a CT: its running or last job and its open restore
  point, or null. Not part of `managed`, because a CT that isn't managed has them
  after a shrink or a package update. After an apt job, `message` no longer says that
  the guest needs a reboot once it was rebooted, also for VMs (see `update-flow.md`).
  `GET /api/cts/:id/job` has the message as atlas-ctl wrote it, and so does the activity.
- **managed**: what atlas-ctl and the registry said at the last check: recipe,
  free disk, and each container's image with its status
  (`up-to-date`, `update`, `pinned`, `unknown`, see `update-check.md`). Also
  what an update would do, for the confirm dialog: `minFreeGib` (free disk it
  needs), `restoreMethod` (`snapshot` or `vzdump`) and `quiesce` (the stack
  stops while the restore point is taken). `checkedAt` is when Atlas last
  looked at its Docker containers, in ms, or null before the first check. `checkedSinceBoot` is false
  when the CT booted after that.
- **vms**: every VM but templates, with its status, CPU, memory and uptime. `mem` is
  what the VM took from the host, so it can include the guest's own file cache. It's
  at most `maxmem`. Also `maxdisk` (the size of its boot disk),
  `filesystems` and `usage`: `live`, or why there are no filesystems (`stopped`,
  `waiting`, `no-permission`, `no-agent`), and `job`: the running or last apt job in it, or null. Guest agents are asked at most once a
  minute, and the overview waits 1.5 s for them at most. `vmsError` is set when
  only the VMs couldn't be read.
- **atlasCtl**: whether the host's `atlas-ctl` is the one that belongs to this
  Atlas: `state`, `reason`, `checkedAt` and `pairedAt` (when the setup command last ran
  since Atlas started, in ms, or null). `current` and `outdated` come from
  comparing checksums, so `outdated` also means a changed or newer script. One that
  doesn't know the `version` verb is `outdated` too. `unreachable` and `not-set-up` have a `reason`.
  The host is asked when Atlas starts, at every Check now, and after pairing. While
  it's `outdated` or `unreachable`, reading the overview asks again after 2 minutes. It's
  `checking` until the first answer.
- **proxmoxError**: why host and CT numbers are missing, if they are. Managed
  CTs still show from the stored check.
- **proxmoxSetUp**: false when a Proxmox setting is missing. The UI then says how
  to set it, and doesn't offer host pairing yet.

### Setup checks

`setup` in the overview: everything outside Atlas that it depends on, whether that
works, and how to fix it. The rules are in `server/src/setup.ts`. Whatever a new
version needs people to do outside Atlas gets a check there.

```json
{
  "id": "storage", "title": "Storage usage", "state": "attention",
  "detail": "Your Proxmox host has no storage called local-lvm, so …",
  "steps": [
    {"text": "Set the storage your containers are on, under `environment` in …",
     "code": "ATLAS_PVE_STORAGE: local-zfs"}
  ],
  "action": null
}
```

- **state**: `ok`, `attention` (broken, or has to be done), `optional` (Atlas works
  without it) or `unknown` (can't tell yet, mostly because another check has to pass
  first).
- **steps**: how to fix it, in order. `text` can have `` `code` `` and `**bold**` in
  it, and `code` is a block to copy. Never holds secrets.
- **action**: a button that opens the dialog with the setup command. One step names
  it in bold.
- **id** stays the same between versions, because browsers remember which optional
  ones were seen.

| ID | What it looks at |
|---|---|
| `proxmox` | The connection to Proxmox: settings, token, certificate, node |
| `permissions` | The privileges the token needs |
| `storage` | `ATLAS_PVE_STORAGE` exists and is available |
| `atlas-ctl` | The helper is installed, reachable and belongs to this version |
| `containers` | `cts.conf` can be read and has containers in it |
| `registries` | Whether any registry answered at the last check |
| `own-container` | Atlas knows which CT it runs in, and can update itself |
| `vm-disks` | Guest agents answer, and the token may ask them |
| `https` | Both files are there when a certificate was configured |

One that doesn't apply is left out.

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

## Shrink

`GET /api/cts/:id/shrink` asks `atlas-ctl shrink-plan` and changes nothing:

```json
{
  "size": 34359738368, "used": 11811160064,
  "minGib": 15, "maxGib": 31,
  "storage": "local-lvm",
  "archive": {"storage": "local", "free": 65498251264, "need": 14173392076},
  "bindMounts": ["/mnt/files"],
  "blocked": null
}
```

- **minGib** and **maxGib**: the sizes atlas-ctl accepts. `update-flow.md` says how
  they come about.
- **archive**: where the backup goes, and how much space it can need. It's a
  little more than what the CT uses, and usually less, because it's compressed.
- **bindMounts**: the CT's mount points of host folders. They stay as they are
  and aren't in the backup.
- **blocked**: why the CT can't be shrunk now, or null. Any other value the host
  couldn't read is null too.

`POST` runs the same checks again on the host, so an old plan can't do harm.
Follow the job with `GET /api/cts/:id/job`, and end it with `finalize` or
`rollback`.

## History

`{"points": [{"at": 1800000000000, "cpu": 0.12, "mem": 536870912}]}`, oldest
first. `at` is in ms, `cpu` is 0–1 of the cores, `mem` is in bytes. `cpu` and
`mem` are null where Proxmox recorded nothing, e.g. while a CT or VM was off. A VM's `mem` can
include its own file cache, and is never more than the memory it has.

| `range` | One point per |
|---|---|
| `hour` | minute |
| `day` (default) | 5 minutes |
| `week` | 30 minutes |

Any other range is a 400. The numbers come from Proxmox's own records on every
request. Atlas stores none, so a container or VM has history from before Atlas was
installed.

## Errors

Errors are JSON `{"error": "…"}`.

| Status | When |
|---|---|
| 400 | Bad CT ID, bad body, bad task ID, or atlas-ctl usage error (`kind: "usage"`) |
| 404 | CT not found, not managed, or without a job or restore point |
| 409 | atlas-ctl refused (`kind: "refused"`: preflight failed, a job is running, no restore point), it's too old to shrink disks or to run apt (`kind: "outdated"`), or a guard on Atlas's own and critical CTs (`code: "self"` or `"confirm-required"`) |
| 502 | atlas-ctl config error or SSH failure (`kind: "config"` or `"transport"`), or the Proxmox API failed |
| 503 | A service isn't set up: no Proxmox URL, token secret, CA file, SSH key or host key pin. The message names what's missing |
| 500 | Anything else. Details go to the server log, not the response |

## Events

Each action writes an event: `check` (CT 0, the whole host), `update`, `shrink`,
`rollback`, `finalize`, `apt` and `power`. For a VM, `ct` is the VM's ID. A job's result (healthy, failed, rolled
back…) is logged the first time Atlas reads the finished job's status, and
only once. After an update, a rollback or a package upgrade finishes with changes, Atlas re-checks
that CT's images in the background. A power action writes "… requested." when
Proxmox takes it. Atlas then asks Proxmox about the task every 2 seconds, for up
to 10 minutes. When it ends, a failed one writes "… failed: <reason>.", and a
start or reboot of a managed CT that went through makes Atlas re-check that CT
about 30 seconds later, once its apps had time to come up. While a Docker
container is still starting or not running, it looks again 60 and then 90
seconds after that, and then three more times over about 25 minutes. The same happens after a rollback, and when the overview
sees a managed CT that booted after its last check (at most once in 5 minutes
per CT).
