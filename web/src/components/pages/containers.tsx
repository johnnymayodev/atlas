import { CircleCheck, CircleDashed, CircleX, TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { CheckButton, CheckedText, EnableNotice } from "@/components/check-updates";
import { CtTable } from "@/components/ct-table";
import type { PageProps } from "@/components/page";
import { boxClass, PageHeader, UsageBar } from "@/components/parts";
import { RouteLink } from "@/components/route-link";
import { ChartHead, Sparkline } from "@/components/usage-chart";
import { useHistory } from "@/hooks/use-history";
import type { Overview } from "@/lib/api";
import { bytes, percent } from "@/lib/format";
import { PAGE_TITLE, pagePath } from "@/lib/route";
import type { CtFilter } from "@/lib/ct-list";
import { checksOf, isProblem, isStale, needsAttention } from "@/lib/status";
import { cn } from "@/lib/utils";

export function ContainersPage(props: PageProps & { open?: number }) {
  const { overview, now } = props;
  const [filter, setFilter] = useState<CtFilter>("all");
  const showAttention = () => {
    setFilter("attention");
    document.getElementById("ct-filters")?.scrollIntoView({ block: "nearest" });
  };
  return (
    <>
      <PageHeader title={PAGE_TITLE.containers} sub={<CheckedText overview={overview} now={now} />} action={<CheckButton {...props} />} />
      <EnableNotice overview={overview} onEnableUpdates={props.onEnableUpdates} className="mb-4" />
      <HostStrip overview={overview} now={now} onAttention={showAttention} />
      {overview.cts.length ? (
        <CtTable cts={overview.cts} limits={overview.disk.thresholds} checks={checksOf(overview)} open={props.open} filter={filter} onFilter={setFilter} atlas={props.atlas} onAction={props.onAction} />
      ) : (
        <p className={cn(boxClass, "p-4 text-muted-foreground")}>
          {overview.proxmoxError ? "Atlas can't list the containers until it can read Proxmox." : "This host has no containers yet. New ones show up here."}
        </p>
      )}
    </>
  );
}

/** The host at a glance. CPU and memory show their last day, and lead to the full charts. The last cell is the verdict on the containers. */
function HostStrip({ overview, now, onAttention }: { overview: Overview; now: number; onAttention: () => void }) {
  const { host, cts, disk } = overview;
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
      <div>
        <p className="mb-1.5 flex justify-between gap-2">
          <span className="text-muted-foreground">Running</span>
          <span className="text-right">{host ? `${running} of ${cts.length} containers` : "–"}</span>
        </p>
        <Verdict overview={overview} now={now} onAttention={onAttention} />
      </div>
    </section>
  );
}

const ToHost = ({ label, value, children }: { label: string; value: string; children: ReactNode }) => (
  <RouteLink to={pagePath("host")} aria-label={`${label} ${value}. Show history.`} className="hover:bg-muted focus-visible:-outline-offset-2">
    <ChartHead title={label}>{value}</ChartHead>
    {children}
  </RouteLink>
);

const VERDICT = "flex items-center gap-1.5 font-semibold";
const PRESS = "rounded-xs text-left hover:underline max-split:-my-2.5 max-split:min-h-11";

/**
 * One line on all containers: how many have a problem, and how many wait for a review, which is an update or a
 * decision. It only says there are no problems when a recent check backs that up.
 */
function Verdict({ overview, now, onAttention }: { overview: Overview; now: number; onAttention: () => void }) {
  const need = overview.cts.filter((c) => needsAttention(c, overview.disk.thresholds));
  const problems = need.filter((c) => isProblem(c, overview.disk.thresholds)).length;
  const review = need.length - problems;
  const checks = checksOf(overview);
  const fresh = checks === "checked" && !isStale(overview.lastCheck!, now) && !overview.proxmoxError;
  if (problems) {
    return (
      <button type="button" onClick={onAttention} className={cn(VERDICT, PRESS, "text-destructive")}>
        <CircleX aria-hidden className="size-4 shrink-0" />
        <span>
          {problems} problem{problems === 1 ? "" : "s"}
          {review > 0 && <span className="font-normal text-foreground">, {review} more to review</span>}
        </span>
      </button>
    );
  }
  if (review) {
    return (
      <button type="button" onClick={onAttention} className={cn(VERDICT, PRESS, "text-warning")}>
        <TriangleAlert aria-hidden className="size-4 shrink-0" />
        <span>
          {fresh && <span className="font-normal text-foreground">No problems, </span>}
          {review} to review
        </span>
      </button>
    );
  }
  if (fresh) {
    return (
      <p className={cn(VERDICT, "text-success")}>
        <CircleCheck aria-hidden className="size-4 shrink-0" />
        Nothing needs attention
      </p>
    );
  }
  return (
    <p className={cn(VERDICT, "font-normal text-muted-foreground")}>
      <CircleDashed aria-hidden className="size-4 shrink-0" />
      {overview.proxmoxError ? "Can't read Proxmox" : checks === "unpaired" ? "Apps aren't checked yet" : checks === "unchecked" ? "Not checked yet" : "The last check is old"}
    </p>
  );
}
