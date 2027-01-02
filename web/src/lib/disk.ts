// What the UI says about how full disks are. The server decides what counts as
// low (server/src/disk.ts); this only finds the words and colors for it.
import type { DiskLevel, DiskReport, DiskThresholds, DiskWarning, VmUsage, VmView } from "../../../server/src/api-types";
import { bytes, percent } from "./format";

/** For bars that aren't disks, such as memory. */
export const USAGE_LIMITS: DiskThresholds = { warn: 80, critical: 90 };

/** What an Atlas from before disk warnings would say. A page outlives a rollback of Atlas to one. */
export const NO_DISK_REPORT: DiskReport = { thresholds: USAGE_LIMITS, warnings: [], overcommit: null };

export function usageLevel(percent: number | null, { warn, critical }: DiskThresholds): DiskLevel | null {
  if (percent === null || percent < warn) return null;
  return percent >= critical ? "critical" : "warning";
}

export const LEVEL_TEXT: Record<DiskLevel, string> = { warning: "text-warning", critical: "text-destructive" };

/** `dns` and `(CT 204)`, `nas` and `(VM 303) /srv`, or `local-lvm` and `storage`. */
export function diskName(w: DiskWarning): { name: string; detail: string } {
  if (w.kind === "storage") return { name: w.name, detail: "storage" };
  const id = `${w.kind === "ct" ? "CT" : "VM"} ${w.id}`;
  return { name: w.name || id, detail: [w.name && `(${id})`, w.mount].filter(Boolean).join(" ") };
}

/** `93% full, 18.7 GiB / 20.0 GiB` */
export const diskAmount = (w: Pick<DiskWarning, "percent" | "used" | "total">) =>
  `${w.percent}% full, ${bytes(w.used, true)} / ${bytes(w.total, true)}`;

/** The fullest filesystem of a VM, or null when its guest agent doesn't say. */
export function vmDisk(vm: VmView): { mount: string; percent: number } | null {
  const fs = vm.usage === "live" ? vm.filesystems[0] : undefined;
  const pct = fs ? percent(fs.used, fs.total) : null;
  return fs && pct !== null ? { mount: fs.mount, percent: pct } : null;
}

/** Why there's no usage for a VM. */
export const NO_USAGE: Record<Exclude<VmUsage, "live">, string> = {
  stopped: "Stopped, so its usage isn't known.",
  waiting: "Waiting for its guest agent.",
  "no-permission": "No usage: Atlas's Proxmox role lacks VM.GuestAgent.Audit.",
  "no-agent": "No usage from its guest agent.",
};
