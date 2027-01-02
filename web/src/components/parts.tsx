// Small pieces that several pages use.
import type { ReactNode } from "react";
import { CtLink, VmLink } from "@/components/route-link";
import { Meter } from "@/components/ui/meter";
import type { CtView, DiskThresholds, EventView, VmView } from "@/lib/api";
import { LEVEL_TEXT, usageLevel } from "@/lib/disk";
import { ago } from "@/lib/format";
import { withoutKept } from "@/lib/status";
import { cn } from "@/lib/utils";

/** The title of a page, what's new, and what to do on it. */
export function PageHeader({ title, sub, action }: { title: string; sub?: ReactNode; action?: ReactNode }) {
  return (
    <header className="mb-4 flex min-h-8 flex-wrap items-center justify-between gap-x-3.5 gap-y-2">
      {/* Alone on its line on a phone only when a line of text follows it. */}
      <h1 className={cn("text-xl/7 font-semibold", sub != null && sub !== false && "max-split:w-full")}>{title}</h1>
      {sub != null && sub !== false && <p className="mr-auto text-xs text-muted-foreground empty:hidden split:ml-auto split:mr-0">{sub}</p>}
      {action}
    </header>
  );
}

export const boxClass = "min-w-0 rounded-lg border bg-card";

/** A titled box on a page. */
/** With an `id`, a link elsewhere can scroll to it and put the keyboard there. */
export function Box({ id, title, icon, aside, className, children }: { id?: string; title: string; icon?: ReactNode; aside?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section id={id} tabIndex={id ? -1 : undefined} className={cn(boxClass, "scroll-mt-4 p-4", className)}>
      <Section title={title} icon={icon} aside={aside}>
        {children}
      </Section>
    </section>
  );
}

export function Section({ title, icon, aside, children }: { title: string; icon?: ReactNode; aside?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          {icon}
          {title}
        </h2>
        {aside && <div className="text-xs text-muted-foreground">{aside}</div>}
      </div>
      {children}
    </div>
  );
}

/** Labels and values. Leaves out what isn't known. */
export function Facts({ items }: { items: [label: string, value: string | null | undefined][] }) {
  return (
    <dl className="divide-y">
      {items.map(
        ([label, value]) =>
          value && (
            <div key={label} className="flex justify-between gap-4 py-1.5 first:pt-0 last:pb-0">
              <dt className="shrink-0 text-muted-foreground">{label}</dt>
              <dd className="text-right wrap-anywhere">{value}</dd>
            </div>
          ),
      )}
    </dl>
  );
}

/** A name and an amount with a bar below it. Values Atlas can't read show as "–". `limits` also marks the amount when it's too high. */
export function UsageBar({ label, text, pct, plain, limits, note }: {
  label: string;
  text: string | null;
  pct: number | null;
  plain?: boolean;
  limits?: DiskThresholds;
  note?: string | null;
}) {
  const level = limits ? usageLevel(pct, limits) : null;
  return (
    <div>
      <p className="mb-1.5 flex justify-between gap-2">
        <span className="text-muted-foreground">{label}</span>
        <span className={cn("text-right", level && ["font-semibold", LEVEL_TEXT[level]])}>{text ?? "–"}</span>
      </p>
      {pct !== null && <Meter value={pct} label={label} plain={plain} limits={limits} />}
      {note && <p className="mt-1.5 text-xs text-muted-foreground">{note}</p>}
    </div>
  );
}

/** `cts` and `vms` add the name of the one each event is about, as a link if it's still there. */
export function History({ events, now, cts, vms, empty }: {
  events: EventView[];
  now: number;
  cts?: CtView[];
  vms?: VmView[];
  /** What to say when there are none. */
  empty?: string;
}) {
  if (!events.length) return <p className="text-muted-foreground">{empty ?? `Nothing yet. ${cts ? "Checks, updates" : "Updates"} and power actions show up here.`}</p>;
  return (
    <ul className="divide-y">
      {events.map((e) => {
        const ct = cts?.find((c) => c.id === e.ct);
        const vm = vms?.find((v) => v.id === e.ct);
        return (
          <li key={e.id} className="flex justify-between gap-4 py-2.5 first:pt-0 last:pb-0">
            <div className="min-w-0 wrap-anywhere">
              {cts && e.ct !== 0 && <p>{ct ? <CtLink ct={ct} /> : vm ? <VmLink vm={vm} /> : <span className="font-semibold">{`CT ${e.ct}`}</span>}</p>}
              {/* The server writes events as sentences, and those about something that went wrong say "failed". */}
              <p className={cn(/\bfailed\b/i.test(e.message) ? "text-destructive" : cts && e.ct !== 0 && "text-muted-foreground")}>{withoutKept(e.message)}</p>
            </div>
            <time
              dateTime={new Date(e.at).toISOString()}
              title={new Date(e.at).toLocaleString()}
              className="shrink-0 text-xs text-muted-foreground"
            >
              {ago(e.at, now)}
            </time>
          </li>
        );
      })}
    </ul>
  );
}
