import { describe, expect, test } from "bun:test";
import type { VmView } from "./api-types";
import { diskLevel, diskPercent, diskReport } from "./disk";
import type { CtSummary, StorageStatus } from "./proxmox";

const LIMITS = { warn: 80, critical: 90 };
const ct = (vmid: number, disk: number, over: Partial<CtSummary> = {}): CtSummary => ({
  vmid, name: `ct${vmid}`, status: "running", cpus: 1, cpu: 0, mem: 1, maxmem: 2, swap: 0, maxswap: 0, disk, maxdisk: 1000, uptime: 1, ...over,
});
const vm = (id: number, over: Partial<VmView> = {}): VmView => ({
  id, name: `vm${id}`, status: "running", cpu: 0, cpus: 1, mem: 1, maxmem: 2, uptime: 1, maxdisk: 1000, usage: "live", filesystems: [], job: null, ...over,
});
const pool = (used: number, over: Partial<StorageStatus> = {}): StorageStatus => ({
  storage: "local-lvm", type: "lvmthin", used, total: 100_000, avail: 0, active: true, ...over,
});
const report = (found: Partial<Parameters<typeof diskReport>[0]>, limits = LIMITS) =>
  diskReport({ cts: [], vms: [], storage: null, ...found }, limits);

describe("levels", () => {
  test.each([
    [799, null],
    [800, "warning"],
    [899, "warning"],
    [900, "critical"],
    [1000, "critical"],
  ])("%i of 1000", (used, level) => {
    expect(diskLevel(diskPercent(used, 1000), LIMITS)).toBe(level as never);
  });

  test("the percent is exact where it's whole, and a disk without a size is 0%", () => {
    for (let p = 0; p <= 100; p++) expect(diskPercent(p * 1024 ** 3, 100 * 1024 ** 3)).toBe(p);
    expect(diskPercent(5, 0)).toBe(0);
  });
});

describe("warnings", () => {
  test("names the CT, VM filesystem or storage, the fullest first", () => {
    const { warnings } = report({
      cts: [ct(201, 500), ct(202, 850)],
      vms: [vm(301, { filesystems: [{ mount: "/srv", used: 95, total: 100 }, { mount: "/", used: 79, total: 100 }] })],
      storage: pool(91_000),
    });
    expect(warnings).toEqual([
      { kind: "vm", id: 301, name: "vm301", mount: "/srv", level: "critical", used: 95, total: 100, percent: 95 },
      { kind: "storage", id: null, name: "local-lvm", mount: null, level: "critical", used: 91_000, total: 100_000, percent: 91 },
      { kind: "ct", id: 202, name: "ct202", mount: null, level: "warning", used: 850, total: 1000, percent: 85 },
    ]);
  });

  test("a stopped CT is never flagged", () => {
    expect(report({ cts: [ct(201, 990, { status: "stopped" })] }).warnings).toEqual([]);
  });

  test("a VM without live usage is never flagged, however large", () => {
    for (const usage of ["stopped", "waiting", "no-agent", "no-permission"] as const) {
      expect(report({ vms: [vm(301, { usage, maxdisk: 1e15 })] }).warnings).toEqual([]);
    }
  });

  test("storage below the threshold, unreadable or inactive is quiet", () => {
    for (const storage of [pool(79_999), null, pool(0, { total: 0, active: false })]) {
      expect(report({ storage }).warnings).toEqual([]);
    }
  });

  test("follows other thresholds", () => {
    const limits = { warn: 50, critical: 60 };
    const found = report({ cts: [ct(201, 500), ct(202, 600)] }, limits);
    expect(found.warnings.map((w) => [w.id, w.level])).toEqual([[202, "critical"], [201, "warning"]]);
    expect(found.thresholds).toEqual(limits);
  });
});

describe("overcommit", () => {
  const guests = { cts: [ct(201, 1, { maxdisk: 60, status: "stopped" })], vms: [vm(301, { maxdisk: 50 })] };

  test("when all guests together, also stopped ones, could fill more than the storage", () => {
    expect(report({ ...guests, storage: pool(1, { total: 109 }) }).overcommit).toEqual({ allocated: 110, total: 109 });
    expect(report({ ...guests, storage: pool(1, { total: 110 }) }).overcommit).toBeNull();
  });

  test("not for plain LVM, unknown or inactive storage", () => {
    for (const storage of [pool(1, { total: 1, type: "lvm" }), null, pool(0, { total: 0 })]) {
      expect(report({ ...guests, storage }).overcommit).toBeNull();
    }
  });
});
