# Proxmox API client

`server/src/proxmox.ts` reads CT status and runs power actions through the
Proxmox VE API on the host (`ATLAS_PVE_URL`). Changes inside a CT
or a VM go through `atlas-ctl` instead (see `update-flow.md`).

## Access

- Token `atlas@pve!app` (`ATLAS_PVE_TOKEN_ID`), privilege-separated, role
  `AtlasOps` (`VM.Audit, VM.PowerMgmt, Sys.Audit, Datastore.Audit`). Header:
  `Authorization: PVEAPIToken=atlas@pve!app=<secret>`.
- **TLS**: by default on LAN, Atlas accepts Proxmox's self-signed certificate
  so setup doesn't require copying files off the host. If `/data/pve-root-ca.pem`
  (or `ATLAS_PVE_CA`) is present, Atlas verifies the full certificate chain and
  hostname against that cluster CA.
- **Node auto-detection**: if `ATLAS_PVE_NODE` is unset, Atlas calls
  `GET /nodes` once and uses the sole node automatically (failing clearly if
  there are multiple nodes so you can set `ATLAS_PVE_NODE`).
- Redirects are refused. Requests time out after 15 s.

## Calls

| Method | Path | Use |
|---|---|---|
| `listCts()` | `GET /nodes/<node>/lxc` | Every CT, sorted by ID: name, status, CPU, memory, swap, disk, uptime |
| `listVms()` | `GET /nodes/<node>/qemu` | Every VM but templates, sorted by ID: name, status, CPU, memory, uptime and the size of its boot disk |
| `vmFilesystems(id)` | `GET /nodes/<node>/qemu/<id>/agent/get-fsinfo` | How full a running VM's filesystems are, from its guest agent. Needs `VM.GuestAgent.Audit` |
| `storageStatus(name)` | `GET /nodes/<node>/storage/<name>/status` | Used and total bytes, and the type |
| `storages()` | `GET /nodes/<node>/storage` | The names of all storages, and which can hold containers. Only asked when `ATLAS_PVE_STORAGE` can't be read, to name the right one |
| `privileges()` | `GET /access/permissions` | What Atlas's own token may do, to say which permission is missing. Any token may ask that about itself. At most once a minute |
| `ctStatus(id)` | `GET /nodes/<node>/lxc/<id>/status/current` | One CT |
| `history(id, range, kind)` | `GET /nodes/<node>/<lxc\|qemu>/<id>/rrddata?timeframe=<hour\|day\|week>&cf=AVERAGE` | Past CPU and memory use, averaged into even slots. With `null` for the ID it reads the host's, `GET /nodes/<node>/rrddata` |
| `power(id, action)` | `POST /nodes/<node>/lxc/<id>/status/<start\|shutdown\|stop\|reboot>` | Returns the task ID (UPID) |
| `taskStatus(upid)` | `GET /nodes/<node>/tasks/<upid>/status` | `running` or `stopped`, with `exitstatus` (`OK` or Proxmox's error) |
| `waitForTask(upid)` | polls `taskStatus` every 1 s | Up to 120 s by default |

## Uptime

A CT's `uptime` starts again with every boot. A VM's counts from when its QEMU process
started: a reboot or a stop and start from Proxmox resets it, but a `reboot` inside the VM doesn't.
Atlas uses it to tell whether a guest booted after a check or after an apt job.

## VM disks

`/qemu` always says `disk: 0`, because Proxmox can't look into a VM. Only the
guest agent knows, and asking it takes `VM.GuestAgent.Audit` (Proxmox VE 9), which
the role gets from the setup command. Without it Proxmox answers 403.

`/nodes/<node>/storage/<name>/content` is no way around that. It leaves out guest
disks unless the token has `VM.Config.Disk`, which also allows changing them, and
for LVM-thin it has the allocated size of a disk but not how much is in use. That
size is already in `/qemu`.

`toFilesystems` leaves out read-only images (CDs, snaps), which are always full,
Windows volumes without a drive letter, and repeated mounts of one device.

## Power guards

Checked before any request (`checkPowerGuard`, also usable by the UI, and
`checkShrinkGuard`):

- **Atlas's own CT** (`ATLAS_SELF_CT`): shutdown, stop, reboot and shrinking its
  disk are refused. Atlas would cut itself off. Use the Proxmox UI. Start is
  allowed. When it isn't set, Atlas can't tell and says so in its log at startup.
- **Critical CTs** (`ATLAS_CRITICAL_CTS`): shutdown, stop, reboot and shrinking
  need a second confirm (`confirmOutage`). Meant for CTs others depend on, like a
  reverse proxy or DNS. Shutdown is included because it has the same effect as
  stop.

## Errors

Every failure is a `ProxmoxError` with the HTTP status (0 when the request
didn't complete) and a readable message built from Proxmox's status line and
any `message` or per-parameter `errors` in the body, e.g. `Proxmox HTTP 403:
Permission check failed (/vms/207, VM.PowerMgmt)`. Messages never include the
token. Guard refusals are a `PowerGuardError` with code `self` or
`confirm-required`.

## Tests

`server/src/proxmox.test.ts` uses made-up responses in the shape the API sends
(`server/src/proxmox.fixtures.ts`). A real-TLS test generates a throwaway CA with `openssl` and checks
that the CA-signed cert is accepted and a self-signed cert for the same
address is refused.
