// What the API does: joins live Proxmox data with what atlas-ctl and the
// registry checker last said (kept in SQLite), and records every action in
// `events`. Routes (routes.ts) are thin wrappers around these functions.
import { and, desc, eq, inArray, isNull, notInArray } from "drizzle-orm";
import type {
  AptChoice,
  AptMode,
  AptPlan,
  AtlasCtlView,
  CtDetail,
  CtStatus,
  CtView,
  DiskThresholds,
  EventView,
  History,
  HistoryRange,
  Job,
  Overview,
  ShrinkPlan,
  VmFilesystem,
  VmUsage,
  VmView,
} from "./api-types";
import { type AtlasCtl, AtlasCtlError, type ContainerLine, type CtLine, isJobKind, type OtherLine } from "./atlas-ctl";
import type { Db } from "./db/client";
import { events, imageChecks, managedCts } from "./db/schema";
import { diskReport } from "./disk";
import {
  checkShrinkGuard,
  outageWarning,
  type PowerAction,
  type PowerPolicy,
  type ProxmoxClient,
  ProxmoxError,
  type StorageStatus,
  type TaskStatus,
  type VmSummary,
} from "./proxmox";
import type { CheckStatus, RegistryClient } from "./registry";
import { type SetupConfig, type SetupFacts, setupItems } from "./setup";

/** A service isn't set up yet (missing secret or file). Routes answer 503. */
export class NotConfiguredError extends Error {
  override name = "NotConfiguredError";
  constructor(
    message: string,
    /** It was set up, but something of it is gone or wrong. */
    readonly broken = false,
  ) {
    super(message);
  }
}

export type Services = {
  power: PowerPolicy;
  /** Storage whose usage the overview shows. */
  storage: string;
  /** When a disk counts as low or as nearly full. */
  disk: DiskThresholds;
  proxmox: ProxmoxClient | NotConfiguredError;
  atlasCtl: AtlasCtl | NotConfiguredError;
  /** A fresh registry client per check run (it caches per run). */
  registry: () => RegistryClient;
};

/** Job statuses after which the job is over (see docs/update-flow.md). */
const DONE = new Set(["healthy", "failed", "up-to-date", "error", "rolled-back", "rollback-failed", "interrupted", "listed", "upgraded"]);
const IP_TTL_MS = 10 * 60 * 1000;
/** How long a guest agent's answer, or its silence, counts. */
const VM_DISKS_TTL_MS = 60 * 1000;
/** How long the token's privileges count. */
const PRIVILEGES_TTL_MS = 60 * 1000;
/** Atlas asks again after this when atlas-ctl was away or didn't match, so the warning goes by itself. */
const CTL_RETRY_MS = 2 * 60 * 1000;
/** How long the overview waits for guest agents. Proxmox gives a hung one far longer. */
const VM_DISKS_WAIT_MS = 1500;

/** Without a config, as in tests: nothing set by the user. */
const NO_CONFIG: SetupConfig = {
  tokenId: "atlas@pve!app",
  node: null,
  caPath: "/data/pve-root-ca.pem",
  ssh: { host: null, port: 22, user: "root", hostKeyFromEnv: false },
  tls: { state: "off", certPath: "", keyPath: "" },
};

function need<T>(service: T | NotConfiguredError): T {
  if (service instanceof NotConfiguredError) throw service;
  return service;
}

function resultMessage(job: Job): string {
  const msg = job.message ? `: ${job.message}` : "";
  if (job.kind === "rollback") {
    return job.status === "rolled-back" ? "Rolled back; restore point deleted." : `Rollback ${job.status}${msg}`;
  }
  if (job.kind === "shrink") return shrinkMessage(job.status, msg);
  if (job.kind === "apt") return aptMessage(job.status, msg);
  switch (job.status) {
    case "healthy":
      return "Update healthy. Restore point waiting: keep or roll back.";
    case "up-to-date":
      return "Update found no new images; restore point dropped.";
    case "rolled-back":
      return `Update failed and was rolled back${msg}`;
    case "rollback-failed":
      return `Update failed and couldn't be rolled back${msg}`;
    default:
      return `Update ${job.status}${msg}`;
  }
}

function shrinkMessage(status: string, msg: string): string {
  switch (status) {
    case "healthy":
      // "32 GiB to 16 GiB; keep or roll back"
      return `Shrank the disk${msg.replace(/; keep or roll back$/, "")}. Restore point waiting: keep or roll back.`;
    case "error":
      return `Shrink stopped${msg}`;
    case "rolled-back":
      return `Shrink failed and the old disk was restored${msg}`;
    case "rollback-failed":
      return `Shrink failed and the old disk couldn't be restored${msg}`;
    default:
      return `Shrink ${status}${msg}`;
  }
}

function aptMessage(status: string, msg: string): string {
  switch (status) {
    case "listed":
    case "upgraded":
    case "up-to-date":
      // "12 packages upgraded; CT 207 needs a reboot"
      return `Packages${msg || ": done"}.`;
    case "error":
      return `Package update stopped${msg}`;
    default:
      return `Package update ${status}${msg}`;
  }
}

