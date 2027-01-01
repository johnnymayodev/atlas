import { afterEach, describe, expect, spyOn, test } from "bun:test";
import type { DiskWarning, Overview } from "../../../server/src/api-types";
import { api } from "./api";
import { diskAmount, diskName, NO_DISK_REPORT, usageLevel } from "./disk";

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

describe("the overview", () => {
  const fetched = spyOn(globalThis, "fetch");
  afterEach(() => void fetched.mockReset());
  const answer = (body: unknown) => fetched.mockResolvedValueOnce(Response.json(body));

  test("of an older Atlas, after a rollback, has no warnings instead of breaking the page", async () => {
    answer({ version: "v0.5.0", cts: [] });
    expect(await api.overview()).toMatchObject({ version: "v0.5.0", vms: [], vmsError: null, disk: NO_DISK_REPORT });
  });

  test("keeps what the server says", async () => {
    const disk: Overview["disk"] = { thresholds: { warn: 1, critical: 2 }, warnings: [warning({})], overcommit: null };
    answer({ cts: [], vms: [], vmsError: "nope", disk });
    expect(await api.overview()).toMatchObject({ vmsError: "nope", disk });
  });
});
