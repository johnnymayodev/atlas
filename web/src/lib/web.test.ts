import { describe, expect, test } from "bun:test";
import type { CtView, Job } from "../../../server/src/api-types";
import { ago, bytes, duration, percent, shortDigest, shortImage } from "./format";
import { blockedReason, canOfferUpdate, ctGroup, ctStatus, ctSummary, decision, groupCts, updateLists } from "./status";
import { jobSteps } from "./steps";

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

function ct(managed: Partial<NonNullable<CtView["managed"]>> | null, over: Partial<CtView> = {}): CtView {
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
    managed: managed && {
      recipe: "compose",
      freeBytes: 5 * GiB,
      minFreeGib: 2,
      restoreMethod: "snapshot",
      quiesce: false,
      restore: null,
      job: null,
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

describe("CT status", () => {
  test.each([
    ["This app", ct(null, { self: true })],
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
  ])("%s", (text, view) => {
    expect(ctStatus(view).text).toBe(text);
  });

  test("an update is blocked by low disk or a stopped CT, not by missing numbers", () => {
    expect(blockedReason(ct({ freeBytes: 1.4 * GiB }))).toBe(
      "Only 1.4 GiB free inside the container; an update needs 2 GiB.",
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

describe("CT summary", () => {
  const failed = { ...job("failed"), message: "not healthy after 180s; restore point kept" };
  const image = ct({}).managed!.images[0]!;
  test.each([
    ["info", "Updating", "Power is locked", ct({ updates: 1, job: job("running") })],
    ["info", "Keep or roll back", "gitea was updated and is healthy.", ct({ restore, job: job("healthy") })],
    ["bad", "Update failed", "didn't update cleanly. Not healthy after 180s; restore point kept.", ct({ restore, job: failed })],
    ["warn", "Update available", "takes a snapshot first", ct({ updates: 1 })],
    ["warn", "2 updates", "takes a full backup first", ct({ updates: 2, restoreMethod: "vzdump" })],
    ["warn", "Update blocked", "Only 1.0 GiB free", ct({ updates: 1, freeBytes: GiB })],
    ["warn", "Update blocked", "Start it first", ct({ updates: 1 }, { status: "stopped" })],
    ["idle", "This app", "Atlas runs here", ct(null, { self: true })],
    ["warn", "Update available", "takes a snapshot first", ct({ updates: 1 }, { self: true })],
    ["idle", "Not managed", "isn't in /etc/atlas/cts.conf", ct(null)],
    ["idle", "No containers seen", "found no Docker containers", ct({ images: [] })],
    ["idle", "Couldn't check", "1 of 2 images", ct({ images: [image, { ...image, status: "unknown" }] })],
    ["ok", "Up to date", "No newer images", ct({})],
  ])("%s: %s, %s", (tone, title, text, view) => {
    const summary = ctSummary(view, 1);
    expect([summary.tone as string, summary.title]).toEqual([tone, title]);
    expect(summary.text).toContain(text);
  });

  test("before the first check it doesn't claim a container isn't managed", () => {
    expect(ctSummary(ct(null), null)).toMatchObject({ title: "Not checked yet" });
    expect(ctSummary(ct(null, { self: true }), null).title).toBe("This app");
  });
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
  ];
  const { pending, unchecked } = updateLists(cts);
  expect(pending.map((c) => c.id)).toEqual([203, 204, 205, 206, 208]);
  expect(unchecked.map((c) => c.id)).toEqual([207]);
});

describe("CT groups", () => {
  const off = { status: "stopped" };
  test.each([
    ["attention", "healthy update to keep or roll back", ct({ restore, job: job("healthy") })],
    ["attention", "failed update", ct({ restore, job: job("failed") })],
    ["attention", "failed update of a CT that is off", ct({ restore, job: job("failed") }, off)],
    ["attention", "update blocked by low disk", ct({ updates: 1, freeBytes: GiB })],
    ["attention", "rolling back", ct({ restore, job: job("running", "rollback") })],
    ["updates", "update ready", ct({ updates: 1 })],
    ["updates", "updating, before the restore point", ct({ updates: 1, job: job("running") })],
    ["updates", "updating, after the restore point", ct({ updates: 1, restore, job: job("running") })],
    ["running", "up to date", ct({})],
    ["running", "not managed", ct(null)],
    ["running", "Atlas itself", ct(null, { self: true })],
    ["off", "not managed and off", ct(null, off)],
    ["off", "off with updates waiting", ct({ updates: 1 }, off)],
    ["unknown", "Proxmox can't be read", ct({}, { status: null })],
    ["updates", "Proxmox can't be read, but an update is known", ct({ updates: 1 }, { status: null })],
  ])("%s: %s", (group, _, view) => {
    expect(ctGroup(view)).toBe(group as ReturnType<typeof ctGroup>);
  });

  test("come in a fixed order, without empty ones", () => {
    const groups = groupCts([ct(null, { id: 1, ...off }), ct({}, { id: 2 }), ct({ updates: 1 }, { id: 3 }), ct({}, { id: 4 })]);
    expect(groups.map((g) => [g.label, g.cts.map((c) => c.id)])).toEqual([
      ["Updates ready", [3]],
      ["Running", [2, 4]],
      ["Off", [1]],
    ]);
    expect(groupCts([])).toEqual([]);
  });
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
    ]) {
      expect(script).toMatch(new RegExp(`say "[^"]*${text.replace("$", "\\$")}`));
    }
  });
});
