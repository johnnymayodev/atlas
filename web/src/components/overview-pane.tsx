import type { Overview } from "@/lib/api";
import { ago, bytes, duration, percent } from "@/lib/format";
import { canOfferUpdate, ctName, decision } from "@/lib/status";
import type { ActionRequest } from "./action-dialog";
import { History, RestoreNotice, Section, Stat, StatGrid } from "./parts";

export function OverviewPane({ overview, now, onAction }: {
  overview: Overview;
  now: number;
  onAction: (a: ActionRequest) => void;
}) {
  const { host, cts } = overview;
  const updates = cts.filter(canOfferUpdate).length;
  const open = cts.filter((c) => decision(c));
  const storage = host?.storage;
  const nameOf = (id: number) => ctName(cts.find((c) => c.id === id) ?? { id, name: "" });

  return (
    <div className="flex flex-col gap-6">
      <header>
        <h1 className="text-xl font-semibold">Overview</h1>
        {host && <p className="text-sm text-muted-foreground">Host up {duration(host.uptime)}</p>}
      </header>
      {open.length > 0 && (
        <div className="flex flex-col gap-2">
          {open.map((c) => (
            <RestoreNotice key={c.id} ct={c} now={now} onAction={onAction} />
          ))}
        </div>
      )}
      <StatGrid>
        <Stat label="Host CPU" value={host ? `${Math.round(host.cpu * 100)}%` : "–"} pct={host && Math.round(host.cpu * 100)} />
        <Stat
          label="Host memory"
          value={host ? `${bytes(host.memUsed)} of ${bytes(host.memTotal)}` : "–"}
          pct={host && percent(host.memUsed, host.memTotal)}
        />
        <Stat
          label={storage?.name ?? "local-lvm"}
          value={storage ? `${bytes(storage.used)} of ${bytes(storage.total)}` : "–"}
          pct={storage && percent(storage.used, storage.total)}
        />
        <Stat
          label="Updates"
          value={overview.lastCheck === null ? "Not checked" : updates === 0 ? "None" : `${updates} CT${updates === 1 ? "" : "s"}`}
          sub={overview.lastCheck === null ? "Press Check now" : `Checked ${ago(overview.lastCheck, now)}`}
        />
      </StatGrid>
      <Section title="Recent activity">
        {/* On phones the container list comes next, so keep this short. */}
        <div className="max-split:[&_li:nth-child(n+6)]:hidden">
          <History events={overview.events} now={now} name={nameOf} />
        </div>
      </Section>
    </div>
  );
}
