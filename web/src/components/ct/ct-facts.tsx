import type { CtView } from "@/lib/api";
import { duration } from "@/lib/format";

const RESTORE = { snapshot: "Snapshot", vzdump: "Full backup" };

/** One line under the CT's name. */
export function CtSubtitle({ ct }: { ct: CtView }) {
  return (
    <p className="text-sm text-muted-foreground">
      CT {ct.id}
      {ct.ip && ` · ${ct.ip}`}
      {ct.status && ` · ${ct.status}`}
      {ct.status === "running" && ct.uptime !== null && ` for ${duration(ct.uptime)}`}
    </p>
  );
}

export function CtFacts({ ct }: { ct: CtView }) {
  const up = ct.status === "running";
  const facts: [label: string, value: string | null][] = [
    ["ID", `CT ${ct.id}`],
    ["Address", ct.ip],
    ["State", ct.status ?? "Unknown"],
    ["Uptime", up && ct.uptime !== null ? duration(ct.uptime) : null],
    ["Cores", ct.cpus ? String(ct.cpus) : null],
    ["Restore point", ct.managed?.restoreMethod ? RESTORE[ct.managed.restoreMethod] : null],
  ];
  return (
    <dl className="flex flex-col gap-3 text-sm tabular-nums">
      {facts.map(
        ([label, value]) =>
          value && (
            <div key={label} className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{label}</dt>
              <dd className="text-right wrap-anywhere first-letter:uppercase">{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}
