import { describe, expect, test } from "bun:test";
import type { CtView, Job, ShrinkPlan } from "../../../server/src/api-types";
import { withJob } from "./api";
import { ago, bytes, duration, percent, shortDigest, shortImage } from "./format";
import { checkSize, defaultSize, fullAfter } from "./shrink";
import { sortByAttention } from "./guest-list";
import { blockedReason, canOfferApt, canOfferShrink, canOfferUpdate, ctStatus, ctSummary, decision, isProblem, jobStatus, needsAttention, recheckPending, rolledBack, selfJob, stillChecking, undoneJob, updateLists, vmName } from "./status";
import { aptChoice, aptCommand, commonMode } from "./apt";
import { jobSteps, type StepState } from "./steps";

const GiB = 1024 ** 3;
const job = (status: string, kind: Job["kind"] = "update"): Job => ({
  kind,
  status,
  started: 1,
  finished: null,
  message: "",
  resolution: null,
});
const restore = { kind: "snapshot" as const, name: "atlas_1", created: 1 };

type Managed = NonNullable<CtView["managed"]> & Pick<CtView, "job" | "restore">;

/** Null for a CT that isn't in cts.conf. Its job and restore point go in `over` then. */
function ct(what: Partial<Managed> | null, over: Partial<CtView> = {}): CtView {
  const { job = null, restore = null, ...managed } = what ?? {};
  return {
    id: 207,
    name: "gitea",
    ip: null,
    status: "running",
    cpu: 0,
    cpus: 1,
    mem: 1,
    maxmem: 2,
    disk: 1,
    maxdisk: 2,
    uptime: 1,
    self: false,
    outageWarning: null,
    job,
    restore,
    managed: what && {
      recipe: "compose",
      freeBytes: 5 * GiB,
      minFreeGib: 2,
      restoreMethod: "snapshot",
      quiesce: false,
      updates: 0,
      images: [
        {
          container: "gitea",
          image: "gitea:1",
          imageId: "sha256:a",
          state: "running",
          health: null,
          status: "up-to-date",
          remoteDigest: null,
          reason: null,
        },
      ],
      ...managed,
    },
    ...over,
  };
}

describe("format", () => {
  test("sizes, percentages and digests", () => {
    expect([bytes(0), bytes(48 * 1024 ** 2), bytes(1.42 * GiB), bytes(62 * GiB)]).toEqual([
      "0 B",
      "48 MiB",
      "1.4 GiB",
      "62 GiB",
    ]);
    expect(percent(1, 4)).toBe(25);
    expect(percent(1, 0)).toBeNull();
    expect(percent(null, 4)).toBeNull();
    expect(shortDigest(`sha256:${"ab".repeat(32)}`)).toBe("abababababab");
    expect(shortImage("valkey/valkey:9@sha256:4186")).toBe("valkey/valkey:9");
  });

  test("times", () => {
    const now = 1e12;
    expect(ago(now + 5000, now)).toBe("just now"); // server clock slightly ahead
    expect(ago(now - 59 * 60_000, now)).toBe("59 min ago");
    expect(ago(now - 47 * 3_600_000, now)).toBe("47 h ago");
    expect(ago(now - 72 * 3_600_000, now)).toBe("3 d ago");
    expect([duration(7), duration(65), duration(3 * 3600), duration(530_000)]).toEqual(["7s", "1m 5s", "3h 0m", "6d 3h"]);
  });
});

const image = ct({}).managed!.images[0]!;
/** A second Docker container in the same CT, which runs. */
const other = { ...image, container: "db" };

