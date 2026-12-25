import { Facts } from "@/components/parts";
import { UsageBars } from "@/components/usage-bars";
import type { Overview } from "@/lib/api";
import { ago, bytes, percent } from "@/lib/format";

export function HostUsage({ host }: { host: Overview["host"] }) {
  const storage = host?.storage;
  return (
    <UsageBars
      items={[
        { label: "CPU", text: host && `of ${host.cpus} cores`, pct: host && Math.round(host.cpu * 100) },
        { label: "Memory", text: host && `${bytes(host.memUsed)} of ${bytes(host.memTotal)}`, pct: host && percent(host.memUsed, host.memTotal) },
        {
          label: storage?.name ?? "Storage",
          text: storage ? `${bytes(storage.used)} of ${bytes(storage.total)}` : null,
          pct: storage ? percent(storage.used, storage.total) : null,
        },
      ]}
    />
  );
}

export function HostFacts({ overview, now }: { overview: Overview; now: number }) {
  const { host, cts } = overview;
  return (
    <Facts
      items={[
        ["Containers", host && `${cts.filter((c) => c.status === "running").length} of ${cts.length} running`],
        ["Processor", host && host.cpuModel],
        ["Proxmox", host && host.pveVersion],
        ["Docker updates", overview.dockerUpdatesEnabled ? "Enabled" : "Not enabled"],
        ["Last check", overview.lastCheck === null ? null : ago(overview.lastCheck, now)],
      ]}
    />
  );
}
