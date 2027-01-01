// Which disks are getting full: the root disks of running CTs, the filesystems
// of VMs whose guest agent answers, and the host's storage. Pure, so the rules
// can be tested without Proxmox. ops.ts collects the numbers.
import type { DiskLevel, DiskReport, DiskThresholds, DiskWarning, VmView } from "./api-types";
import type { CtSummary, StorageStatus } from "./proxmox";

/** Whole percent, rounded down, so a disk never shows as 80% before it counts as 80%. */
export function diskPercent(used: number, total: number): number {
  return total > 0 ? Math.floor((used * 100) / total) : 0;
}

export function diskLevel(percent: number, t: DiskThresholds): DiskLevel | null {
  if (percent >= t.critical) return "critical";
  return percent >= t.warn ? "warning" : null;
}

/** Every disk at or above a threshold, the fullest first. */
export function diskReport(
  found: { cts: CtSummary[]; vms: VmView[]; storage: StorageStatus | null },
  thresholds: DiskThresholds,
): DiskReport {
  const { cts, vms, storage } = found;
  const warnings: DiskWarning[] = [];
  const add = (of: Pick<DiskWarning, "kind" | "id" | "name" | "mount">, used: number, total: number) => {
    const percent = diskPercent(used, total);
    const level = diskLevel(percent, thresholds);
    if (level) warnings.push({ ...of, level, used, total, percent });
  };
  if (storage) add({ kind: "storage", id: null, name: storage.storage, mount: null }, storage.used, storage.total);
  for (const ct of cts) {
    // Proxmox can't look into a CT that is off.
    if (ct.status === "running") add({ kind: "ct", id: ct.vmid, name: ct.name, mount: null }, ct.disk, ct.maxdisk);
  }
  for (const vm of vms) {
    for (const fs of vm.filesystems) add({ kind: "vm", id: vm.id, name: vm.name, mount: fs.mount }, fs.used, fs.total);
  }
  warnings.sort((a, b) => b.percent - a.percent);

  // Plain LVM reserves a disk in full, so its guests can't be promised more than there is.
  const thin = storage !== null && storage.total > 0 && storage.type !== "lvm";
  const allocated = [...cts, ...vms].reduce((sum, g) => sum + g.maxdisk, 0);
  return {
    thresholds,
    warnings,
    overcommit: thin && allocated > storage.total ? { allocated, total: storage.total } : null,
  };
}