describe("CT status", () => {
  test.each([
    ["This app", ct(null, { self: true })],
    ["Update available", ct({ updates: 1 }, { self: true })],
    ["Updating", ct({ job: job("running") }, { self: true })],
    ["Not managed", ct(null)],
    ["Up to date", ct({})],
    ["No containers seen", ct({ images: [] })],
    ["Update available", ct({ updates: 1 })],
    ["2 updates", ct({ updates: 2 })],
    ["Update blocked", ct({ updates: 1, freeBytes: GiB })],
    ["Updating", ct({ updates: 1, job: job("queued") })],
    ["Rolling back", ct({ restore, job: job("running", "rollback") })],
    ["Keep or roll back", ct({ restore, job: job("healthy") })],
    ["Update failed", ct({ restore, job: job("failed") })],
    ["Rollback failed", ct({ restore, job: job("rollback-failed", "rollback") })],
    ["Restore point open", ct({ restore })],
    ["Shrinking disk", ct({ updates: 1, job: job("running", "shrink") })],
    ["Shrink failed", ct({ restore, job: job("failed", "shrink") })],
    // A CT that isn't in cts.conf has a job and a restore point after a shrink.
    ["Shrinking disk", ct(null, { job: job("queued", "shrink") })],
    ["Keep or roll back", ct(null, { restore, job: job("healthy", "shrink") })],
    ["Not managed", ct(null, { job: job("healthy", "shrink") })],
    ["App unhealthy", ct({ updates: 1, images: [{ ...image, health: "unhealthy" }] })],
    // A health check that passed right after the update doesn't hide what the last check saw.
    ["App unhealthy", ct({ restore, job: job("healthy"), images: [{ ...image, health: "unhealthy" }] })],
    ["App not running", ct({ updates: 1, images: [{ ...image, state: "restarting" }] })],
    ["App not running", ct({ images: [{ ...image, state: "dead" }] })],
    // One that exited may be a one-time job: a warning, and only when nothing else is to say. A CT that's off says nothing.
    ["App stopped", ct({ images: [other, { ...image, state: "exited", health: "unhealthy" }] })],
    ["Update available", ct({ updates: 1, images: [other, { ...image, state: "exited" }] })],
    // When nothing runs, the app is down.
    ["App not running", ct({ updates: 1, images: [{ ...image, state: "exited" }] })],
    // Proxmox can't say whether the CT runs. What the last check saw still counts.
    ["App not running", ct({ images: [{ ...image, state: "restarting" }] }, { status: null })],
    ["App unhealthy", ct(null, { restore, job: job("healthy", "shrink"), managed: { ...ct({ images: [{ ...image, health: "unhealthy" }] }).managed! } })],
    ["Critical and off", ct({}, { status: "stopped", outageWarning: "CT 201 is marked as critical." })],
    // A CT that's off says so, and not what the last check saw.
    ["App is off", ct({ images: [{ ...image, health: "unhealthy" }] }, { status: "stopped" })],
    // An open restore point doesn't hide a critical CT that's off.
    ["Critical and off", ct({ restore, job: job("healthy") }, { status: "stopped", outageWarning: "CT 201 is marked as critical." })],
  ])("%s", (text, view) => {
    expect(ctStatus(view).text).toBe(text);
  });

  test("before there was a check, no CT is called not managed", () => {
    expect(ctStatus(ct(null), "unpaired").text).toBe("Updates not set up");
    expect(ctStatus(ct(null), "unchecked").text).toBe("Not checked yet");
    expect(ctStatus(ct(null, { self: true }), "unchecked").text).toBe("This app");
    expect(ctStatus(ct({ updates: 1 }), "unchecked").text).toBe("Update available");
  });

  test("an update is blocked by low disk or a stopped CT, not by missing numbers", () => {
    expect(blockedReason(ct({ freeBytes: 1.4 * GiB }))).toBe(
      "Only 1.4 GiB free inside the container; an update needs 2 GiB. Free up space or make its disk larger in Proxmox, then press Check now.",
    );
    expect(blockedReason(ct({}, { status: "stopped" }))).toContain("Start it first");
    expect(blockedReason(ct({ freeBytes: null }, { status: null }))).toBeNull();
  });

  test("no Update button while a job runs or a restore point is open", () => {
    expect(canOfferUpdate(ct({ updates: 1 }))).toBe(true);
    expect(canOfferUpdate(ct({ updates: 1, job: job("running") }))).toBe(false);
    expect(canOfferUpdate(ct({ updates: 1, restore }))).toBe(false);
    expect(canOfferUpdate(ct({ updates: 0 }))).toBe(false);
  });

  test("a leftover restore point after a rollback can only be deleted", () => {
    expect(decision(ct({ restore, job: job("rolled-back", "rollback") }))).toMatchObject({
      rollback: false,
      keepLabel: "Delete restore point",
    });
    expect(decision(ct({ restore, job: job("running") }))).toBeNull();
    expect(decision(ct({}))).toBeNull();
  });
});

