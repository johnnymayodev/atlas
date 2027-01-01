import { Facts } from "@/components/parts";
import type { CtView } from "@/lib/api";
import { duration } from "@/lib/format";

const RESTORE = { snapshot: "Snapshot", vzdump: "Full backup" };

/** Whether the CT runs, in words. */
export function CtRunning({ ct }: { ct: CtView }) {
  return (
    <p className="text-xs text-muted-foreground">
      CT {ct.id}, {ct.ip && `${ct.ip}, `}
      {ct.outageWarning !== null && "critical, "}
      {ct.status ?? "state unknown"}
      {ct.status === "running" && ct.uptime !== null && ` for ${duration(ct.uptime)}`}
    </p>
  );
}

export function CtFacts({ ct }: { ct: CtView }) {
  return (
    <Facts
      items={[
        ["ID", `CT ${ct.id}`],
        ["Address", ct.ip],
        ["Cores", ct.cpus ? String(ct.cpus) : null],
        ["Restore by", ct.managed?.restoreMethod ? RESTORE[ct.managed.restoreMethod] : null],
      ]}
    />
  );
}
