// Small pieces that several pages use.
import type { ReactNode } from "react";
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

/** Labels and values. Leaves out what isn't known. */
export function Facts({ items }: { items: [label: string, value: string | null][] }) {
  return (
    <dl className="flex flex-col gap-3 text-sm tabular-nums">
      {items.map(
        ([label, value]) =>
          value && (
            <div key={label} className="flex justify-between gap-4">
              <dt className="shrink-0 text-muted-foreground">{label}</dt>
              <dd className="text-right wrap-anywhere">{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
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