describe("shrink", () => {
  const GIB = 1024 ** 3;
  const plan: ShrinkPlan = {
    size: 32 * GIB, used: 11 * GIB, minGib: 15, maxGib: 31, storage: "local-lvm",
    archive: { storage: "local", free: 60 * GIB, need: 13 * GIB }, bindMounts: [], blocked: null,
  };

  test.each([
    ["15", { gib: 15 }],
    [" 31 ", { gib: 31 }],
    ["14", { problem: "Too small. It needs at least 15 GiB." }],
    ["32", { problem: "Too large. It can be at most 31 GiB." }],
    ["", { problem: "Enter a whole number of GiB." }],
    ["16.5", { problem: "Enter a whole number of GiB." }],
    ["1e3", { problem: "Enter a whole number of GiB." }],
    ["-16", { problem: "Enter a whole number of GiB." }],
  ])("size %j", (text, result) => {
    expect(checkSize(text, plan)).toEqual(result);
  });

  test("no size is right when the plan has none", () => {
    for (const p of [{ ...plan, minGib: null }, { ...plan, maxGib: null }, { ...plan, minGib: 8, maxGib: 7 }]) {
      expect(checkSize("8", p)).toEqual({ problem: "This disk can't get smaller." });
    }
  });

  test("how full the new disk would be is rounded up", () => {
    expect(fullAfter(plan, 15)).toBe(74);
    expect(fullAfter({ ...plan, used: null }, 15)).toBeNull();
  });

  test("the size it starts with leaves room, inside what atlas-ctl takes", () => {
    const start = defaultSize(plan)!;
    expect(fullAfter(plan, start)).toBeLessThanOrEqual(60);
    expect(start).toBeGreaterThan(plan.minGib!);
    expect(defaultSize({ ...plan, maxGib: plan.minGib })).toBe(plan.minGib);
    expect(defaultSize({ ...plan, used: null })).toBe(plan.minGib);
  });

  test("offered for every CT but Atlas's own, unless something else has to end first", () => {
    expect(canOfferShrink(ct(null), true)).toBe(true);
    expect(canOfferShrink(ct({}, { status: "stopped" }), true)).toBe(true);
    for (const view of [ct({}, { self: true }), ct({}, { status: null }), ct({ restore }), ct({ job: job("running") })]) {
      expect(canOfferShrink(view, true)).toBe(false);
    }
    expect(canOfferShrink(ct(null), false)).toBe(false); // no atlas-ctl
  });

  test("the decision afterwards is about the disk, not about an update", () => {
    const after = (status: string, over: Partial<CtView> = {}) => decision(ct(null, { restore, job: job(status, "shrink"), ...over }));
    expect(after("healthy")).toMatchObject({ keepLabel: "Keep smaller disk", rollback: true });
    expect(after("healthy")!.next).toContain("Keeping it deletes the backup");
    expect(after("healthy", { status: "stopped" })!.next).toContain("Start it and try the app");
    expect(after("failed")).toMatchObject({ tone: "bad", text: "didn't come back cleanly on the smaller disk." });
    expect(after("interrupted")!.text).toBe("had its shrink interrupted.");
  });

  test("an older Atlas has the job and the restore point in `managed`", () => {
    const now = ct({ restore, job: job("healthy") });
    const { job: j, restore: r, ...rest } = now;
    expect(withJob({ ...rest, managed: { ...rest.managed!, ...{ job: j, restore: r } } })).toMatchObject({ job: j, restore: r });
    expect(withJob({ ...rest, managed: null })).toMatchObject({ job: null, restore: null });
    expect(withJob(now)).toEqual(now);
  });
});

