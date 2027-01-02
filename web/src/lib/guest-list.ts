// Which containers and VMs the table shows, and in what order. No DOM here, so it can be tested.
import type { CtView, DiskThresholds, VmView } from "../../../server/src/api-types";
import { usageLevel, vmDisk } from "./disk";
import { attentionRank, ctName, ctStatus, needsAttention, type Tone, vmName } from "./status";

/** A row of the table. */
export type Guest = CtView | VmView;

export const isVm = (guest: Guest): guest is VmView => "filesystems" in guest;

/** Atlas doesn't check the apps of VMs, so all it can find is a filesystem that's almost full. */
const vmAlmostFull = (vm: VmView, limits: DiskThresholds) => usageLevel(vmDisk(vm)?.percent ?? null, limits) === "critical";

export type GuestFilter = "all" | "running" | "stopped" | "attention";

/** `limits` say when a disk counts as almost full. */
export const GUEST_FILTERS: readonly { id: GuestFilter; label: string; short?: string; has: (guest: Guest, limits: DiskThresholds) => boolean }[] = [
  { id: "all", label: "All", has: () => true },
  { id: "running", label: "Running", has: (g) => g.status === "running" },
  { id: "stopped", label: "Stopped", has: (g) => g.status !== null && g.status !== "running" },
  { id: "attention", label: "Needs attention", short: "Attention", has: (g, limits) => (isVm(g) ? vmAlmostFull(g, limits) : needsAttention(g, limits)) },
];

/** Name and ID, and a container's address and images. Every word has to match. */
export function matchesGuest(g: Guest, query: string): boolean {
  const about = isVm(g)
    ? [vmName(g), `VM ${g.id}`]
    : [ctName(g), `CT ${g.id}`, g.ip, ...(g.managed?.images ?? []).map((i) => `${i.container} ${i.image}`)];
  const text = about.join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word));
}

export type SortKey = "name" | "status" | "updates" | "cpu" | "mem" | "disk" | "uptime";
/** Null is by ID. */
export type Sort = { key: SortKey; desc: boolean } | null;

// What failed, then what waits for a decision or runs, then updates: the order of the Updates page.
const URGENCY: Record<Tone, number> = { bad: 0, info: 1, warn: 2, idle: 3, ok: 4 };
const share = (used: number | null, total: number | null) => (used === null || !total ? null : used / total);
const live = (g: Guest, value: number | null) => (g.status === "running" ? value : null);

const VALUE: Record<SortKey, (g: Guest) => string | number | null> = {
  name: (g) => (isVm(g) ? vmName(g) : ctName(g)).toLowerCase(),
  status: (g) => g.status,
  updates: (g) => (isVm(g) ? null : URGENCY[ctStatus(g).tone]),
  cpu: (g) => live(g, g.cpu),
  mem: (g) => live(g, share(g.mem, g.maxmem)),
  // The fullest filesystem comes first.
  disk: (g) => live(g, isVm(g) ? share(g.filesystems[0]?.used ?? null, g.filesystems[0]?.total ?? null) : share(g.disk, g.maxdisk)),
  uptime: (g) => live(g, g.uptime),
};

/** Usage starts with the highest, the rest with the first. */
const DESC_FIRST: readonly SortKey[] = ["cpu", "mem", "disk", "uptime"];

/** What a click on a column does: its usual direction, then the other one, then back to by ID. */
export function nextSort(sort: Sort, key: SortKey): Sort {
  const first = DESC_FIRST.includes(key);
  if (sort?.key !== key) return { key, desc: first };
  return sort.desc === first ? { key, desc: !first } : null;
}

/** A sorted copy. Those without a value go last in both directions, and equal ones stay in ID order. */
export function sortGuests(guests: Guest[], sort: Sort): Guest[] {
  const byId = [...guests].sort((a, b) => a.id - b.id);
  if (!sort) return byId;
  const value = VALUE[sort.key];
  return byId.sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    const order = typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
    return sort.desc ? -order : order;
  });
}

/** What needs attention, worst first. Equal ones stay in ID order. */
export function sortByAttention(guests: Guest[], limits: DiskThresholds): Guest[] {
  // An almost full disk is all a VM can be here for, and a container with one ranks the same.
  const rank = (g: Guest) => (isVm(g) ? 1 : attentionRank(g, limits));
  return [...guests].sort((a, b) => rank(a) - rank(b) || a.id - b.id);
}