/** How atlas-ctl ends the message of an upgrade that left `/var/run/reboot-required`. */
const NEEDS_REBOOT = /; (?:CT|VM) \d+ needs a reboot$/;

/** As the event of a started apt job says it. */
const APT_STARTED: Record<AptMode, string> = {
  update: "Package lists update",
  upgrade: "Package upgrade",
  full: "Package update and upgrade",
};

/** What Keep did, going by the job that left the restore point. */
const KEPT: Record<Job["kind"], string> = {
  update: "Kept the update; restore point deleted.",
  shrink: "Kept the smaller disk; restore point deleted.",
  rollback: "Kept it as it is; restore point deleted.",
  apt: "Kept it as it is; restore point deleted.", // apt leaves no restore point
};

/** What managed_cts has on a CT, apart from what cts.conf gives it. */
/** When Atlas looks at a CT's apps again after a start: the wait before the first look, and before each later one. */
const FOLLOW_UP_MS = [30_000, 60_000, 90_000, 300_000, 600_000, 600_000];
/** The overview doesn't begin that again for the same CT before this. */
const FOLLOW_AGAIN_MS = 5 * 60_000;
/** Power tasks are followed for ten minutes. */
const FOLLOW_POWER_TRIES = 300;

type Known = Pick<CtView, "managed" | "job" | "restore">;
const UNKNOWN: Known = { managed: null, job: null, restore: null };
/** `recipe` of a CT that isn't in cts.conf, and is only stored for its job and restore point. VMs have it too. */
const UNLISTED = "";

/** The setup checks that go by what the last check found. */
const FROM_CHECK: ReadonlySet<string> = new Set(["containers", "registries", "own-container"]);

const active = (status: string | null | undefined) => status === "queued" || status === "running";

/** As the buttons say. */
const POWER_NAME: Record<PowerAction, string> = { start: "Start", reboot: "Reboot", shutdown: "Shut down", stop: "Force stop" };