describe("apt", () => {
  test("offered for a CT or a VM that runs, unless something else has to end first", () => {
    expect(canOfferApt(ct(null), true)).toBe(true);
    expect(canOfferApt(ct({}, { self: true }), true)).toBe(true);
    expect(canOfferApt({ status: "running", job: job("upgraded", "apt") }, true)).toBe(true);
    expect(canOfferApt(ct({}), false)).toBe(false);
    expect(canOfferApt(ct({ restore }), true)).toBe(false);
    for (const status of ["stopped", null]) expect(canOfferApt(ct({}, { status }), true)).toBe(false);
    for (const status of ["queued", "running"]) expect(canOfferApt(ct({ job: job(status) }), true)).toBe(false);
  });

  test("the command shown is the one that would do the same", () => {
    expect(aptCommand("full", false)).toBe("apt update && apt upgrade -y");
    expect(aptCommand("full", true)).toBe("sudo apt update && sudo apt upgrade -y");
    expect(aptCommand("update", true)).toBe("sudo apt update");
    expect(aptCommand("upgrade", false)).toBe("apt upgrade -y");
  });

  test("in several at once, each follows the choice for all until it has its own", () => {
    const [ct, vm] = [{ id: 203, isVm: false }, { id: 301, isVm: true }];
    const [works, none] = [{ sudo: true }, { sudo: false }];
    expect(aptChoice(ct, works, {}, "update")).toEqual({ id: 203, mode: "update", sudo: false });
    expect(aptChoice(ct, works, { mode: "upgrade", sudo: true }, "update")).toEqual({ id: 203, mode: "upgrade", sudo: true });
    // As in the dialog of a single one: ticked for a VM, unless it was unticked.
    expect(aptChoice(vm, works, {}, "full")).toEqual({ id: 301, mode: "full", sudo: true });
    expect(aptChoice(vm, works, { sudo: false }, "full").sudo).toBe(false);
    // The host would refuse it.
    for (const guest of [ct, vm]) expect(aptChoice(guest, none, { sudo: true }, "full").sudo).toBe(false);

    expect(commonMode([], "full")).toBe("full");
    expect(commonMode(["update", "update"], "full")).toBe("update");
    expect(commonMode(["update", "full"], "full")).toBeNull();
  });

  test("the table says when it runs in a VM, and nothing once it's over", () => {
    expect(jobStatus(null)).toBeNull();
    for (const status of ["queued", "running"]) expect(jobStatus(job(status, "apt"))).toEqual({ tone: "info", text: "Updating packages" });
    for (const status of ["upgraded", "failed"]) expect(jobStatus(job(status, "apt"))).toBeNull();
  });

  test("while it runs, and after: only what was installed makes Atlas look at the apps again", () => {
    expect(ctStatus(ct({ job: job("running", "apt") }))).toEqual({ tone: "info", text: "Updating packages" });
    const after = (status: string) => ct({ checkedAt: 1000, job: { ...job(status, "apt"), finished: 100 } });
    for (const status of ["upgraded", "failed"]) expect(recheckPending(after(status))).toBe(true);
    for (const status of ["listed", "up-to-date", "error"]) expect(recheckPending(after(status))).toBe(false);
  });

  test("one that went wrong is reported, in a VM too", () => {
    const ended = (status: string, message: string): Job => ({ ...job(status, "apt"), finished: 100, message });
    const now = 100_000 + 3600_000;
    expect(undoneJob(ct(null, { job: ended("error", "apt update failed") }), now)).toBe("Package update of gitea stopped. Apt update failed.");
    const vm = { id: 301, name: "", job: ended("failed", "apt upgrade failed") };
    expect(undoneJob(vm, now, vmName(vm))).toBe("Package update of VM 301 failed. Apt upgrade failed. Its log says more.");
    for (const status of ["upgraded", "listed", "up-to-date"]) expect(undoneJob(ct({ job: ended(status, "x") }), now)).toBeNull();
  });
});

describe("CT summary", () => {
  const failed = { ...job("failed"), message: "not healthy after 180s; restore point kept" };
  test.each([
    ["bad", "App unhealthy", "gitea was unhealthy at the last check.", ct({ images: [{ ...image, health: "unhealthy" }] })],
    ["bad", "App unhealthy", "its update is blocked. Only 1.0 GiB free", ct({ updates: 1, freeBytes: GiB, images: [{ ...image, health: "unhealthy" }] })],
    ["info", "Updating", "The update keeps running on your Proxmox host", ct({ updates: 1, job: job("running") })],
    ["info", "Keep or roll back", "gitea was updated and passed its health check. Try the app, then keep", ct({ restore, job: job("healthy") })],
    [
      "bad",
      "App unhealthy",
      "gitea passed its health check after the update, but gitea was unhealthy at the last check. Roll back, or",
      ct({ restore, job: job("healthy"), images: [{ ...image, health: "unhealthy" }] }),
    ],
    // What atlas-ctl adds about the restore point is said next to it already.
    ["bad", "Update failed", "didn't update cleanly. Not healthy after 180s. Roll back to return to the restore point, or keep", ct({ restore, job: failed })],
    ["bad", "App not running", "gitea was restarting at the last check.", ct({ images: [{ ...image, state: "restarting" }] })],
    ["warn", "App stopped", "gitea had stopped at the last check, while the others ran.", ct({ images: [other, { ...image, state: "exited" }] })],
    ["bad", "App not running", "gitea was stopped at the last check.", ct({ images: [{ ...image, state: "exited" }] })],
    ["bad", "Critical and off", "it's off. Start it", ct({}, { status: "stopped", outageWarning: "CT 201 is marked as critical." })],
    ["warn", "Update available", "takes a snapshot first", ct({ updates: 1 })],
    ["warn", "2 updates", "takes a full backup first", ct({ updates: 2, restoreMethod: "vzdump" })],
    ["warn", "Update blocked", "Only 1.0 GiB free", ct({ updates: 1, freeBytes: GiB })],
    ["warn", "Update blocked", "Start it first", ct({ updates: 1 }, { status: "stopped" })],
    ["idle", "This app", "Atlas runs here", ct(null, { self: true })],
    ["warn", "Update available", "It restarts during the update.", ct({ updates: 1 }, { self: true })],
    ["ok", "Up to date", "no newer images", ct({}, { self: true })],
    ["idle", "Not managed", "isn't in /etc/atlas/cts.conf", ct(null)],
    ["warn", "No containers seen", "found no Docker containers", ct({ images: [] })],
    ["warn", "Couldn't check", "1 of 2 images", ct({ images: [image, { ...image, status: "unknown" }] })],
    ["ok", "Up to date", "no newer images", ct({})],
  ])("%s: %s, %s", (tone, title, text, view) => {
    const summary = ctSummary(view, "checked");
    expect([summary.tone as string, summary.title]).toEqual([tone, title]);
    expect(summary.text).toContain(text);
  });

  test("before the first check it doesn't claim a container isn't managed", () => {
    expect(ctSummary(ct(null), "unchecked")).toMatchObject({ title: "Not checked yet", text: expect.stringContaining("Check now") });
    expect(ctSummary(ct(null), "unpaired")).toMatchObject({ title: "Updates not set up", text: expect.stringContaining("Enable updates") });
    expect(ctSummary(ct(null, { self: true }), "unchecked").title).toBe("This app");
  });
});

