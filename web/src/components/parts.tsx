// Small pieces used by both the overview and the CT page.
import type { ReactNode } from "react";
import { Meter } from "@/components/ui/meter";
import type { EventView } from "@/lib/api";
import { ago } from "@/lib/format";

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="text-lg font-semibold">{title}</h2>
        {aside && <div className="text-xs text-muted-foreground">{aside}</div>}
      </div>
      {children}
    </section>
  );
}

export function Stat({ label, value, sub, pct }: { label: string; value: string; sub?: string; pct?: number | null }) {
  return (
    <div className="flex flex-col gap-1 rounded-lg border bg-card p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="flex flex-1 flex-col gap-2">
        <span className="font-semibold tabular-nums">{value}</span>
        {sub && <span className="text-xs text-muted-foreground tabular-nums">{sub}</span>}
        {pct != null && (
          <div className="mt-auto">
            <Meter value={pct} label={label} />
          </div>
        )}
      </dd>
    </div>
  );
}

export function StatGrid({ children }: { children: ReactNode }) {
  return <dl className="grid grid-cols-2 gap-3 @2xl:grid-cols-4">{children}</dl>;
}

export function History({ events, now, name }: { events: EventView[]; now: number; name?: (ct: number) => string }) {
  if (!events.length) return <p className="text-sm text-muted-foreground">Nothing yet. Checks, updates and power actions show up here.</p>;
  return (
    <ul className="divide-y text-sm">
      {events.map((e) => (
        <li key={e.id} className="flex flex-col gap-x-4 py-3 first:pt-0 last:pb-0 @md:flex-row">
          <time
            dateTime={new Date(e.at).toISOString()}
            title={new Date(e.at).toLocaleString()}
            className="w-24 shrink-0 text-muted-foreground tabular-nums"
          >
            {ago(e.at, now)}
          </time>
          <span className="min-w-0 wrap-anywhere">
            {name && e.ct !== 0 && <span className="font-medium">{name(e.ct)}: </span>}
            {e.message}
          </span>
        </li>
      ))}
    </ul>
  );
}
