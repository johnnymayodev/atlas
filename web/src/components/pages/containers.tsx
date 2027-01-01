import { CircleCheck, CircleDashed, CircleX, TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { CheckButton, CheckedText, EnableNotice } from "@/components/check-updates";
import { CtTable } from "@/components/ct-table";
import { DiskLink } from "@/components/disk-notices";
import type { PageProps } from "@/components/page";
import { boxClass, PageHeader, UsageBar } from "@/components/parts";
import { RouteLink } from "@/components/route-link";
import { ChartHead, Sparkline } from "@/components/usage-chart";
import { useHistory } from "@/hooks/use-history";
import type { Overview } from "@/lib/api";
import { ago, bytes, percent } from "@/lib/format";
import { PAGE_TITLE, pagePath } from "@/lib/route";
import type { CtFilter } from "@/lib/ct-list";
import { checksOf, ctStatus, hasNote, isProblem, isStale, needsAttention } from "@/lib/status";
import { cn } from "@/lib/utils";

export function ContainersPage(props: PageProps & { open?: number }) {
  const { overview, now } = props;
  const [filter, setFilter] = useState<CtFilter>("all");
  const showAttention = () => {
    setFilter("attention");
    document.getElementById("ct-filters")?.scrollIntoView({ block: "start" });
  };
  return (
    <>
      <PageHeader title={PAGE_TITLE.containers} sub={<CheckedText overview={overview} now={now} />} action={<CheckButton {...props} />} />
      <EnableNotice overview={overview} onEnableUpdates={props.onEnableUpdates} className="mb-4" />
      <HostStrip overview={overview} now={now} away={props.atlas.loadError !== null} onAttention={showAttention} />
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
function HostStrip({ overview, now, away, onAttention }: { overview: Overview; now: number; away: boolean; onAttention: () => void }) {
  const { host, cts, disk } = overview;
  const history = useHistory(null, "day");
  const storage = host?.storage;
  const running = cts.filter((c) => c.status === "running").length;
  return (
    <section aria-label="Host" className={cn(boxClass, "mb-4 grid grid-cols-2 overflow-hidden *:border-border *:px-4 *:py-3 max-lg:*:nth-[even]:border-l max-lg:*:nth-[n+3]:border-t lg:grid-cols-4 lg:*:not-first:border-l max-split:[&_p.justify-between]:flex-col max-split:[&_p.justify-between]:gap-0 max-split:[&_p.justify-between>span]:text-left max-split:*:nth-[-n+2]:border-t max-split:*:nth-3:col-span-2 max-split:*:last:order-first max-split:*:last:col-span-2 max-split:*:last:border-t-0! max-split:*:last:border-l-0!")}>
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
        <Verdict overview={overview} now={now} away={away} onAttention={onAttention} />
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
function Verdict({ overview, now, away, onAttention }: { overview: Overview; now: number; away: boolean; onAttention: () => void }) {
  const need = overview.cts.filter((c) => needsAttention(c, overview.disk.thresholds));
  const problems = need.filter((c) => isProblem(c, overview.disk.thresholds)).length;
  const review = need.length - problems;
  const checks = checksOf(overview);
  const fresh = checks === "checked" && !isStale(overview.lastCheck!, now) && !overview.proxmoxError && !away;
  // The disks of VMs and the storage aren't in the table, so they aren't in its counts. They get their own line, which leads to them.
  const others = overview.disk.warnings.filter((w) => w.level === "critical" && w.kind !== "ct");
  const otherDisks = others.length > 0 && (
    <p className={cn(VERDICT, "text-destructive", problems > 0 && "mt-1 font-normal")}>
      {!problems && <CircleX aria-hidden className="size-4 shrink-0" />}
      <span>
        {problems ? "Also almost full: " : "Almost full: "}
        <DiskLink warning={others[0]!} cts={overview.cts}>
          {others.length > 1 ? `${others.length} disks outside the containers` : undefined}
        </DiskLink>
      </span>
    </p>
  );
  if (away) {
    return (
      <p className={cn(VERDICT, "font-normal text-muted-foreground")}>
        <CircleDashed aria-hidden className="size-4 shrink-0" />
        Atlas isn't answering
      </p>
    );
  }
  if (problems) {
    return (
      <>
        <button type="button" onClick={onAttention} className={cn(VERDICT, PRESS, "text-destructive")}>
          <CircleX aria-hidden className="size-4 shrink-0" />
          <span>
            {problems} problem{problems === 1 ? "" : "s"}
            {review > 0 && <span className="font-normal text-foreground">, {review} more to review</span>}
          </span>
        </button>
        {otherDisks}
      </>
    );
  }
  if (review) {
    return (
      <>
        {otherDisks}
        <button type="button" onClick={onAttention} className={cn(VERDICT, PRESS, "text-warning", otherDisks && "mt-1")}>
          <TriangleAlert aria-hidden className="size-4 shrink-0" />
          <span>
            {fresh && !otherDisks && <span className="font-normal text-foreground">No problems, </span>}
            {review} to review
          </span>
        </button>
      </>
    );
  }
  if (otherDisks) return otherDisks;
  // Amber, but nothing to do: still not a green line.
  const noted = overview.cts.filter(hasNote);
  const unchecked = noted.filter((c) => ctStatus(c).text === "Couldn't check").length;
  const stopped = noted.length - unchecked;
  const notes = [unchecked && `${unchecked} not fully checked`, stopped && `${stopped} app${stopped === 1 ? "" : "s"} stopped`].filter(Boolean).join(", ");
  if (fresh && notes) {
    return (
      <p className={cn(VERDICT, "font-normal")}>
        <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" />
        No problems, {notes}
      </p>
    );
  }
  if (fresh) {
    return (
      <p className={cn(VERDICT, "text-success")}>
        <CircleCheck aria-hidden className="size-4 shrink-0" />
        <span>
          Nothing needs attention
          {/* App health is only as new as the last check. */}
          {now - overview.lastCheck! > 3600_000 && <span className="font-normal text-muted-foreground">, as of {ago(overview.lastCheck!, now)}</span>}
        </span>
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
