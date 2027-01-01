import type { ReactNode } from "react";
import { CheckButton, checkedText, EnableNotice } from "@/components/check-updates";
import { CtTable } from "@/components/ct-table";
import type { PageProps } from "@/components/page";
import { boxClass, PageHeader, UsageBar } from "@/components/parts";
import { RouteLink } from "@/components/route-link";
import { ChartHead, Sparkline } from "@/components/usage-chart";
import { useHistory } from "@/hooks/use-history";
import type { Overview } from "@/lib/api";
import { bytes, percent } from "@/lib/format";
import { PAGE_TITLE, pagePath } from "@/lib/route";
import { checksOf } from "@/lib/status";
import { cn } from "@/lib/utils";

export function ContainersPage(props: PageProps & { open?: number }) {
  const { overview, now } = props;
  return (
    <>
      <PageHeader title={PAGE_TITLE.containers} sub={checkedText(overview, now)} action={<CheckButton {...props} />} />
      <EnableNotice overview={overview} onEnableUpdates={props.onEnableUpdates} className="mb-4" />
      <HostStrip overview={overview} />
      {overview.cts.length ? (
        <CtTable cts={overview.cts} limits={overview.disk.thresholds} checks={checksOf(overview)} open={props.open} atlas={props.atlas} onAction={props.onAction} />
      ) : (
        <p className={cn(boxClass, "p-4 text-muted-foreground")}>
          {overview.proxmoxError ? "Atlas can't list the containers until it can read Proxmox." : "This host has no containers yet. New ones show up here."}
        </p>
      )}
    </>
  );
}

/** The host at a glance. CPU and memory show their last day, and lead to the full charts. */
function HostStrip({ overview: { host, cts, disk } }: { overview: Overview }) {
  const history = useHistory(null, "day");
  const storage = host?.storage;
  const running = cts.filter((c) => c.status === "running").length;
  return (
    <section aria-label="Host" className={cn(boxClass, "mb-4 grid grid-cols-2 overflow-hidden *:border-border *:px-4 *:py-3 max-lg:*:nth-[even]:border-l max-lg:*:nth-[n+3]:border-t lg:grid-cols-4 lg:*:not-first:border-l max-split:[&_p]:flex-col max-split:[&_p]:gap-0 max-split:[&_p>span]:text-left")}>
      <ToHost label="CPU" value={host ? `${Math.round(host.cpu * 100)}% of ${host.cpus} cores` : "–"}>
        <Sparkline history={history} metric="cpu" />
      </ToHost>
      <ToHost label="Memory" value={host ? `${bytes(host.memUsed)} of ${bytes(host.memTotal)}` : "–"}>
        <Sparkline history={history} metric="mem" />
      </ToHost>
      <UsageBar
        label="Storage"
        text={storage ? `${bytes(storage.used)} of ${bytes(storage.total)}` : null}
        pct={storage ? percent(storage.used, storage.total) : null}
        limits={disk.thresholds}
        note={disk.overcommit && `Overcommitted: ${bytes(disk.overcommit.allocated)} allotted`}
      />
      <UsageBar label="Running" text={host ? `${running} of ${cts.length} containers` : null} pct={host ? percent(running, cts.length) : null} plain />
    </section>
  );
}

const ToHost = ({ label, value, children }: { label: string; value: string; children: ReactNode }) => (
  <RouteLink to={pagePath("host")} aria-label={`${label} ${value}. Show history.`} className="hover:bg-muted focus-visible:-outline-offset-2">
    <ChartHead title={label}>{value}</ChartHead>
    {children}
  </RouteLink>
);
