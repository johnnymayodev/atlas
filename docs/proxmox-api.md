# Proxmox API client

`server/src/proxmox.ts` reads CT status and runs power actions through the
Proxmox VE API on the host (`https://192.168.1.99:8006`). Changes inside a CT
go through `atlas-ctl` instead (see `update-flow.md`).

## Access

- Token `atlas@pve!app`, privilege-separated, role `AtlasOps`
  (`VM.Audit, VM.PowerMgmt, Sys.Audit, Datastore.Audit`). Header:
  `Authorization: PVEAPIToken=atlas@pve!app=<secret>`.
- **TLS is verified against the cluster CA**, `/etc/pve/pve-root-ca.pem` on
  the host, copied to `/var/lib/atlas/pve-root-ca.pem` in CT 111. The node
  cert (`pve-ssl.pem`) is signed by it and lists `192.168.1.99` in its SAN, so
  the full chain and the address are checked. Pinning the CA rather than the
  node cert's fingerprint means a renewed node cert (the current one expires
  2028-11-21; the CA expires 2036-11-19) keeps working. A fingerprint pin
  isn't possible safely anyway: Bun's `fetch` skips `checkServerIdentity` when
  `rejectUnauthorized` is false, so that pattern accepts any certificate.
  TLS checks are never turned off.
- Redirects are refused. Requests time out after 15 s.

## Calls

| Method | Path | Use |
|---|---|---|
| `listCts()` | `GET /nodes/pve/lxc` | Every CT, sorted by ID: name, status, CPU, memory, swap, disk, uptime |
| `ctStatus(id)` | `GET /nodes/pve/lxc/<id>/status/current` | One CT |
| `power(id, action)` | `POST /nodes/pve/lxc/<id>/status/<start\|shutdown\|stop\|reboot>` | Returns the task ID (UPID) |
| `taskStatus(upid)` | `GET /nodes/pve/tasks/<upid>/status` | `running` or `stopped`, with `exitstatus` (`OK` or Proxmox's error) |
| `waitForTask(upid)` | polls `taskStatus` every 1 s | Up to 120 s by default |

## Power guards

Checked before any request (`checkPowerGuard`, also usable by the UI):

- **CT 111 (Atlas itself)**: shutdown, stop and reboot are refused. Atlas
  would cut itself off mid-request. Use the Proxmox UI. Start is allowed.
- **CT 101 (cloudflared)**: shutdown, stop and reboot need a second confirm
  (`confirmOutage`): "This cuts all public hostnames (Cloudflare tunnel)."
  Shutdown is included because it has the same effect as stop.

## Errors

Every failure is a `ProxmoxError` with the HTTP status (0 when the request
didn't complete) and a readable message built from Proxmox's status line and
any `message` or per-parameter `errors` in the body, e.g. `Proxmox HTTP 403:
Permission check failed (/vms/107, VM.PowerMgmt)`. Messages never include the
token. Guard refusals are a `PowerGuardError` with code `self` or
`confirm-required`.

## Tests

`server/src/proxmox.test.ts` uses responses recorded with read-only
`pvesh get` on the host on 2026-12-21 (`server/src/proxmox.fixtures.ts`; the
few that couldn't be recorded without changing the server are marked
"shaped"). A real-TLS test generates a throwaway CA with `openssl` and checks
that the CA-signed cert is accepted and a self-signed cert for the same
address is refused.
