// The real Atlas API with a made-up homelab behind it, for working on the UI
// without touching the server: `bun run dev:stub`, password "atlas-dev-stub".
// State is in memory. Updates, rollbacks and power actions play out in a few
// seconds. CT 210's update fails its health check. CT 204, CT 206,
// VM 303 and the storage are low on disk, and VM 302 has no guest agent.
// CT 202 and CT 205 can be shrunk, CT 208 doesn't start after that, and the
// rest is too small. apt runs in every CT and VM that's on: the upgrade fails in
// CT 204, CT 208 can't download all its package lists, CT 207 and VM 303 need a
// reboot afterwards, and VM 302 is refused. Only CT 203 and VM 301 have sudo.
// Atlas can't reboot VMs, so VM 303 reboots by itself after a while, as if
// someone did it in Proxmox.
// `ATLAS_STUB=old-ctl` has an atlas-ctl from before shrinking and apt, until the
// setup command reports back.
// Atlas updates itself in CT 211: the server goes away and comes back as a newer
// version. `ATLAS_STUB=bad-release` makes that update fail and roll back.
// `ATLAS_STUB=setup` has things to fix outside Atlas: the token, the storage, cts.conf and an old atlas-ctl.
// `ATLAS_STUB=pve-down` makes Proxmox unreachable, `ATLAS_STUB=new` starts
// before the password and the host are set up, `ATLAS_STUB_CTS=40` makes a
// larger host. Never part of the image.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createApp } from "../server/src/app";
import type { AptMode, HistoryPoint, HistoryRange, Job, RestorePoint, ShrinkPlan, TaskStatus, VmFilesystem } from "../server/src/api-types";
import { type AtlasCtl, AtlasCtlError, type ContainerLine, type CtLine } from "../server/src/atlas-ctl";
import { hashPassword } from "../server/src/auth";
import { loadConfig } from "../server/src/config";
import { openDb } from "../server/src/db/client";
import { NotConfiguredError, type Services } from "../server/src/ops";
import { ATLAS_CTL_PATH } from "../server/src/pairing";
import { checkPowerGuard, type ProxmoxClient, ProxmoxError, type VmSummary } from "../server/src/proxmox";
import type { RegistryClient } from "../server/src/registry";
import { getSetting } from "../server/src/settings";

const PASSWORD = "atlas-dev-stub";
const STEP_MS = Number(process.env.ATLAS_STUB_STEP_MS ?? 2500);
/** How long after its upgrade VM 303 is rebooted. */
const VM_REBOOT_MS = 30_000;
const MiB = 1024 ** 2;
const GiB = 1024 ** 3;
const OLD_VERSION = "v0.5.0";
const NEW_VERSION = "v0.6.0";
const sec = () => Math.floor(Date.now() / 1000);
const digest = (text: string) => `sha256:${new Bun.CryptoHasher("sha256").update(text).digest("hex")}`;
const old = (image: string) => digest(`old ${image}`);
const latest = (image: string) => digest(`new ${image}`);

/** What a job needs, in a CT or a VM. */
type Guest = {
  id: number;
  status: string;
  job: Job | null;
  jobStart: number;
  endLog: string;
  /** The running or last apt job. */
  apt?: { mode: AptMode; sudo: boolean; packages: number };
  /** How many packages can be upgraded. */
  packages?: number;
};

type Fake = Guest & {
  name: string;
  cpu: number;
  cores: number;
  mem: number;
  maxmem: number;
  disk: number;
  maxdisk: number;
  bootedAt: number;
  recipe?: string;
  vzdump?: boolean;
  quiesce?: boolean;
  fails?: boolean;
  /** Host folders in the CT. */
  mounts?: string[];
  /** Disk size before a shrink, for the rollback. */
  oldDisk?: number;
  /** Atlas's own CT. The stub server stops while its containers are recreated. */
  self?: boolean;
  images: { name: string; image: string; id: string; previous?: string }[];
  /** The running or last shrink. */
  shrink?: { gib: number; wasOn: boolean };
  restore: RestorePoint | null;
};

