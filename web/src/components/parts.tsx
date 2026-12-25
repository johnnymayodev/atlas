// Small pieces used by both the overview and the CT page.
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Meter } from "@/components/ui/meter";
import { Notice } from "@/components/ui/notice";
import type { CtView, EventView } from "@/lib/api";
import { ago } from "@/lib/format";
import { ctName, decision } from "@/lib/status";
import type { ActionRequest } from "./action-dialog";

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="text-sm font-semibold">{title}</h2>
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
    <ul className="divide-y rounded-lg border bg-card text-sm">
      {events.map((e) => (
        <li key={e.id} className="flex flex-col gap-x-4 px-4 py-2.5 @md:flex-row">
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

/** The open restore point of a CT, with Keep and Roll back. */
export function RestoreNotice({ ct, now, onAction }: { ct: CtView; now: number; onAction: (a: ActionRequest) => void }) {
  const d = decision(ct);
  if (!d) return null;
  return (
    <Notice
      tone={d.tone}
      actions={
        <>
          <Button size="sm" variant={d.tone === "info" ? "default" : "secondary"} onClick={() => onAction({ kind: "keep", id: ct.id })}>
            {d.keepLabel}
          </Button>
          {d.rollback && (
            <Button size="sm" variant={d.tone === "bad" ? "default" : "secondary"} onClick={() => onAction({ kind: "rollback", id: ct.id })}>
              Roll back
            </Button>
          )}
        </>
      }
    >
      <p>
        <span className="font-medium">{ctName(ct)}</span> {d.text}
      </p>
      {d.tone === "bad" && ct.managed?.job?.message && <p>{ct.managed.job.message}</p>}
      <p className="text-xs text-muted-foreground">
        {d.restore.kind === "vzdump" ? "Backup" : "Snapshot"} <span className="font-mono">{d.restore.name}</span>
        {d.restore.created !== null && ` from ${ago(d.restore.created * 1000, now)}`} is on disk.
      </p>
    </Notice>
  );
}