export function createOps(db: Db, services: Services, opts: {
  now?: () => number;
  version?: string;
  /** Checksum of the atlas-ctl that belongs to this Atlas. */
  atlasCtlSha256?: string;
  /** What the setup checks say about the settings. */
  setup?: SetupConfig;
  vmDisksWaitMs?: number;
  /** How long after a start, reboot or rollback Atlas looks at the CT's apps again. Also the wait before each later look. */
  recheckAfterPowerMs?: number;
  /** How often Atlas asks Proxmox whether a power task has ended. */
  followPowerMs?: number;
} = {}) {
  const now = opts.now ?? Date.now;
  /** Power tasks whose end hasn't been seen yet. */
  const powerTasks = new Map<string, { ct: number; action: PowerAction }>();
  /** CTs whose apps Atlas is looking at again, and when it last began to. */
  const following = new Set<number>();
  const followed = new Map<number, number>();
  /** When each managed CT was last looked at, also when no Docker container was found in it. */
  const lookedAt = new Map<number, number>();
  const ipCache = new Map<number, { ip: string | null; at: number }>();
  const vmDisks = new Map<number, { usage: VmUsage; filesystems: VmFilesystem[]; at: number }>();
  const vmReads = new Map<number, Promise<void>>();
  let checking: Promise<Overview> | null = null;
  let ctlView: Pick<AtlasCtlView, "reason" | "checkedAt" | "pairedAt"> & { state: Exclude<AtlasCtlView["state"], "not-set-up"> } = {
    state: "checking",
    reason: null,
    checkedAt: null,
    pairedAt: null,
  };
  let ctlProblem: SetupFacts["ctlProblem"] = null;
  let inventoryError: SetupFacts["inventoryError"] = null;
  let privileges: { has: ReadonlySet<string>; at: number } | null = null;
  let ctlChecks = 0;
  /** When the last question was sent. Its answer can take a while. */
  let ctlAskedAt = 0;
  const background = new Set<Promise<unknown>>();

  function logEvent(ct: number, kind: string, message: string) {
    db.insert(events).values({ ctId: ct, kind, message, at: new Date(now()) }).run();
  }

  function recentEvents(limit: number, ct?: number): EventView[] {
    const q = db.select().from(events);
    // A CT's own list leaves out the checks of all CTs, which would push its history out.
    const rows = (ct === undefined ? q : q.where(eq(events.ctId, ct)))
      .orderBy(desc(events.at), desc(events.id))
      .limit(limit)
      .all();
    return rows.map((r) => ({ id: r.id, ct: r.ctId, kind: r.kind, message: r.message, at: r.at.getTime() }));
  }

  /** Write atlas-ctl's view of one CT (from inventory or status) to managed_cts. */
  function saveCt(ct: number, fields: { recipe?: string; state?: string; freeBytes?: number | null }, status?: CtStatus) {
    const existing = db.select().from(managedCts).where(eq(managedCts.ctId, ct)).get();
    const restore = status ? status.restore : undefined;
    const job = status ? status.job : undefined;
    const row = {
      ctId: ct,
      recipe: fields.recipe ?? existing?.recipe ?? UNLISTED,
      state: fields.state ?? existing?.state ?? "unknown",
      freeBytes: fields.freeBytes !== undefined ? fields.freeBytes : (existing?.freeBytes ?? null),
      ...(restore !== undefined && {
        restoreKind: restore?.kind ?? null,
        restoreName: restore?.name ?? null,
        restoreCreated: restore?.created ?? null,
      }),
      ...(job !== undefined && {
        jobKind: job?.kind ?? null,
        jobStatus: job?.status ?? null,
        jobStarted: job?.started ?? null,
        jobFinished: job?.finished ?? null,
        jobMessage: job?.message ?? null,
        jobResolution: job?.resolution ?? null,
      }),
      seenAt: new Date(now()),
    };
    db.insert(managedCts).values(row).onConflictDoUpdate({ target: managedCts.ctId, set: row }).run();
  }

  /**
   * Check every container's image and store the results for the given CTs. A full
   * check also passes `others`, and then CTs that are no longer listed are dropped.
   */
  async function storeChecks(cts: CtLine[], containers: ContainerLine[], only: { ct: number } | { others: OtherLine[] }) {
    const registry = services.registry();
    const results = await Promise.all(
      containers.map(async (c) => ({
        c,
        r: await registry.check(c.image, { repoDigests: c.repo_digests, imageId: c.image_id }),
      })),
    );
    const at = new Date(now());
    db.transaction((tx) => {
      for (const ct of cts) {
        lookedAt.set(ct.ct, at.getTime());
        const row = {
          ctId: ct.ct,
          recipe: ct.recipe,
          state: ct.state,
          freeBytes: ct.free_bytes,
          minFreeGib: ct.min_free_gib,
          restoreMethod: ct.restore_method,
          quiesce: ct.quiesce,
          restoreKind: ct.restore?.kind ?? null,
          restoreName: ct.restore?.name ?? null,
          restoreCreated: ct.restore?.created ?? null,
          seenAt: at,
        };
        tx.insert(managedCts).values(row).onConflictDoUpdate({ target: managedCts.ctId, set: row }).run();
      }
      if ("others" in only) {
        // CTs removed from cts.conf drop out of the managed list. A job of
        // theirs stays, so its result doesn't vanish from the CT's page.
        const rest = notInArray(managedCts.ctId, cts.map((c) => c.ct));
        tx.delete(managedCts).where(and(rest, isNull(managedCts.jobKind))).run();
        tx.update(managedCts)
          .set({ recipe: UNLISTED, restoreKind: null, restoreName: null, restoreCreated: null })
          .where(rest)
          .run();
        for (const o of only.others) {
          const row = {
            ctId: o.ct,
            recipe: UNLISTED,
            state: o.state,
            restoreKind: o.restore?.kind ?? null,
            restoreName: o.restore?.name ?? null,
            restoreCreated: o.restore?.created ?? null,
            seenAt: at,
          };
          tx.insert(managedCts).values(row).onConflictDoUpdate({ target: managedCts.ctId, set: row }).run();
        }
        tx.delete(imageChecks).run();
      } else {
        tx.delete(imageChecks).where(eq(imageChecks.ctId, only.ct)).run();
      }
      for (const { c, r } of results) {
        tx.insert(imageChecks)
          .values({
            ctId: c.ct,
            container: c.name,
            image: c.image,
            imageId: c.image_id,
            containerState: c.state,
            health: c.health,
            status: r.status,
            remoteDigest: r.remoteDigest,
            reason: r.reason,
            checkedAt: at,
          })
          .run();
      }
    });
    return results;
  }

  /** Ask the host which atlas-ctl it has. Never rejects: what goes wrong is part of the answer. */
  async function checkAtlasCtl(): Promise<AtlasCtlView> {
    const ctl = services.atlasCtl;
    if (ctl instanceof NotConfiguredError) return atlasCtlView();
    const mine = ++ctlChecks;
    ctlAskedAt = now();
    let next: Pick<typeof ctlView, "state" | "reason">;
    let problem: SetupFacts["ctlProblem"] = null;
    try {
      next = { state: (await ctl.version()) === opts.atlasCtlSha256 ? "current" : "outdated", reason: null };
    } catch (err) {
      next = { state: "unreachable", reason: (err as Error).message };
      problem = err instanceof AtlasCtlError ? err.problem : null;
    }
    // An older answer can arrive last, from before the script was replaced.
    if (mine === ctlChecks) {
      ctlView = { ...ctlView, ...next, checkedAt: now() };
      ctlProblem = problem;
    }
    return atlasCtlView();
  }

  function atlasCtlView(): AtlasCtlView {
    const ctl = services.atlasCtl;
    return ctl instanceof NotConfiguredError ? { state: "not-set-up", reason: ctl.message, checkedAt: null, pairedAt: null } : ctlView;
  }

  /** The setup script has just replaced atlas-ctl, and may have added permissions. */
  function paired() {
    privileges = null;
    vmDisks.clear();
    ctlView = { ...ctlView, pairedAt: now() };
    void checkAtlasCtl();
  }

  /** What's in cts.conf and runs there. Remembers why that failed, because nobody watches a scheduled check. */
  async function inventory() {
    try {
      const inv = await need(services.atlasCtl).inventory();
      inventoryError = null;
      return inv;
    } catch (err) {
      if (err instanceof AtlasCtlError) inventoryError = { message: err.message, config: err.kind === "config" };
      throw err;
    }
  }

  /** Check now: inventory over SSH, then the registry for every image. One run at a time. */
  function check(): Promise<Overview> {
    if (!checking) {
      checking = (async () => {
        const [inv] = await Promise.all([inventory(), checkAtlasCtl()]);
        const results = await storeChecks(inv.cts, inv.containers, { others: inv.others });
        // Inventory lists open restore points but not the job behind them. The
        // user has to decide about those, so find out how the job ended.
        const open = [...inv.cts, ...inv.others].filter((c) => c.restore);
        await Promise.all(open.map((c) => jobStatus(c.ct).catch(() => undefined)));
        const updates = results.filter((x) => x.r.status === "update").length;
        const unknown = results.filter((x) => x.r.status === "unknown").length;
        const parts = [`${updates} update${updates === 1 ? "" : "s"} available`];
        if (unknown) parts.push(`${unknown} couldn't be checked`);
        logEvent(0, "check", `Checked ${inv.cts.length} CTs: ${parts.join(", ")}.`);
        // This is the check's own answer, so it's over for whoever reads it.
        return { ...(await overview()), checking: false };
      })().finally(() => {
        checking = null;
      });
    }
    return checking;
  }

  const lastCheckAt = () =>
    db.select().from(events).where(eq(events.kind, "check")).orderBy(desc(events.at)).limit(1).get()?.at.getTime() ?? null;

  /**
   * The check Atlas runs by itself: the same as Check now, when the host is paired and the last check is at
   * least `everyMs` old. True when it ran.
   */
  async function autoCheck(everyMs: number): Promise<boolean> {
    if (services.atlasCtl instanceof NotConfiguredError) return false;
    const last = lastCheckAt();
    if (last !== null && now() - last < everyMs) return false;
    await check();
    return true;
  }

  /** Re-check one CT after a job changed its images. */
  async function refreshCt(ct: number) {
    const inv = await inventory();
    await storeChecks(
      inv.cts.filter((c) => c.ct === ct),
      inv.containers.filter((c) => c.ct === ct),
      { ct },
    );
  }

  /**
   * Look at a CT's apps again once they had time to come up, and again while one is still starting or not
   * running: at 30 seconds, 90 seconds and 3 minutes, then for about half an hour. `onlyIfDue` is for what the overview notices by itself, so a
   * host that doesn't answer isn't asked again with every poll.
   */
  function followUp(ct: number, onlyIfDue = false) {
    if (following.has(ct) || services.atlasCtl instanceof NotConfiguredError) return;
    if (onlyIfDue && now() - (followed.get(ct) ?? 0) < FOLLOW_AGAIN_MS) return;
    following.add(ct);
    followed.set(ct, now());
    const look = (step: number) => {
      const timer = setTimeout(
        () =>
          inBackground(
            refreshCt(ct).then(
              () => {
                if (step + 1 < FOLLOW_UP_MS.length && settling(ct)) look(step + 1);
                else following.delete(ct);
              },
              (err) => {
                following.delete(ct);
                throw err;
              },
            ),
          ),
        opts.recheckAfterPowerMs ?? FOLLOW_UP_MS[step],
      );
      timer.unref?.();
    };
    look(0);
  }

  /** Not all of its Docker containers are up yet, as far as the last look says. */
  function settling(ct: number): boolean {
    const mine = db.select().from(imageChecks).where(eq(imageChecks.ctId, ct)).all();
    return !mine.length || mine.some((c) => c.health === "starting" || c.containerState !== "running");
  }

  function inBackground(p: Promise<unknown>) {
    const tracked = p
      .catch((err: Error) => console.error(`background refresh failed: ${err.message}`))
      .finally(() => background.delete(tracked));
    background.add(tracked);
  }

  /** atlas-ctl status for one CT; records it, and logs a finished job's result once. */
  async function jobStatus(ct: number): Promise<CtStatus> {
    const status = await need(services.atlasCtl).status(ct);
    const before = db.select().from(managedCts).where(eq(managedCts.ctId, ct)).get();
    saveCt(ct, {}, status);
    const job = status.job;
    if (job && DONE.has(job.status) && job.started !== null && before?.jobLoggedStarted !== job.started) {
      db.update(managedCts).set({ jobLoggedStarted: job.started }).where(eq(managedCts.ctId, ct)).run();
      logEvent(ct, job.kind, resultMessage(job));
      if (job.kind === "apt") {
        // An upgrade of Docker restarts the apps, and nobody waited for them.
        if (isManaged(ct) && !["listed", "up-to-date", "error"].includes(job.status)) followUp(ct);
      } else if (isManaged(ct) && job.status !== "up-to-date" && job.status !== "error") {
        // An update waited for its apps, healthy or not. A rollback only started the CT, so its apps need a moment.
        if (job.kind === "rollback" || job.status === "rolled-back") followUp(ct);
        else inBackground(refreshCt(ct));
      }
    }
    return status;
  }

  /**
   * Read the jobs again when Atlas starts. An update of Atlas's own CT ends
   * while Atlas is down, and a rollback of it puts an older database back,
   * which is behind on every CT. One at a time, to go easy on sshd.
   */
  async function syncJobs() {
    if (services.atlasCtl instanceof NotConfiguredError) return;
    for (const { ctId } of db.select({ ctId: managedCts.ctId }).from(managedCts).all()) {
      try {
        await jobStatus(ctId);
      } catch (err) {
        // The host is away, so the rest would only time out too.
        if (err instanceof AtlasCtlError && err.kind === "transport") throw err;
      }
    }
  }

  async function ips(ids: number[]): Promise<Map<number, string | null>> {
    const px = services.proxmox;
    const out = new Map<number, string | null>();
    await Promise.all(
      ids.map(async (id) => {
        const cached = ipCache.get(id);
        if (cached && now() - cached.at < IP_TTL_MS) return out.set(id, cached.ip);
        if (px instanceof NotConfiguredError) return out.set(id, null);
        try {
          const ip = await px.ctIp(id);
          ipCache.set(id, { ip, at: now() });
          out.set(id, ip);
        } catch {
          out.set(id, null);
        }
      }),
    );
    return out;
  }

  /** Ask one VM's guest agent how full its filesystems are. One question at a time. */
  function readVmDisks(px: ProxmoxClient, id: number): Promise<void> {
    const running = vmReads.get(id);
    if (running) return running;
    const read = (async () => {
      let usage: VmUsage = "live";
      let filesystems: VmFilesystem[] = [];
      try {
        filesystems = await px.vmFilesystems(id);
        // Agents before 3.0 list filesystems without their sizes.
        if (!filesystems.length) usage = "no-agent";
      } catch (err) {
        usage = err instanceof ProxmoxError && err.status === 403 ? "no-permission" : "no-agent";
      }
      vmDisks.set(id, { usage, filesystems, at: now() });
    })().finally(() => vmReads.delete(id));
    vmReads.set(id, read);
    return read;
  }

  async function vmViews(px: ProxmoxClient, vms: VmSummary[]): Promise<VmView[]> {
    const on = vms.filter((v) => v.status === "running").map((v) => v.vmid);
    // What a VM said before it was stopped or deleted is out of date when it's back.
    for (const id of vmDisks.keys()) if (!on.includes(id)) vmDisks.delete(id);
    const reads = on
      .filter((id) => now() - (vmDisks.get(id)?.at ?? Number.NEGATIVE_INFINITY) >= VM_DISKS_TTL_MS)
      .map((id) => readVmDisks(px, id));
    if (reads.length) await Promise.race([Promise.all(reads), Bun.sleep(opts.vmDisksWaitMs ?? VM_DISKS_WAIT_MS)]);
    return vms.map((v) => {
      const known = vmDisks.get(v.vmid);
      return {
        id: v.vmid,
        name: v.name,
        status: v.status,
        cpu: v.cpu,
        cpus: v.cpus,
        mem: v.mem,
        maxmem: v.maxmem,
        uptime: v.uptime,
        maxdisk: v.maxdisk,
        usage: v.status === "running" ? (known?.usage ?? "waiting") : "stopped",
        filesystems: v.status === "running" ? (known?.filesystems ?? []) : [],
        job: null,
      };
    });
  }

  /** What the token may do. Null when Proxmox doesn't say, which another part of the overview explains. */
  async function tokenPrivileges(px: ProxmoxClient): Promise<ReadonlySet<string> | null> {
    if (privileges && now() - privileges.at < PRIVILEGES_TTL_MS) return privileges.has;
    try {
      privileges = { has: await px.privileges(), at: now() };
      return privileges.has;
    } catch {
      return null;
    }
  }

  /** Whether a CT or VM that runs was booted after `at`, in ms. Proxmox can't tell when a VM was rebooted from the inside. */
  const bootedAfter = (guest: { status: string | null; uptime: number | null }, at: number) =>
    guest.status === "running" && guest.uptime !== null && now() - guest.uptime * 1000 > at;

  /**
   * A guest's last job, without "needs a reboot" once that's out of date. atlas-ctl only looked when the job ended.
   * One that's off boots anyway when it's started, and the notice shouldn't come back when a rebooted guest is stopped.
   */
  function currentJob(job: Job | null, guest: { status: string | null; uptime: number | null }): Job | null {
    if (job?.kind !== "apt" || job.finished === null || !NEEDS_REBOOT.test(job.message)) return job;
    if (guest.status !== "stopped" && !bootedAfter(guest, job.finished * 1000)) return job;
    return { ...job, message: job.message.replace(NEEDS_REBOOT, "") };
  }

  const record = (ct: number) => db.select().from(managedCts).where(eq(managedCts.ctId, ct)).get();
  /** In cts.conf at the last check, so Atlas can update it. */
  const isManaged = (ct: number) => (record(ct)?.recipe ?? UNLISTED) !== UNLISTED;

  function knownCts() {
    const checks = db.select().from(imageChecks).all();
    const lastCheck = lastCheckAt();
    const map = new Map<number, Known>();
    for (const r of db.select().from(managedCts).all()) {
      const mine = checks.filter((c) => c.ctId === r.ctId);
      const images = mine
        .map((c) => ({
          container: c.container,
          image: c.image,
          imageId: c.imageId,
          state: c.containerState,
          health: c.health,
          status: c.status as CheckStatus,
          remoteDigest: c.remoteDigest,
          reason: c.reason,
        }))
        .sort((a, b) => a.container.localeCompare(b.container));
      map.set(r.ctId, {
        managed:
          r.recipe === UNLISTED
            ? null
            : {
                recipe: r.recipe,
                freeBytes: r.freeBytes,
                minFreeGib: r.minFreeGib,
                restoreMethod: r.restoreMethod === "snapshot" || r.restoreMethod === "vzdump" ? r.restoreMethod : null,
                quiesce: r.quiesce,
                images,
                // Without a Docker container there's no row to tell. The last check of the host looked at it at the latest.
                checkedAt: mine.length ? Math.max(...mine.map((c) => c.checkedAt.getTime())) : (lookedAt.get(r.ctId) ?? lastCheck),
                updates: images.filter((i) => i.status === "update").length,
              },
        restore:
          r.restoreKind === "snapshot" || r.restoreKind === "vzdump"
            ? { kind: r.restoreKind, name: r.restoreName ?? "", created: r.restoreCreated }
            : null,
        job: isJobKind(r.jobKind)
          ? {
              kind: r.jobKind,
              status: r.jobStatus ?? "unknown",
              started: r.jobStarted,
              finished: r.jobFinished,
              message: r.jobMessage ?? "",
              resolution: r.jobResolution === "kept" || r.jobResolution === "rolled-back" ? r.jobResolution : null,
            }
          : null,
      });
    }
    return map;
  }

  async function overview(): Promise<Overview> {
    const px = services.proxmox;
    let proxmoxError: string | null = px instanceof NotConfiguredError ? px.message : null;
    let list: Awaited<ReturnType<ProxmoxClient["listCts"]>> = [];
    let host: Overview["host"] = null;
    let storage: StorageStatus | null = null;
    let vms: VmView[] = [];
    let vmsError: string | null = null;
    let problem: SetupFacts["proxmox"]["problem"] = null;
    let mayDo: ReadonlySet<string> | null = null;
    let storages: SetupFacts["storage"]["others"] = null;
    if (!(px instanceof NotConfiguredError)) {
      const asked = tokenPrivileges(px);
      try {
        const [cts, node, pool, guests] = await Promise.all([
          px.listCts(),
          px.nodeStatus(),
          px.storageStatus(services.storage).catch(() => null),
          px
            .listVms()
            .then((found) => vmViews(px, found))
            .catch((err: Error) => {
              vmsError = err.message;
              return [];
            }),
        ]);
        list = cts;
        storage = pool;
        vms = guests;
        host = {
          ...node,
          storage: pool ? { name: pool.storage, used: pool.used, total: pool.total } : null,
        };
        // To say which ones there are, when the one to show isn't.
        if (!pool) storages = await px.storages().catch(() => null);
      } catch (err) {
        proxmoxError = (err as Error).message;
        if (err instanceof ProxmoxError) problem = err.status === 401 ? "token" : err.status === 403 ? "forbidden" : err.problem;
      }
      mayDo = await asked;
    }
    const known = knownCts();
    // A CT that Proxmox doesn't list still shows when Atlas manages it, or when
    // it has something to roll back: a failed shrink can leave only the backup.
    // An apt job alone doesn't count: that can be a VM's.
    const extra = [...known].filter(([, k]) => k.managed || k.restore || (active(k.job?.status) && k.job?.kind !== "apt")).map(([id]) => id);
    const ids = [...new Set([...list.map((c) => c.vmid), ...extra])].sort((a, b) => a - b);
    const ipMap = await ips(ids);
    const cts: CtView[] = ids.map((id) => {
      const p = list.find((c) => c.vmid === id);
      const k = known.get(id) ?? UNKNOWN;
      // A CT that booted after the last look at its apps, also when it was restarted in Proxmox: look again.
      const checkedAt = k.managed?.checkedAt ?? null;
      const sinceBoot = checkedAt === null || !p || !bootedAfter(p, checkedAt);
      if (!sinceBoot && !active(k.job?.status)) followUp(id, true);
      return {
        id,
        name: p?.name ?? "",
        ip: ipMap.get(id) ?? null,
        status: p?.status ?? null,
        cpu: p?.cpu ?? null,
        cpus: p?.cpus ?? null,
        mem: p?.mem ?? null,
        maxmem: p?.maxmem ?? null,
        disk: p?.disk ?? null,
        maxdisk: p?.maxdisk ?? null,
        uptime: p?.uptime ?? null,
        self: id === services.power.selfCt,
        outageWarning: outageWarning(services.power, id),
        ...k,
        job: p ? currentJob(k.job, p) : k.job,
        managed: k.managed && { ...k.managed, checkedSinceBoot: sinceBoot },
      };
    });
    // The host may be back, or the script replaced by hand. So the warning doesn't stay until the next check.
    if ((ctlView.state === "unreachable" || ctlView.state === "outdated") && now() - ctlAskedAt >= CTL_RETRY_MS) inBackground(checkAtlasCtl());
    const ctl = services.atlasCtl;
    const lastCheck = lastCheckAt();
    return {
      version: opts.version ?? "dev",
      host,
      cts,
      vms: vms.map((v) => ({ ...v, job: currentJob(known.get(v.id)?.job ?? null, v) })),
      // Nothing could be read then, for the reason in proxmoxError.
      vmsError: proxmoxError ? null : vmsError,
      disk: diskReport({ cts: list, vms, storage }, services.disk),
      proxmoxError,
      proxmoxSetUp: !(px instanceof NotConfiguredError),
      dockerUpdatesEnabled: !(services.atlasCtl instanceof NotConfiguredError),
      atlasCtl: atlasCtlView(),
      setup: setupItems({
        config: opts.setup ?? NO_CONFIG,
        proxmox: { setUp: !(px instanceof NotConfiguredError), error: proxmoxError, problem, version: host?.pveVersion ?? null },
        privileges: mayDo,
        storage: { name: services.storage, active: storage?.active ?? null, others: storages },
        atlasCtl: atlasCtlView(),
        ctlProblem: ctl instanceof NotConfiguredError ? (ctl.broken ? "broken" : null) : ctlProblem,
        inventoryError,
        lastCheck,
        selfCt: services.power.selfCt,
        cts,
        vms,
      }),
      lastCheck,
      checking: checking !== null,
      events: recentEvents(20),
    };
  }

  /**
   * Look at the setup again after someone fixed something. Runs a whole check when a part of it only that
   * can settle isn't fine, such as a mistake in cts.conf.
   */
  async function recheckSetup(): Promise<Overview> {
    privileges = null;
    vmDisks.clear();
    if (services.atlasCtl instanceof NotConfiguredError) return overview();
    const before = await overview();
    if (!before.setup.some((i) => FROM_CHECK.has(i.id) && i.state !== "ok")) await checkAtlasCtl();
    else {
      try {
        return await check();
      } catch (err) {
        // What's wrong with the host is in the answer.
        if (!(err instanceof AtlasCtlError)) throw err;
      }
    }
    return overview();
  }

  /** One CT, with fresh atlas-ctl status when atlas-ctl has anything on it. */
  async function ctDetail(ct: number): Promise<CtDetail | null> {
    if (record(ct) && !(services.atlasCtl instanceof NotConfiguredError)) {
      try {
        await jobStatus(ct);
      } catch {
        // Show what's stored; the UI's job panel reports live errors.
      }
    }
    const all = await overview();
    const view = all.cts.find((c) => c.id === ct);
    if (!view) return null;
    return { ct: view, events: recentEvents(50, ct), proxmoxError: all.proxmoxError };
  }

  async function startUpdate(ct: number) {
    const started = await need(services.atlasCtl).update(ct);
    logEvent(ct, "update", "Update started.");
    await jobStatus(ct).catch(() => undefined);
    return started;
  }

  async function shrinkPlan(ct: number): Promise<ShrinkPlan> {
    checkShrinkGuard(services.power, ct, true); // looking is fine for a critical CT
    return need(services.atlasCtl).shrinkPlan(ct);
  }

  /** Works for any CT but Atlas's own, also one that isn't in cts.conf. */
  async function startShrink(ct: number, gib: number, confirmOutage: boolean) {
    checkShrinkGuard(services.power, ct, confirmOutage);
    const started = await need(services.atlasCtl).shrink(ct, gib);
    logEvent(ct, "shrink", `Shrink to ${gib} GiB started.`);
    // So a CT that isn't in cts.conf has a record, even if the status can't be read now.
    const at = Math.floor(now() / 1000);
    saveCt(ct, {}, {
      ct,
      job: { kind: "shrink", status: "queued", started: at, finished: null, message: "", resolution: null },
      restore: null,
    });
    await jobStatus(ct).catch(() => undefined);
    return started;
  }

  /** Whether apt there can go through sudo, or why it can't run at all. */
  const aptPlan = async (id: number): Promise<AptPlan> => need(services.atlasCtl).aptPlan(id);

  /** Run apt in any CT or VM that runs, also in Atlas's own CT: the job runs on the host. */
  async function startApt(id: number, mode: AptMode, sudo: boolean) {
    const started = await need(services.atlasCtl).apt(id, mode, sudo);
    logEvent(id, "apt", `${APT_STARTED[mode]} started${sudo ? " with sudo" : ""}.`);
    // So a guest that isn't in cts.conf has a record, even if the status can't be read now.
    saveCt(id, {}, {
      ct: id,
      job: { kind: "apt", status: "queued", started: Math.floor(now() / 1000), finished: null, message: "", resolution: null },
      restore: null,
    });
    await jobStatus(id).catch(() => undefined);
    return started;
  }

  /**
   * Run apt in several at once. One that's refused doesn't stop the others. Atlas's own CT goes last:
   * an upgrade there can restart Atlas, and then nobody would start the rest.
   */
  async function startApts(choices: AptChoice[]): Promise<{ id: number; error: unknown }[]> {
    need(services.atlasCtl);
    const start = ({ id, mode, sudo }: AptChoice) =>
      startApt(id, mode, sudo).then(
        () => ({ id, error: null }),
        (error: unknown) => ({ id, error }),
      );
    const own = choices.filter((c) => c.id === services.power.selfCt);
    const results = await Promise.all(choices.filter((c) => !own.includes(c)).map(start));
    for (const c of own) results.push(await start(c));
    return results;
  }

  async function rollback(ct: number) {
    const started = await need(services.atlasCtl).rollback(ct);
    logEvent(ct, "rollback", "Rollback started.");
    await jobStatus(ct).catch(() => undefined);
    return started;
  }

  async function finalize(ct: number) {
    const { jobKind: kind, jobStatus: status } = record(ct) ?? {};
    await need(services.atlasCtl).finalize(ct);
    // After a job that didn't end well, nothing was kept but the state it left.
    logEvent(ct, "finalize", KEPT[status === "healthy" && isJobKind(kind) ? kind : "rollback"]);
    await jobStatus(ct).catch(() => undefined);
  }

  async function power(ct: number, action: PowerAction, confirmOutage: boolean): Promise<string> {
    const upid = await need(services.proxmox).power(ct, action, { confirmOutage });
    logEvent(ct, "power", `${POWER_NAME[action]} requested.`);
    powerTasks.set(upid, { ct, action });
    follow(upid, 0);
    return upid;
  }

  /** Asks about a power task until it ends, so its result is logged and followed up even when no browser asks. */
  function follow(upid: string, tries: number) {
    const timer = setTimeout(() => {
      if (!powerTasks.has(upid)) return;
      task(upid).then(
        (s) => s.status !== "stopped" && tries < FOLLOW_POWER_TRIES && follow(upid, tries + 1),
        () => tries < FOLLOW_POWER_TRIES && follow(upid, tries + 1),
      );
    }, opts.followPowerMs ?? 2000);
    timer.unref?.();
  }

  /** How a task is doing. The first time a power task is seen to have ended, that's logged or followed up. */
  async function task(upid: string): Promise<TaskStatus> {
    const status = await need(services.proxmox).taskStatus(upid);
    const started = powerTasks.get(upid);
    if (started && status.status === "stopped") {
      powerTasks.delete(upid);
      const { ct, action } = started;
      if (!status.ok) {
        logEvent(ct, "power", `${POWER_NAME[action]} failed: ${status.exitstatus ?? "the task failed"}.`);
      } else if ((action === "start" || action === "reboot") && isManaged(ct)) {
        // Its apps need a moment to come up. Then look at them, so nobody has to press Check now.
        followUp(ct);
      }
    }
    return status;
  }

  /** Past CPU and memory use of a CT or, with `qemu`, a VM, or of the host for null. Proxmox keeps it; Atlas stores none. */
  async function history(id: number | null, range: HistoryRange, kind: "lxc" | "qemu" = "lxc"): Promise<History> {
    return { points: await need(services.proxmox).history(id, range, kind) };
  }

  return {
    overview,
    history,
    check,
    lastCheckAt,
    autoCheck,
    ctDetail,
    jobStatus,
    checkAtlasCtl,
    paired,
    recheckSetup,
    syncJobs: () => inBackground(syncJobs()),
    log: (ct: number) => need(services.atlasCtl).log(ct),
    startUpdate,
    shrinkPlan,
    aptPlan,
    startShrink,
    startApt,
    startApts,
    rollback,
    finalize,
    power,
    task,
    events: (limit: number, ct?: number) => recentEvents(limit, ct),
    isManaged,
    /** Whether atlas-ctl has, or had, anything on the CT: it's managed, or a shrink of it or apt in it ran. Also for VMs. */
    isKnown: (ct: number) => record(ct) !== undefined,
    /** For tests: wait for background refreshes. */
    idle: () => Promise.all([...background]),
  };
}

export type Ops = ReturnType<typeof createOps>;