const ct = (id: number, name: string, over: Partial<Fake> & { use?: [mem: number, max: number, disk: number, size: number] }): Fake => {
  const [mem, maxmem, disk, maxdisk] = over.use ?? [180, 1024, 2.1, 8];
  return {
    id, name, status: "running", cpu: 0.02, cores: 1,
    mem: mem * MiB, maxmem: maxmem * MiB, disk: disk * GiB, maxdisk: maxdisk * GiB,
    bootedAt: Date.now() - 530_000_000, images: [], job: null, restore: null, jobStart: 0, endLog: "",
    ...over,
  };
};
const img = (name: string, image: string, outdated = false) => ({ name, image, id: outdated ? old(image) : latest(image) });

const cts = [
  ct(201, "proxy", { recipe: "script", use: [61, 512, 2, 8], images: [img("nginx", "nginx:stable", true)] }),
  ct(202, "nextcloud", {
    recipe: "compose", vzdump: true, mounts: ["/mnt/files"], quiesce: true, cores: 4, cpu: 0.09, use: [2860, 6144, 11, 32],
    images: [
      img("nextcloud", "nextcloud:stable"),
      img("nextcloud_cron", "nextcloud:stable"),
      img("nextcloud_db", `postgres:17-alpine@${digest("pg")}`),
      img("nextcloud_redis", `redis:7-alpine@${digest("redis")}`),
    ],
  }),
  ct(203, "vaultwarden", { recipe: "compose", use: [210, 1024, 4.6, 8], images: [img("vaultwarden", "vaultwarden/server:latest", true)] }),
  ct(204, "dns", { cores: 2, cpu: 0.06, use: [2210, 4096, 18.7, 20] }),
  ct(205, "jellyfin", { status: "stopped", cores: 4, use: [0, 4096, 5.2, 16] }),
  ct(206, "paperless", {
    recipe: "compose", quiesce: true, cores: 2, cpu: 0.31, use: [1320, 1536, 6.6, 8],
    images: [
      img("paperless_web", "ghcr.io/paperless-ngx/paperless-ngx:latest", true),
      img("paperless_worker", "ghcr.io/paperless-ngx/paperless-ngx:latest", true),
      img("paperless_db", "postgres:17-alpine"),
      img("paperless_redis", "redis:7-alpine"),
    ],
  }),
  ct(207, "gitea", { recipe: "compose", use: [48, 512, 2.1, 8], images: [img("gitea", "gitea/gitea:1", true)] }),
  ct(208, "grafana", { recipe: "script", use: [190, 1024, 5.9, 24], images: [img("grafana", "grafana/grafana:latest")] }),
  ct(209, "wiki", {
    recipe: "compose", use: [340, 512, 3.2, 8], images: [{ ...img("wiki", "ghcr.io/requarks/wiki:2"), previous: old("ghcr.io/requarks/wiki:2") }],
    restore: { kind: "snapshot", name: "atlas_20261221093000", created: sec() - 5700 },
    job: { kind: "update", status: "healthy", started: sec() - 5702, finished: sec() - 5640, message: "keep or roll back", resolution: null },
    jobStart: Date.now() - 5_702_000,
  }),
  ct(210, "backup", { recipe: "compose", vzdump: true, fails: true, use: [22, 512, 1.9, 8], images: [img("backup", "ghcr.io/example/backup:latest", true)] }),
  ct(211, "atlas", {
    recipe: "compose", self: true, fails: process.env.ATLAS_STUB === "bad-release", use: [70, 512, 1.4, 8],
    images: [img("atlas", "ghcr.io/johnnymayodev/atlas:v0", true)], bootedAt: Date.now() - 7_300_000,
  }),
];

// ATLAS_STUB_CTS=40 shows a large host, and 0 an empty one.
const EXTRA = [["postgres", "postgres:17-alpine"], ["redis", "redis:7-alpine"], ["uptime", "louislam/uptime-kuma:1"], ["photos", "ghcr.io/immich-app/immich-server:release"]] as const;
const count = Number(process.env.ATLAS_STUB_CTS ?? cts.length);
cts.length = Math.min(cts.length, count);
while (cts.length < count) {
  const id = 201 + cts.length;
  const [name, image] = EXTRA[id % EXTRA.length]!;
  cts.push(ct(id, `${name}-${id}`, { recipe: "compose", images: [img(name, image, id % 5 === 0)], ...(id % 9 === 0 && { status: "stopped" }) }));
}

