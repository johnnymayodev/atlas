import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { DiskWarning, Overview, VmView } from "../../../server/src/api-types";
import { api } from "./api";
import { diskAmount, diskName, NO_DISK_REPORT, usageLevel, vmDisk } from "./disk";

const GiB = 1024 ** 3;
const warning = (over: Partial<DiskWarning>): DiskWarning => ({
  kind: "ct", id: 204, name: "dns", mount: null, level: "critical", used: 18.7 * GiB, total: 20 * GiB, percent: 93, ...over,
});

test("levels follow the thresholds", () => {
  const limits = { warn: 70, critical: 85 };
  expect([null, 69, 70, 84, 85, 100].map((p) => usageLevel(p, limits))).toEqual([null, null, "warning", "warning", "critical", "critical"]);
});

test("a warning names the disk, its percent and its size", () => {
  expect(diskName(warning({}))).toEqual({ name: "dns", detail: "(CT 204)" });
  expect(diskName(warning({ name: "" }))).toEqual({ name: "CT 204", detail: "" });
  expect(diskName(warning({ kind: "vm", id: 303, name: "nas", mount: "/srv" }))).toEqual({ name: "nas", detail: "(VM 303) /srv" });
  expect(diskName(warning({ kind: "storage", id: null, name: "local-lvm" }))).toEqual({ name: "local-lvm", detail: "storage" });
  // Rounded to whole GiB this would read as 19 of 20, which is 95%.
  expect(diskAmount(warning({}))).toBe("93% full, 18.7 GiB / 20.0 GiB");
  expect(diskAmount({ percent: 86, used: 702 * GiB, total: 816 * GiB })).toBe("86% full, 702 GiB / 816 GiB");
});

test("the disk of a VM is its fullest filesystem, and unknown without its guest agent", () => {
  const vm: VmView = {
    id: 303, name: "nas", status: "running", cpu: 0, cpus: 1, mem: 1, maxmem: 2, uptime: 1, maxdisk: 100,
    usage: "live", filesystems: [{ mount: "/srv", used: 939, total: 1000 }, { mount: "/", used: 1, total: 2 }], job: null,
  };
  expect(vmDisk(vm)).toEqual({ mount: "/srv", percent: 93 });
  expect(vmDisk({ ...vm, filesystems: [] })).toBeNull();
  expect(vmDisk({ ...vm, usage: "no-agent", filesystems: [] })).toBeNull();
});

describe("the overview", () => {
  const fetched = spyOn(globalThis, "fetch");
  afterEach(() => void fetched.mockReset());
  const answer = (body: unknown) => fetched.mockResolvedValueOnce(Response.json(body));

  test("of an older Atlas, after a rollback, has no warnings instead of breaking the page", async () => {
    answer({ version: "v0.5.0", cts: [] });
    expect(await api.overview()).toMatchObject({ version: "v0.5.0", vms: [], vmsError: null, disk: NO_DISK_REPORT });
  });

  test("of an Atlas that only had the disks of VMs leaves their use unknown, and has no job in them", async () => {
    answer({ cts: [], vms: [{ id: 301, name: "nas", status: "running", maxdisk: 1, usage: "no-agent", filesystems: [] }] });
    expect((await api.overview()).vms).toEqual([
      { id: 301, name: "nas", status: "running", maxdisk: 1, usage: "no-agent", filesystems: [], cpu: null, cpus: null, mem: null, maxmem: null, uptime: null, job: null },
    ]);
  });

  test("keeps what the server says", async () => {
    const disk: Overview["disk"] = { thresholds: { warn: 1, critical: 2 }, warnings: [warning({})], overcommit: null };
    answer({ cts: [], vms: [], vmsError: "nope", disk });
    expect(await api.overview()).toMatchObject({ vmsError: "nope", disk });
  });
});
