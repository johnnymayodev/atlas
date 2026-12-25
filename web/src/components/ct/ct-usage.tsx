import { UsageBars } from "@/components/usage-bars";
import type { CtView } from "@/lib/api";
import { bytes, percent } from "@/lib/format";

export function CtUsage({ ct }: { ct: CtView }) {
  if (ct.status !== null && ct.status !== "running") {
    return <p className="text-sm text-muted-foreground">Nothing to show while it's {ct.status}.</p>;
  }
  const amount = (used: number | null, total: number | null) =>
    used !== null && total ? `${bytes(used)} of ${bytes(total)}` : null;
  return (
    <UsageBars
      items={[
        {
          label: "CPU",
          text: ct.cpus ? `of ${ct.cpus} core${ct.cpus === 1 ? "" : "s"}` : null,
          pct: ct.cpu === null ? null : Math.min(100, Math.round(ct.cpu * 100)),
        },
        { label: "Memory", text: amount(ct.mem, ct.maxmem), pct: percent(ct.mem, ct.maxmem) },
        { label: "Root disk", text: amount(ct.disk, ct.maxdisk), pct: percent(ct.disk, ct.maxdisk) },
      ]}
    />
  );
}