type FakeVm = VmSummary & Guest & { bootedAt: number; filesystems?: VmFilesystem[] };
const vms: FakeVm[] = ([
  {
    vmid: 301, name: "home-assistant", status: "running", maxdisk: 32 * GiB,
    cpus: 2, cpu: 0.04, mem: 1.9 * GiB, maxmem: 4 * GiB, uptime: 1_210_000,
    filesystems: [{ mount: "/mnt/data", used: 19 * GiB, total: 31 * GiB }, { mount: "/mnt/boot", used: 9 * MiB, total: 64 * MiB }],
  },
  {
    vmid: 302, name: "windows", status: "running", maxdisk: 256 * GiB,
    cpus: 4, cpu: 0.12, mem: 15.6 * GiB, maxmem: 16 * GiB, uptime: 93_000,
  },
  {
    vmid: 303, name: "nas", status: "running", maxdisk: 512 * GiB,
    cpus: 4, cpu: 0.07, mem: 6.1 * GiB, maxmem: 8 * GiB, uptime: 2_200_000,
    filesystems: [{ mount: "/srv", used: 451 * GiB, total: 480 * GiB }, { mount: "/", used: 11 * GiB, total: 24 * GiB }],
  },
  { vmid: 304, name: "build-box", status: "stopped", maxdisk: 64 * GiB, cpus: 8, cpu: 0, mem: 0, maxmem: 16 * GiB, uptime: 0 },
] as (VmSummary & { filesystems?: VmFilesystem[] })[]).map((v) => ({ ...v, id: v.vmid, bootedAt: Date.now() - v.uptime * 1000, job: null, jobStart: 0, endLog: "" }));

if (!count) vms.length = 0;

const find = (id: number) => {
  const c = cts.find((x) => x.id === id);
  if (!c) throw new Error(`no CT ${id}`);
  return c;
};
/** A CT or a VM. */
const guest = (id: number): Guest => vms.find((v) => v.vmid === id) ?? find(id);
const active = (c: Guest) => c.job?.status === "running";
const free = (c: Fake) => c.maxdisk - c.disk;

const stamp = (ms: number) => {
  const d = new Date(ms - new Date().getTimezoneOffset() * 60_000).toISOString();
  return `[${d.slice(0, 10)} ${d.slice(11, 19)}]`;
};

/** What a shrink could do, by the same rules as host/atlas-ctl. */
function planOf(c: Fake): ShrinkPlan {
  const used = Math.round(c.disk);
  const minGib = Math.max(4, Math.ceil((used * 1.25) / GiB) + 1);
  const maxGib = Math.ceil(c.maxdisk / GiB) - 1;
  const gib = (n: number) => `${(n / GiB).toFixed(1).replace(".0", "")} GiB`;
  return {
    size: c.maxdisk, used, minGib, maxGib, storage: "local-lvm",
    archive: { storage: "local", free: 61 * GiB, need: Math.round(used * 1.2) },
    bindMounts: c.mounts ?? [],
    blocked: c.restore
      ? `CT ${c.id} has an open restore point: keep or roll back first`
      : minGib > maxGib
        ? `CT ${c.id} uses ${gib(used)} and needs a disk of at least ${minGib} GiB; it has ${gib(c.maxdisk)}`
        : null,
  };
}

const plural = (n: number) => `${n} package${n === 1 ? "" : "s"}`;

/** The same for apt, whose output goes into the log as it is. */
function aptScript(g: Guest): string[][] {
  const { mode, sudo, packages } = g.apt!;
  return [
    [`apt ${mode === "full" ? "update and upgrade" : mode} in ${g.id}${sudo ? " with sudo" : ""}`],
    ...(mode === "upgrade"
      ? []
      : [[
          "updating the package lists",
          ">Hit:1 http://deb.debian.org/debian stable InRelease",
          ">Get:2 http://security.debian.org/debian-security stable-security InRelease [43.4 kB]",
          ...(g.id === 208 ? [">W: Some index files failed to download. They have been ignored, or old ones used instead."] : []),
          ">Reading package lists...",
        ]]),
    ...(mode === "update" || !packages
      ? []
      : [[
          `upgrading ${plural(packages)}`,
          ">The following packages will be upgraded:",
          ">  base-files curl libc6 openssl",
          `>${packages} upgraded, 0 newly installed, 0 to remove and 0 not upgraded.`,
          ">Setting up libc6 (2.41-12) ...",
          ...(g.id === 204 ? [">dpkg: error processing package openssl (--configure):", ">E: Sub-process /usr/bin/dpkg returned an error code (1)"] : [">Setting up openssl (3.5.1-1) ..."]),
        ]]),
  ];
}