test("after a job, what the last check saw doesn't count until Atlas has looked again", () => {
  const exited = { ...ct({}).managed!.images[0]!, state: "exited" };
  const done = { ...job("rolled-back", "rollback"), finished: 100 };
  const before = ct({ images: [exited], checkedAt: 99_000, job: done });
  expect(recheckPending(before)).toBe(true);
  expect(ctStatus(before)).toEqual({ tone: "info", text: "Checking the app…" });
  const after = ct({ images: [exited], checkedAt: 101_000, job: done });
  expect(recheckPending(after)).toBe(false);
  expect(ctStatus(after).tone).toBe("bad");
  // A job that changed nothing leaves the check as good as it was.
  expect(recheckPending(ct({ checkedAt: 99_000, job: { ...job("up-to-date"), finished: 100 } }))).toBe(false);
});

test("a CT that booted after the last check, or an app that's still starting, isn't shown as fine", () => {
  const booted = ct({ checkedSinceBoot: false, updates: 1 });
  expect(ctStatus(booted)).toEqual({ tone: "info", text: "Checking the app…" });
  // Nobody knows what a restore point would contain.
  expect(canOfferUpdate(booted)).toBe(false);
  expect(ctSummary(booted, "checked").text).toStartWith("It started after the last check.");
  const starting = ct({ images: [{ ...ct({}).managed!.images[0]!, health: "starting" }] });
  expect(ctStatus(starting)).toEqual({ tone: "info", text: "App starting" });
  expect(ctSummary(starting, "checked").text).toStartWith("gitea was still starting at the last check");
});

test("with a restore point open, keeping waits until the app was seen since it started", () => {
  const kept = ct({ restore, job: { ...job("healthy"), finished: 100 }, checkedAt: 101_000 });
  expect(decision(kept)?.wait).toBeUndefined();
  const booted = { ...kept, managed: { ...kept.managed!, checkedSinceBoot: false } };
  expect(ctStatus(booted)).toEqual({ tone: "info", text: "Checking the app…" });
  expect(decision(booted)).toMatchObject({ wait: true, tone: "info", text: "was updated and has started again since. Atlas is checking how its app is now." });
  expect(stillChecking(booted)).toBe(true);
  const starting = ct({ restore, job: { ...job("healthy"), finished: 100 }, checkedAt: 101_000, images: [{ ...ct({}).managed!.images[0]!, health: "starting" }] });
  expect(ctStatus(starting).text).toBe("App starting");
  expect(decision(starting)).toMatchObject({ wait: true, text: "was updated, and gitea was still starting at the last check." });
});

