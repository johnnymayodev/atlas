import { describe, expect, test } from "bun:test";
import type { CtView, VmView } from "../../../server/src/api-types";
import { GUEST_FILTERS, type Guest, type GuestFilter, matchesGuest, nextSort, type Sort, sortByAttention, sortGuests } from "./guest-list";

const ct = (id: number, name: string, over: Partial<CtView> = {}): CtView => ({
  id, name, ip: `192.0.2.${id}`, status: "running", cpu: 0, cpus: 1, mem: 1, maxmem: 10, disk: 1, maxdisk: 10,
  uptime: 1, self: false, outageWarning: null, job: null, restore: null, managed: null, ...over,
});
const managed = (updates: number, image = "gitea/gitea:1"): CtView["managed"] => ({
  recipe: "compose", freeBytes: null, minFreeGib: null, restoreMethod: null, quiesce: false, updates,
  images: [{ container: "app", image, imageId: "sha256:a", state: "running", health: null, status: updates ? "update" : "up-to-date", remoteDigest: null, reason: null }],
});

const cts = [
  ct(203, "wiki", { cpu: 0.5, mem: 2, managed: managed(0) }),
  ct(201, "Proxy", { cpu: 0.1, mem: 9, maxmem: 100, managed: managed(1, "nginx:stable") }),
  ct(204, "dns", { status: "stopped", cpu: 0, mem: 0 }),
  ct(202, "", { status: null, cpu: null, mem: null }),
];
const ids = (list: Guest[]) => list.map((c) => c.id);

describe("filters", () => {
  test.each([
    ["all", [203, 201, 204, 202]],
    ["running", [203, 201]],
    // Unknown isn't stopped.
    ["stopped", [204]],
    ["attention", [201]],
  ] as [GuestFilter, number[]][])("%s", (id, want) => {
    const { has } = GUEST_FILTERS.find((f) => f.id === id)!;
    expect(ids(cts.filter((c) => has(c, { warn: 80, critical: 90 })))).toEqual(want);
  });

  test.each([
    ["", [203, 201, 204, 202]],
    ["  ", [203, 201, 204, 202]],
    ["PROXY", [201]],
    ["204", [204]],
    ["192.0.2.203", [203]],
    ["nginx", [201]],
    ["ct 202", [202]],
    ["wiki nginx", []],
  ])("search for %p", (query, want) => {
    expect(ids(cts.filter((c) => matchesGuest(c, query)))).toEqual(want);
  });
});

describe("sorting", () => {
  test.each([
    [null, [201, 202, 203, 204]],
    [{ key: "name", desc: false }, [202, 204, 201, 203]],
    [{ key: "updates", desc: false }, [201, 202, 204, 203]],
    // Off or unknown goes last, whichever way it's sorted.
    [{ key: "cpu", desc: true }, [203, 201, 202, 204]],
    [{ key: "cpu", desc: false }, [201, 203, 202, 204]],
    // By how full it is, not by bytes.
    [{ key: "mem", desc: true }, [203, 201, 202, 204]],
  ] as [Sort, number[]][])("%p", (sort, want) => {
    const before = ids(cts);
    expect(ids(sortGuests(cts, sort))).toEqual(want);
    expect(ids(cts)).toEqual(before);
  });

  test("a column goes one way, then the other, then back to by ID", () => {
    expect(nextSort(null, "cpu")).toEqual({ key: "cpu", desc: true });
    expect(nextSort({ key: "cpu", desc: true }, "cpu")).toEqual({ key: "cpu", desc: false });
    expect(nextSort({ key: "cpu", desc: false }, "cpu")).toBeNull();
    expect(nextSort({ key: "cpu", desc: true }, "name")).toEqual({ key: "name", desc: false });
  });
});

describe("VMs next to containers", () => {
  const limits = { warn: 80, critical: 90 };
  const vm = (id: number, name: string, over: Partial<VmView> = {}): VmView => ({
    id, name, status: "running", cpu: 0, cpus: 1, mem: 1, maxmem: 10, uptime: 1, maxdisk: 100, usage: "no-agent", filesystems: [], job: null, ...over,
  });
  const full = (percent: number): Partial<VmView> => ({ usage: "live", filesystems: [{ mount: "/srv", used: percent, total: 100 }] });
  const guests: Guest[] = [
    ...cts,
    vm(303, "nas", { cpu: 0.3, ...full(93) }),
    vm(200, "windows", { cpu: 0.9, mem: 10 }),
    vm(304, "", { status: "stopped", usage: "stopped" }),
    vm(305, "lab", full(85)),
  ];

  test.each([
    ["all", [203, 201, 204, 202, 303, 200, 304, 305]],
    ["running", [203, 201, 303, 200, 305]],
    ["stopped", [204, 304]],
    // Almost full, not just getting full. Full memory says nothing about a VM.
    ["attention", [201, 303]],
  ] as [GuestFilter, number[]][])("%s", (id, want) => {
    const { has } = GUEST_FILTERS.find((f) => f.id === id)!;
    expect(ids(guests.filter((g) => has(g, limits)))).toEqual(want);
  });

  test.each([
    ["nas", [303]],
    ["vm 304", [304]],
    ["vm", [303, 200, 304, 305]],
  ])("search for %p", (query, want) => {
    expect(ids(guests.filter((g) => matchesGuest(g, query)))).toEqual(want);
  });

  test.each([
    [null, [200, 201, 202, 203, 204, 303, 304, 305]],
    [{ key: "cpu", desc: true }, [200, 203, 303, 201, 305, 202, 204, 304]],
    // By the fullest filesystem. Without a guest agent it's unknown, so it goes last.
    [{ key: "disk", desc: true }, [303, 305, 201, 203, 200, 202, 204, 304]],
    // Atlas knows nothing about the apps of a VM.
    [{ key: "updates", desc: false }, [201, 202, 204, 203, 200, 303, 304, 305]],
  ] as [Sort, number[]][])("sorted by %p", (sort, want) => {
    expect(ids(sortGuests(guests, sort))).toEqual(want);
  });

  test("an almost full VM comes after what's broken and before an update", () => {
    const off = ct(206, "critical", { status: "stopped", outageWarning: "Others need it." });
    expect(ids(sortByAttention([cts[1]!, vm(303, "nas", full(93)), off], limits))).toEqual([206, 303, 201]);
  });
});