/** How that apt job ends, in the words of host/atlas-ctl. */
function aptResult(g: Guest): [status: string, message: string] {
  const { mode, packages } = g.apt!;
  if (mode !== "upgrade" && g.id === 208) return ["error", `some package lists could not be downloaded${mode === "full" ? ", and the others have nothing new" : ""}`];
  if (mode === "update") return ["listed", `package lists updated, ${packages ? `${plural(packages)} can be upgraded` : "nothing to upgrade"}`];
  if (!packages) return ["up-to-date", "no packages to upgrade"];
  if (g.id === 204) return ["failed", "apt upgrade failed"];
  g.packages = 0;
  const vm = vms.find((v) => v.vmid === g.id);
  if (vm?.vmid === 303) setTimeout(() => (vm.bootedAt = Date.now()), VM_REBOOT_MS);
  const reboot = g.id === 207 || g.id === 303;
  return ["upgraded", `${plural(packages)} upgraded${reboot ? `; ${vm ? "VM" : "CT"} ${g.id} needs a reboot` : ""}`];
}

/** The log lines per step, worded like host/atlas-ctl. */
function script(c: Fake): string[][] {
  if (c.job?.kind === "rollback") {
    const backup = c.restore?.kind === "vzdump";
    return [
      [backup ? `restoring CT ${c.id} from ${c.restore?.name}` : `rolling CT ${c.id} back to snapshot ${c.restore?.name}`],
      [`removed restore point ${backup ? "vzdump" : "snapshot"}`],
    ];
  }
  if (c.job?.kind === "shrink") {
    const wasOn = c.shrink?.wasOn;
    return [
      [`shrink CT ${c.id} to ${c.shrink?.gib} GiB`],
      ...(wasOn ? [[`shutting down CT ${c.id}`]] : []),
      [`backing up CT ${c.id} to /var/lib/vz/dump`, `>INFO: starting new backup job: vzdump ${c.id} --mode stop --compress zstd`, `>INFO: Finished Backup of VM ${c.id}`],
      ["checking the backup"],
      [`restoring CT ${c.id} onto a disk of ${c.shrink?.gib} GiB`, ">extracting archive '/var/lib/vz/dump/vzdump-lxc.tar.zst'", ...(c.mounts ? ["adding the bind mounts again"] : [])],
      ...(wasOn ? [[`starting CT ${c.id}`]] : []),
      ...(wasOn && c.recipe && c.id !== 208 ? [["waiting up to 180s for containers to be healthy"]] : []),
    ];
  }
  const names = c.images.map((i) => i.name).join(" ");
  const start = [
    [`update CT ${c.id} (recipe ${c.recipe})`],
    [
      ...(c.quiesce ? ["stopping the stack before the restore point"] : []),
      c.vzdump ? `CT ${c.id} has bind mounts, so the restore point is a vzdump to local` : "taking snapshot atlas_stub",
    ],
    ["pulling images for the tags in use", `>  ${names} Pulling`, ...c.images.map((i) => `>  ${i.name} Pulled`)],
    ["recreating containers", ...c.images.map((i) => `>  Container ${i.name} Started`)],
    ["waiting up to 180s for containers to be healthy"],
  ];
  if (c.fails && c.self) return [...start, ["update failed: not healthy after 180s", `rolling CT ${c.id} back to snapshot atlas_stub`]];
  return c.fails ? start : [...start, ["removing dangling images", ">Total reclaimed space: 212MB"]];
}

const stepsOf = (g: Guest) => (g.job?.kind === "apt" ? aptScript(g) : script(g as Fake));