test("an updated CT without Docker containers isn't called healthy, and pinned images aren't called checked", () => {
  const gone = ct({ restore, job: { ...job("healthy"), finished: 100 }, checkedAt: 101_000, images: [] });
  expect(ctStatus(gone)).toEqual({ tone: "warn", text: "No containers seen", alert: true });
  expect(decision(gone)).toMatchObject({ wait: true, tone: "warn", text: "was updated, but the last check found no Docker containers in it." });
  const one = ct({}).managed!.images[0]!;
  expect(ctSummary(ct({ images: [one, { ...one, container: "db", status: "pinned" }] }), "checked").text).toEndWith("1 pinned image isn't checked for updates.");
  expect(ctSummary(ct({ images: [{ ...one, status: "pinned" }] }), "checked").text).toEndWith("Its image is pinned, so Atlas doesn't look for newer ones.");
});

test("an update found before a restart stays on the Updates page, and no containers seen needs attention", () => {
  const held = ct({ checkedSinceBoot: false, updates: 1, images: [{ ...ct({}).managed!.images[0]!, status: "unknown" }] });
  expect(updateLists([held])).toEqual({ pending: [held], unchecked: [] });
  expect(ctSummary(held, "checked").text).toEndWith("The update found earlier is offered again after that.");
  // Nothing was found for it, so it isn't under "Couldn't check" while Atlas looks again.
  expect(updateLists([{ ...held, managed: { ...held.managed!, updates: 0 } }])).toEqual({ pending: [], unchecked: [] });
  const limits = { warn: 80, critical: 90 };
  expect(needsAttention(ct({ images: [] }), limits)).toBe(true);
  expect(isProblem(ct({ images: [] }), limits)).toBe(false);
});

test("after a rollback, the same update is offered with a warning", () => {
  const back = ct({ updates: 1, checkedAt: 101_000, job: { ...job("rolled-back", "rollback"), finished: 100 } });
  expect(rolledBack(back)).toBe(true);
  expect(ctSummary(back, "checked").text).toContain("the same update may fail again");
  expect(rolledBack(ct({ updates: 1, job: { ...job("healthy"), finished: 100, resolution: "kept" } }))).toBe(false);
});

test("the Updates page lists what waits for someone, runs, or couldn't be checked", () => {
  const unknown = { ...ct({}).managed!.images[0]!, status: "unknown" as const };
  const cts = [
    ct({}, { id: 201 }),
    ct(null, { id: 202 }),
    ct({ updates: 1 }, { id: 203 }),
    ct({ updates: 1 }, { id: 204, status: "stopped" }),
    ct({ restore, job: job("healthy") }, { id: 205 }),
    ct({ job: job("running") }, { id: 206 }),
    ct({ images: [unknown] }, { id: 207 }),
    ct({ updates: 1, images: [unknown] }, { id: 208 }),
    ct({ restore, job: job("failed") }, { id: 209 }),
  ];
  const { pending, unchecked } = updateLists(cts);
  // What failed, then what runs or waits for a decision, then the updates.
  expect(pending.map((c) => c.id)).toEqual([209, 205, 206, 203, 204, 208]);
  expect(unchecked.map((c) => c.id)).toEqual([207]);
});

test("a job that failed and left nothing to decide is still reported, for a day", () => {
  const ended = (status: string, kind: Job["kind"] = "update"): Job => ({ ...job(status, kind), finished: 100, message: "pull failed" });
  const now = 100_000 + 3600_000;
  expect(undoneJob(ct({ updates: 1, job: ended("rolled-back") }), now)).toBe("Update of gitea failed and was rolled back. Pull failed.");
  expect(undoneJob(ct(null, { job: ended("error", "shrink") }), now)).toBe("Shrink of gitea stopped before any change. Pull failed.");
  // A rollback that ended, a job with a restore point to decide about, one that went well, and an old one.
  expect(undoneJob(ct({ job: ended("rolled-back", "rollback") }), now)).toBeNull();
  expect(undoneJob(ct({ restore, job: ended("failed") }), now)).toBeNull();
  expect(undoneJob(ct({ job: ended("healthy") }), now)).toBeNull();
  expect(undoneJob(ct({ job: ended("rolled-back") }), now + 24 * 3600_000)).toBeNull();
});

