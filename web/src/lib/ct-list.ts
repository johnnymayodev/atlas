// Which containers the table shows, and in what order. No DOM here, so it can be tested.
import type { CtView, DiskThresholds } from "../../../server/src/api-types";
import { attentionRank, ctName, ctStatus, needsAttention, type Tone } from "./status";

export type CtFilter = "all" | "running" | "stopped" | "attention";

/** `limits` say when a disk counts as almost full. */
export const CT_FILTERS: readonly { id: CtFilter; label: string; short?: string; has: (ct: CtView, limits: DiskThresholds) => boolean }[] = [
  { id: "all", label: "All", has: () => true },
  { id: "running", label: "Running", has: (ct) => ct.status === "running" },
  { id: "stopped", label: "Stopped", has: (ct) => ct.status !== null && ct.status !== "running" },
  { id: "attention", label: "Needs attention", short: "Attention", has: needsAttention },
];


/** Name, ID, address and images. Every word has to match. */
export function matchesCt(ct: CtView, query: string): boolean {
  const images = (ct.managed?.images ?? []).map((i) => `${i.container} ${i.image}`);
  const text = [ctName(ct), `CT ${ct.id}`, ct.ip, ...images].join(" ").toLowerCase();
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
const live = (ct: CtView, value: number | null) => (ct.status === "running" ? value : null);

const VALUE: Record<SortKey, (ct: CtView) => string | number | null> = {
  name: (ct) => ctName(ct).toLowerCase(),
  status: (ct) => ct.status,
  updates: (ct) => URGENCY[ctStatus(ct).tone],
  cpu: (ct) => live(ct, ct.cpu),
  mem: (ct) => live(ct, share(ct.mem, ct.maxmem)),
  disk: (ct) => live(ct, share(ct.disk, ct.maxdisk)),
  uptime: (ct) => live(ct, ct.uptime),
};

/** Usage starts with the highest, the rest with the first. */
const DESC_FIRST: readonly SortKey[] = ["cpu", "mem", "disk", "uptime"];

/** What a click on a column does: its usual direction, then the other one, then back to by ID. */
export function nextSort(sort: Sort, key: SortKey): Sort {
  const first = DESC_FIRST.includes(key);
  if (sort?.key !== key) return { key, desc: first };
  return sort.desc === first ? { key, desc: !first } : null;
}

/** A sorted copy. Containers without a value go last in both directions, and equal ones stay in ID order. */
export function sortCts(cts: CtView[], sort: Sort): CtView[] {
  const byId = [...cts].sort((a, b) => a.id - b.id);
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
export const sortByAttention = (cts: CtView[], limits: DiskThresholds): CtView[] =>
  [...cts].sort((a, b) => attentionRank(a, limits) - attentionRank(b, limits) || a.id - b.id);