function logOf(c: Guest): string {
  if (!c.job) return "";
  const elapsed = active(c) ? Math.floor((Date.now() - c.jobStart) / STEP_MS) : Infinity;
  const lines = stepsOf(c)
    .slice(0, elapsed + 1)
    .flatMap((step, i) => step.map((l) => (l.startsWith(">") ? l.slice(1) : `${stamp(c.jobStart + i * STEP_MS)} ${l}`)));
  return `${lines.join("\n")}\n${c.endLog}`;
}

function startJob(c: Guest, kind: Job["kind"], finish: () => [status: string, message: string]) {
  c.job = { kind, status: "running", started: sec(), finished: null, message: "", resolution: null };
  c.jobStart = Date.now();
  c.endLog = "";
  setTimeout(() => {
    const [status, message] = finish();
    Object.assign(c.job!, { status, message, finished: sec() });
    c.endLog = `${stamp(Date.now())} result: ${status}${message && ` (${message})`}\n`;
  }, stepsOf(c).length * STEP_MS);
  return { ct: c.id, job: kind, unit: `atlas-${kind}-${c.id}` };
}

const badSetup = process.env.ATLAS_STUB === "setup";
const oldCtl = () => (process.env.ATLAS_STUB === "old-ctl" || badSetup) && !getSetting(db, "ssh_host_key");
const refuseOldCtl = (what: string) => {
  if (oldCtl()) {
    throw new AtlasCtlError(`The atlas-ctl on the Proxmox host is too old to ${what}. Run Atlas's setup command there again to update it.`, "outdated");
  }
};

const isVm = (id: number) => vms.some((v) => v.vmid === id);
const guestName = (id: number) => `${isVm(id) ? "VM" : "CT"} ${id}`;
const hasSudo = (id: number) => id === 203 || id === 301;
/** Refuses what host/atlas-ctl refuses before apt runs. */
function checkApt(id: number): Guest {
  refuseOldCtl("update packages");
  const g = guest(id);
  if (active(g)) throw new AtlasCtlError(`a job is already running for ${id}`, "refused");
  if ((g as Partial<Fake>).restore) throw new AtlasCtlError(`${guestName(id)} has an open restore point: keep or roll back first`, "refused");
  if (g.status !== "running") throw new AtlasCtlError(`${guestName(id)} is ${g.status}, not running`, "refused");
  if (id === 302) {
    throw new AtlasCtlError("the guest agent of VM 302 doesn't answer: install qemu-guest-agent in it, and turn on QEMU Guest Agent in its options in Proxmox", "refused");
  }
  return g;
}