test("needs attention: updates, decisions, unhealthy apps and disks that are almost full, but no running job", () => {
  const limits = { warn: 80, critical: 90 };
  const sick = ct({ images: [{ ...image, health: "unhealthy" }] });
  expect([ct({ updates: 1 }), ct({ restore, job: job("healthy") }), sick, ct({}, { disk: 19, maxdisk: 20 })].map((c) => needsAttention(c, limits))).toEqual([true, true, true, true]);
  expect([ct({}), ct({ job: job("running") }), ct({}, { disk: 17, maxdisk: 20 })].map((c) => needsAttention(c, limits))).toEqual([false, false, false]);
  // An unhealthy app that's being rolled back: its health is from before the job.
  expect(needsAttention({ ...sick, job: job("running", "rollback") }, limits)).toBe(false);
  // An app that keeps restarting, and a critical CT that's off. Not an app that exited, or any other CT that's off.
  const critical = { status: "stopped", outageWarning: "CT 201 is marked as critical." } as const;
  expect([ct({ images: [{ ...image, state: "restarting" }] }), ct({}, critical)].map((c) => needsAttention(c, limits))).toEqual([true, true]);
  expect([ct({ images: [other, { ...image, state: "exited" }] }), ct({}, { status: "stopped" })].map((c) => needsAttention(c, limits))).toEqual([false, false]);
});

test("what needs attention is sorted by how soon: broken, a full disk, a decision, an update", () => {
  const limits = { warn: 80, critical: 90 };
  const update = ct({ updates: 1 }, { id: 201 });
  const decide = ct({ restore, job: job("healthy") }, { id: 202 });
  const full = ct({}, { id: 203, disk: 19, maxdisk: 20 });
  const broken = ct({ images: [{ ...image, state: "restarting" }] }, { id: 204 });
  const off = ct({}, { id: 205, status: "stopped", outageWarning: "CT 205 is marked as critical." });
  expect(sortByAttention([update, decide, full, broken, off], limits).map((c) => c.id)).toEqual([204, 205, 203, 202, 201]);
  expect([update, decide, full, broken, off].map((c) => isProblem(c, limits))).toEqual([false, false, true, true, true]);
});

test("only a running job of Atlas's own CT explains why Atlas is away", () => {
  const other = ct({ job: job("running") }, { id: 201 });
  expect(selfJob([other, ct({ job: job("running") }, { id: 211, self: true })])).toMatchObject({ id: 211, job: { kind: "update" } });
  expect(selfJob([other, ct({ job: job("healthy") }, { id: 211, self: true })])).toBeNull();
  expect(selfJob([other, ct(null, { id: 211, self: true })])).toBeNull();
});

