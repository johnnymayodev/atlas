import { Meter } from "@/components/ui/meter";

/** Null when Proxmox couldn't be read. */
export type Usage = { label: string; text: string | null; pct: number | null };

export function UsageBars({ items }: { items: Usage[] }) {
  return (
    <dl className="flex flex-col gap-4 text-sm tabular-nums">
      {items.map(({ label, text, pct }) => (
        <div key={label} className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-2">
          <dt className="font-medium">{label}</dt>
          <dd>
            {pct === null ? "–" : `${pct}%`}
            {text && <span className="text-muted-foreground"> {pct === null || text.startsWith("of") ? text : `(${text})`}</span>}
          </dd>
          <dd className="col-span-2">{pct !== null && <Meter value={pct} label={label} />}</dd>
        </div>
      ))}
    </dl>
  );
}