const atlasCtl: AtlasCtl = {
  version: async () => {
    await Bun.sleep(300);
    return oldCtl() ? null : new Bun.CryptoHasher("sha256").update(readFileSync(ATLAS_CTL_PATH)).digest("hex");
  },
  inventory: async () => {
    await Bun.sleep(1200);
    if (badSetup) throw new AtlasCtlError("/etc/atlas/cts.conf line 12: unknown key quiese", "config");
    const managed = cts.filter((c) => c.recipe);
    return {
      others: cts
        .filter((c) => !c.recipe && c.restore)
        .map((c) => ({ type: "other" as const, ct: c.id, state: c.status, restore: c.restore })),
      cts: managed.map((c): CtLine => ({
        type: "ct", ct: c.id, recipe: c.recipe!, state: c.status,
        free_bytes: c.status === "running" ? Math.round(free(c)) : null,
        min_free_gib: 2, restore_method: c.vzdump ? "vzdump" : "snapshot", quiesce: !!c.quiesce, restore: c.restore,
      })),
      containers: managed.filter((c) => c.status === "running").flatMap((c) =>
        c.images.map((i): ContainerLine => ({
          type: "container", ct: c.id, name: i.name, image: i.image, image_id: i.id, state: "running",
          health: c.job?.status === "failed" ? "unhealthy" : "healthy",
          compose_project: "root", compose_service: i.name, repo_digests: null,
        })),
      ),
    };
  },
  update: async (id) => {
    const c = find(id);
    if (active(c)) throw new AtlasCtlError(`a job is already running for CT ${id}`, "refused");
    if (c.restore) throw new AtlasCtlError(`CT ${id} has an open restore point: keep or roll back first`, "refused");
    if (free(c) < 2 * GiB) throw new AtlasCtlError(`CT ${id} has ${Math.round(free(c) / MiB)} MiB free, needs 2 GiB`, "refused");
    if (c.self) restartDuring(3, c.fails ? 6 : 4, c.fails ? OLD_VERSION : NEW_VERSION);
    return startJob(c, "update", () => {
      if (c.self && c.fails) {
        c.job!.resolution = "rolled-back";
        return ["rolled-back", "not healthy after 180s (atlas is unhealthy)"];
      }
      for (const i of c.images) [i.previous, i.id] = [i.id, i.image.includes("@") ? i.id : latest(i.image)];
      const name = c.vzdump ? `vzdump-lxc-${id}-2026_12_21-10_00_00.tar.zst` : "atlas_20261221100000";
      c.restore = { kind: c.vzdump ? "vzdump" : "snapshot", name, created: sec() };
      return c.fails
        ? ["failed", "not healthy after 180s (backup is unhealthy); restore point kept, prune skipped"]
        : ["healthy", "keep or roll back"];
    });
  },
  shrinkPlan: async (id) => {
    await Bun.sleep(900);
    refuseOldCtl("shrink disks");
    const c = find(id);
    if (active(c)) throw new AtlasCtlError(`a job is already running for CT ${id}`, "refused");
    return planOf(c);
  },
  shrink: async (id, gib) => {
    refuseOldCtl("shrink disks");
    const c = find(id);
    const plan = planOf(c);
    if (active(c)) throw new AtlasCtlError(`a job is already running for CT ${id}`, "refused");
    if (plan.blocked) throw new AtlasCtlError(plan.blocked, "refused");
    if (gib < plan.minGib! || gib > plan.maxGib!) {
      throw new AtlasCtlError(`the new size has to be from ${plan.minGib} to ${plan.maxGib} GiB`, "refused");
    }
    c.shrink = { gib, wasOn: c.status === "running" };
    c.status = "stopped";
    return startJob(c, "shrink", () => {
      const from = c.maxdisk / GiB;
      c.oldDisk = c.maxdisk;
      c.maxdisk = gib * GiB;
      c.restore = { kind: "vzdump", name: `/var/lib/vz/dump/vzdump-lxc-${id}-2026_12_21-10_00_00.tar.zst`, created: sec() };
      if (id === 208) return ["failed", `CT ${id} didn't start; restore point kept`];
      if (!c.shrink!.wasOn) return ["healthy", `${from} GiB to ${gib} GiB, still stopped; keep or roll back`];
      c.status = "running";
      c.bootedAt = Date.now();
      return ["healthy", `${from} GiB to ${gib} GiB; keep or roll back`];
    });
  },
  aptPlan: async (id) => {
    await Bun.sleep(900);
    checkApt(id);
    return { sudo: hasSudo(id) };
  },
  apt: async (id, mode, sudo) => {
    await Bun.sleep(500);
    const g = checkApt(id);
    if (sudo && !hasSudo(id)) throw new AtlasCtlError(`sudo isn't installed in ${guestName(id)}, or it asks for a password`, "refused");
    g.apt = { mode, sudo, packages: id === 208 ? 0 : (g.packages ?? 12) };
    return startJob(g, "apt", () => aptResult(g));
  },
  rollback: async (id) => {
    const c = find(id);
    if (!c.restore) throw new AtlasCtlError(`CT ${id} has no open restore point`, "refused");
    if (c.self) restartDuring(0, 1, OLD_VERSION);
    return startJob(c, "rollback", () => {
      if (c.oldDisk) {
        c.maxdisk = c.oldDisk;
        if (c.shrink?.wasOn) c.status = "running";
      } else {
        for (const i of c.images) i.id = i.previous ?? i.id;
      }
      c.oldDisk = undefined;
      c.restore = null;
      c.job!.resolution = "rolled-back";
      return ["rolled-back", ""];
    });
  },
  status: async (id) => ({ ct: id, job: structuredClone(guest(id).job), restore: (guest(id) as Partial<Fake>).restore ?? null }),
  log: async (id) => logOf(guest(id)),
  finalize: async (id) => {
    const c = find(id);
    if (!c.restore) throw new AtlasCtlError(`CT ${id} has no open restore point`, "refused");
    c.restore = null;
    c.oldDisk = undefined;
    if (c.job) c.job.resolution ??= "kept";
  },
};