describe("job steps", () => {
  const states = (kind: Job["kind"], status: string, ...lines: string[]) =>
    jobSteps({ kind, status }, lines.map((l) => (l.startsWith(">") ? l.slice(1) : `[2026-12-21 10:00:00] ${l}`)).join("\n")).map(
      (s) => s.state,
    );

  test("follows a running update", () => {
    expect(states("update", "running", "update CT 207 (recipe compose)", "taking snapshot atlas_1", "pulling images for the tags in use")).toEqual(
      ["done", "done", "running", "waiting", "waiting", "waiting"],
    );
  });

  test("docker output can't fake a step", () => {
    expect(states("update", "running", "update CT 207 (recipe compose)", ">removing dangling images")[0]).toBe("running");
  });

  test("marks the step that failed", () => {
    expect(states("update", "failed", "taking snapshot a", "pulling images", "recreating containers", "waiting up to 180s")).toEqual([
      "done",
      "done",
      "done",
      "done",
      "failed",
      "skipped",
    ]);
  });

  test("an update that rolls itself back", () => {
    const lines = ["taking snapshot a", "pulling images", "recreating containers", "waiting up to 180s", "update failed: not healthy", "rolling CT 211 back to snapshot a"];
    const failed: StepState[] = ["done", "done", "done", "done", "failed", "skipped"];
    expect(states("update", "running", ...lines)).toEqual([...failed, "running"]);
    expect(states("update", "rolled-back", ...lines)).toEqual([...failed, "done"]);
    expect(states("update", "rollback-failed", ...lines)).toEqual([...failed, "failed"]);
  });

  test("a shrink, and the steps it doesn't need", () => {
    const upTo = ["shrink CT 204 to 16 GiB", "shutting down CT 204", "backing up CT 204 to /var/lib/vz/dump", "checking the backup"];
    expect(states("shrink", "running", ...upTo)).toEqual(["done", "done", "done", "running", "waiting", "waiting", "waiting"]);
    const all = [...upTo, "restoring CT 204 onto a disk of 16 GiB", "starting CT 204"];
    expect(states("shrink", "healthy", ...all, "waiting up to 180s for containers")).toEqual(Array(7).fill("done"));
    // Not in cts.conf: there's nothing to check the health of.
    expect(states("shrink", "healthy", ...all)).toEqual([...Array(6).fill("done"), "skipped"]);
    // It was off before, and stays off.
    const off = all.filter((l) => !/^(shutting|starting)/.test(l));
    expect(states("shrink", "healthy", ...off)).toEqual(["done", "skipped", "done", "done", "done", "skipped", "skipped"]);
    // Before the log is loaded nothing is known to be skipped.
    expect(states("shrink", "healthy")).toEqual(Array(7).fill("done"));
  });

  test("a shrink that fails before the old disk is deleted, and after", () => {
    const upTo = ["shrink CT 204 to 16 GiB", "shutting down CT 204", "backing up CT 204 to /var/lib/vz/dump", "checking the backup"];
    expect(states("shrink", "error", ...upTo, "starting CT 204 again")).toEqual(["done", "done", "done", "failed", "skipped", "skipped", "skipped"]);
    const undone = [...upTo, "restoring CT 204 onto a disk of 16 GiB", "shrink failed: pct restore failed", "restoring CT 204 from /var/lib/vz/dump/x"];
    const failed: StepState[] = ["done", "done", "done", "done", "failed", "skipped", "skipped"];
    expect(states("shrink", "running", ...undone)).toEqual([...failed, "running"]);
    expect(states("shrink", "rolled-back", ...undone)).toEqual([...failed, "done"]);
  });

  test("apt only has the steps that were asked for", () => {
    const names = (...lines: string[]) => jobSteps({ kind: "apt", status: "running" }, lines.map((l) => `[2026-12-21 10:00:00] ${l}`).join("\n")).map((s) => s.name);
    expect(names("apt update and upgrade in 207")).toEqual(["Preflight", "Update package lists", "Upgrade packages"]);
    expect(names("apt update in 301 with sudo")).toEqual(["Preflight", "Update package lists"]);
    expect(names("apt upgrade in 207")).toEqual(["Preflight", "Upgrade packages"]);

    const full = ["apt update and upgrade in 207 with sudo", "updating the package lists", ">Get:1 http://deb.example.com"];
    expect(states("apt", "running", ...full)).toEqual(["done", "running", "waiting"]);
    expect(states("apt", "up-to-date", ...full)).toEqual(["done", "done", "skipped"]);
    expect(states("apt", "error", ...full)).toEqual(["done", "failed", "skipped"]);
    expect(states("apt", "failed", ...full, "upgrading 12 packages")).toEqual(["done", "done", "failed"]);
    expect(states("apt", "upgraded", ...full, "upgrading packages")).toEqual(["done", "done", "done"]);
    expect(states("apt", "listed", "apt update in 207", "updating the package lists")).toEqual(["done", "done"]);
    // What apt prints can't fake a step.
    expect(states("apt", "running", "apt upgrade in 207", ">upgrading everything")).toEqual(["running", "waiting"]);
  });

  test("nothing new, healthy, and rollback", () => {
    expect(states("update", "up-to-date", "CT 210 has bind mounts, so …", "pulling images")).toEqual([
      "done",
      "done",
      "done",
      "skipped",
      "skipped",
      "skipped",
    ]);
    expect(new Set(states("update", "healthy"))).toEqual(new Set(["done"]));
    expect(states("rollback", "running", "rolling CT 207 back to snapshot atlas_1")).toEqual(["running", "waiting"]);
    expect(states("rollback", "rollback-failed", "restoring CT 210 from x")).toEqual(["failed", "skipped"]);
  });

  test("the markers still match what host/atlas-ctl writes", async () => {
    const script = await Bun.file(new URL("../../../host/atlas-ctl", import.meta.url)).text();
    for (const text of [
      "update CT $id",
      "stopping the stack",
      "taking snapshot",
      "has bind mounts",
      "pulling images",
      "recreating containers",
      "waiting up to",
      "removing dangling images",
      "rolling CT",
      "restoring CT",
      "removed restore point",
      "shrink CT $id",
      "shutting down CT $id",
      "backing up CT $id",
      "checking the backup",
      "restoring CT $id onto",
      "restoring CT $id from",
      "starting CT $id\"",
      "apt $what in $id",
      "updating the package lists",
      "upgrading $(",
    ]) {
      expect(script).toMatch(new RegExp(`say "[^"]*${text.replace(/[$(]/g, "\\$&")}`));
    }
  });
});
