import { CircleX, Monitor } from "lucide-react";
import { VmHistory } from "@/components/ct/ct-history";
import { CtJob } from "@/components/ct/ct-job";
import { GuestCharts } from "@/components/ct/ct-usage";
import type { PageProps } from "@/components/page";
import { Panel } from "@/components/panel";
import { Facts, Section } from "@/components/parts";
import { SystemPackages } from "@/components/system-packages";
import { RangePicker } from "@/components/usage-chart";
import { VmDisks } from "@/components/vm/vm-disks";
import type { DiskWarning } from "@/lib/api";
import { LEVEL_TEXT } from "@/lib/disk";
import { bytes, duration } from "@/lib/format";
import { canOfferApt, isActive, vmName } from "@/lib/status";

/** One VM, like a container's panel. Atlas doesn't check its apps or turn it on and off, so there's nothing about those. */
export function VmPanel({ id, onClose, overview, atlas, now, range, onRange, onAction }: PageProps & { id: number; onClose: () => void }) {
  const vm = overview.vms.find((v) => v.id === id);
  if (!vm) {
    return (
      <Panel key={id} title={`VM ${id}`} onClose={onClose}>
        <p className="text-muted-foreground">
          {overview.proxmoxError || overview.vmsError
            ? `Atlas can't tell whether there's a VM with ID ${id} until it can read Proxmox.`
            : `There's no VM with ID ${id}.`}
        </p>
      </Panel>
    );
  }
  const low = overview.disk.warnings.filter((w) => w.kind === "vm" && w.id === id);
  const sub = (
    <p className="text-xs text-muted-foreground">
      VM {id}, {vm.status}
      {vm.status === "running" && vm.uptime !== null && ` for ${duration(vm.uptime)}`}
    </p>
  );
  return (
    <Panel key={id} icon={<Monitor aria-hidden className="size-5" />} title={vmName(vm)} sub={sub} working={isActive(vm.job)} onClose={onClose}>
      {low.length > 0 && <LowDisks warnings={low} />}
      {vm.job && <CtJob ct={vm} error={atlas.jobErrors[id]} />}
      {overview.dockerUpdatesEnabled && (
        <SystemPackages
          blocked={vm.status === "running" ? null : "Start the VM in Proxmox to update its packages."}
          disabled={!canOfferApt(vm, true)}
          onUpdate={() => onAction({ kind: "apt", id })}
        />
      )}
      <Section title="Usage" aside={<RangePicker range={range} onRange={onRange} />}>
        <GuestCharts of={`vms/${id}`} guest={vm} now={now} range={range} />
        <p className="text-xs text-muted-foreground">Memory can include the VM's own file cache.</p>
        <VmDisks vm={vm} overview={overview} />
      </Section>
      <Section title="Details">
        <Facts
          items={[
            ["ID", `VM ${id}`],
            ["Cores", vm.cpus ? String(vm.cpus) : null],
            ["Boot disk", vm.maxdisk ? bytes(vm.maxdisk) : "None"],
          ]}
        />
      </Section>
      <Section title="Activity">
        <VmHistory vm={vm} now={now} />
      </Section>
    </Panel>
  );
}

/** The filesystems that are getting full, and what to do about it. */
function LowDisks({ warnings }: { warnings: DiskWarning[] }) {
  return (
    <div>
      {warnings.some((w) => w.level === "critical") && (
        <p className="mb-0.5 flex items-center gap-1.5 text-sm font-semibold text-destructive">
          <CircleX aria-hidden className="size-4 shrink-0" />
          Disk almost full
        </p>
      )}
      {warnings.map((w) => (
        <p key={w.mount} className={`wrap-anywhere ${LEVEL_TEXT[w.level]}`}>
          {w.mount} is {w.percent}% full, with {bytes(w.total - w.used)} left.
        </p>
      ))}
      <p className="text-muted-foreground">Free up space inside the VM, or make the disk larger in Proxmox.</p>
    </div>
  );
}