const power = { selfCt: 211, criticalCts: [201] };
const tasks = new Map<string, number>();
const reachable = () => {
  if (process.env.ATLAS_STUB === "pve-down") throw new ProxmoxError("cannot reach Proxmox at 192.0.2.10:8006", 0, "unreachable");
};

/** Made-up use that ends at `now`: a daily rhythm, some noise, and a nightly peak. The same on every load. */
const SLOTS: Record<HistoryRange, [slot: number, count: number]> = { hour: [60, 60], day: [300, 288], week: [1800, 336] };
function madeUpHistory(range: HistoryRange, seed: number, now: { cpu: number; mem: number; maxmem: number }, offFor = 0): HistoryPoint[] {
  const [slot, count] = SLOTS[range];
  const end = Math.floor(sec() / slot) * slot;
  const noise = (n: number) => {
    const x = Math.sin(n * 12.9898 + seed * 78.233) * 43758.5453;
    return x - Math.floor(x);
  };
  return Array.from({ length: count + 1 }, (_, i) => {
    const t = end - (count - i) * slot;
    if (end - t < offFor) return { at: t * 1000, cpu: null, mem: null };
    const day = (t % 86_400) / 86_400;
    // Fades out towards the end, so the line meets the value shown next to it.
    const away = Math.min((count - i) / 6, 1);
    const wave = Math.sin((day + seed / 7) * 2 * Math.PI);
    const peak = Math.exp(-(((day - 0.125) * 40) ** 2));
    const cpu = now.cpu * (1 + away * (0.35 * wave + 0.7 * (noise(t / slot) - 0.5))) + away * peak * 0.35;
    const mem = now.mem * (1 + away * (0.07 * wave + 0.03 * (noise(t / slot + 0.5) - 0.5) + 0.06 * peak));
    return { at: t * 1000, cpu: Math.min(Math.max(cpu, 0), 1), mem: Math.round(Math.min(mem, now.maxmem)) };
  });
}

const proxmox: ProxmoxClient = {
  listCts: async () => {
    reachable();
    return cts.map((c) => {
      const up = c.status === "running";
      return {
        vmid: c.id, name: c.name, status: c.status, cpus: c.cores, cpu: up ? c.cpu : 0,
        mem: up ? c.mem : 0, maxmem: c.maxmem, swap: 0, maxswap: 512 * MiB, disk: up ? c.disk : 0, maxdisk: c.maxdisk,
        uptime: up ? Math.floor((Date.now() - c.bootedAt) / 1000) : 0,
      };
    });
  },
  ctStatus: async (id) => (await proxmox.listCts()).find((c) => c.vmid === id)!,
  nodeStatus: async () => ({
    cpu: 0.11, cpus: 32, cpuModel: "Stub CPU", memUsed: 12.4 * GiB, memTotal: 62.7 * GiB, uptime: 2_210_000, pveVersion: "stub",
  }),
  listVms: async () => {
    reachable();
    return vms.map(({ filesystems: _, bootedAt, ...vm }) => ({
      ...vm,
      uptime: vm.status === "running" ? Math.floor((Date.now() - bootedAt) / 1000) : 0,
    }));
  },
  vmFilesystems: async (id) => {
    const found = vms.find((v) => v.vmid === id)?.filesystems;
    if (!found) throw new ProxmoxError("Proxmox HTTP 500: No QEMU guest agent configured", 500);
    return found;
  },
  storageStatus: async (storage) => {
    if (badSetup) throw new ProxmoxError(`Proxmox HTTP 500: storage '${storage}' does not exist`, 500);
    return { storage, type: "lvmthin", used: 702 * GiB, total: 816 * GiB, avail: 114 * GiB, active: true };
  },
  storages: async () => [{ name: "local", guests: false }, { name: badSetup ? "local-zfs" : "local-lvm", guests: true }],
  privileges: async () => {
    reachable();
    return new Set(["VM.Audit", "Sys.Audit", "Datastore.Audit", ...(badSetup && !getSetting(db, "ssh_host_key") ? [] : ["VM.PowerMgmt"])]);
  },
  history: async (id, range) => {
    reachable();
    if (id === null) return madeUpHistory(range, 3, { cpu: 0.11, mem: 12.4 * GiB, maxmem: 62.7 * GiB });
    const c = vms.find((v) => v.vmid === id) ?? find(id);
    if (c.status === "running") return madeUpHistory(range, id, c);
    // Off for the last third of whatever is shown.
    const [slot, count] = SLOTS[range];
    return madeUpHistory(range, id, { cpu: 0.2, mem: c.maxmem * 0.4, maxmem: c.maxmem }, (slot * count) / 3);
  },
  ctIp: async (id) => {
    reachable();
    return `192.0.2.${id}`;
  },
  power: async (id, action, opts = {}) => {
    checkPowerGuard(power, id, action, opts.confirmOutage === true);
    const upid = `UPID:pve:00000001:00000002:${Date.now().toString(16)}:vz${action}:${id}:atlas@pve!app:`;
    tasks.set(upid, Date.now() + STEP_MS);
    setTimeout(() => {
      if (id === 204 && action === "stop") return; // see taskStatus
      const c = find(id);
      c.status = action === "shutdown" || action === "stop" ? "stopped" : "running";
      if (action === "start" || action === "reboot") c.bootedAt = Date.now();
    }, STEP_MS);
    return upid;
  },
  taskStatus: async (upid): Promise<TaskStatus> => {
    const done = Date.now() >= (tasks.get(upid) ?? 0);
    // Force stop fails for CT 204, to see how the UI shows it.
    const fails = upid.includes(":vzstop:204:");
    return {
      upid, type: "vz", status: done ? "stopped" : "running",
      exitstatus: done ? (fails ? "command 'lxc-stop -n 204 --kill' failed: exit code 1" : "OK") : null,
      ok: done && !fails,
    };
  },
  waitForTask: async (upid) => proxmox.taskStatus(upid),
};

