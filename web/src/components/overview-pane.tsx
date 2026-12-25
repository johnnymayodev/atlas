import { CtCallout } from "@/components/ct/ct-callout";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { Atlas } from "@/hooks/use-atlas";
import type { Overview } from "@/lib/api";
import { ago, bytes, duration, percent } from "@/lib/format";
import { canOfferUpdate, ctName, decision } from "@/lib/status";
import type { ActionRequest } from "./action-dialog";
import { History, Section, Stat, StatGrid } from "./parts";

export function OverviewPane({ overview, atlas, now, onAction, onEnableUpdates }: {
  overview: Overview;
  atlas: Atlas;
  now: number;
  onAction: (a: ActionRequest) => void;
  onEnableUpdates: () => void;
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
      {!overview.dockerUpdatesEnabled && !overview.proxmoxError && (
        <Notice
          tone="info"
          actions={
            <Button size="sm" variant="secondary" onClick={onEnableUpdates}>
              Enable Docker updates
            </Button>
          }
        >
          Docker image checks and one-click updates aren't connected yet. Run one command on your Proxmox host to enable
          them.
        </Notice>
      )}
      {open.length > 0 && (
        <div className="flex flex-col gap-2">
          {open.map((c) => (
            <CtCallout key={c.id} ct={c} atlas={atlas} now={now} onAction={onAction} />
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
          label={storage?.name ?? "Storage"}
          value={storage ? `${bytes(storage.used)} of ${bytes(storage.total)}` : "–"}
          pct={storage && percent(storage.used, storage.total)}
        />
        <Stat
          label="Updates"
          value={
            !overview.dockerUpdatesEnabled
              ? "Not enabled"
              : overview.lastCheck === null
                ? "Not checked"
                : updates === 0
                  ? "None"
                  : `${updates} CT${updates === 1 ? "" : "s"}`
          }
          sub={
            !overview.dockerUpdatesEnabled
              ? "Optional · 1 host command"
              : overview.lastCheck === null
                ? "Press Check now"
                : `Checked ${ago(overview.lastCheck, now)}`
          }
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