const registry = (): RegistryClient => ({
  check: async (image, local) => {
    if (image.includes("@")) return { image, status: "pinned", remoteDigest: null, reason: null };
    if (image.startsWith("postgres:")) {
      return { image, status: "unknown", remoteDigest: null, reason: "registry-1.docker.io answered 503" };
    }
    const remoteDigest = latest(image);
    return { image, status: local.imageId === remoteDigest ? "up-to-date" : "update", remoteDigest, reason: null };
  },
  remoteDigest: async (ref) => latest(ref.repository),
});

// ATLAS_STUB=new: no password yet, and no host paired. Pairing makes an SSH key,
// so it gets a folder of its own, away from the data of `bun run dev`.
const isNew = process.env.ATLAS_STUB === "new";
const config = loadConfig({
  // "production" serves the built web app from web/dist.
  NODE_ENV: process.env.NODE_ENV,
  ATLAS_DISK_WARN_PERCENT: process.env.ATLAS_DISK_WARN_PERCENT,
  ATLAS_DISK_CRITICAL_PERCENT: process.env.ATLAS_DISK_CRITICAL_PERCENT,
  ...(isNew
    ? { ATLAS_DATA_DIR: join(process.cwd(), ".data", "stub") }
    : { ATLAS_PASSWORD_HASH: await hashPassword(PASSWORD) }),
});
const db = openDb(":memory:");
const services: Services = {
  power,
  storage: "local-lvm",
  disk: config.disk,
  proxmox,
  registry,
  get atlasCtl() {
    return isNew && !getSetting(db, "ssh_host_key") ? new NotConfiguredError("atlas-ctl isn't set up") : atlasCtl;
  },
};
const serve = (version: string) =>
  Bun.serve({
    hostname: "127.0.0.1",
    port: Number(process.env.ATLAS_PORT ?? 8080),
    fetch: createApp({ ...config, version }, db, { services }).fetch,
  });
let server = serve(OLD_VERSION);

/** Atlas is away from the start of one step of its job to the start of another. */
function restartDuring(from: number, to: number, version: string) {
  // A bit later than the step, so the answer to the click still gets out.
  setTimeout(() => void server.stop(true), from * STEP_MS + 500);
  setTimeout(() => (server = serve(version)), to * STEP_MS + 500);
}
console.log(`Stub API on ${server.url} (password: ${isNew ? "not set yet" : PASSWORD})`);

export {};
