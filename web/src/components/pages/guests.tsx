import { CircleCheck, CircleDashed, CircleX, Clock, TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";
import { CheckButton, CheckedText, EnableNotice } from "@/components/check-updates";
import { GuestTable } from "@/components/guest-table";
import { DiskLink } from "@/components/disk-notices";
import type { PageProps } from "@/components/page";
import { boxClass, PageHeader, UsageBar } from "@/components/parts";
import { RouteLink } from "@/components/route-link";
import { Button } from "@/components/ui/button";
import { ChartHead, Sparkline } from "@/components/usage-chart";
import { useHistory } from "@/hooks/use-history";
import type { Overview } from "@/lib/api";
import { ago, bytes, percent } from "@/lib/format";
import { diskAmount, diskName } from "@/lib/disk";
import { PAGE_TITLE, pagePath } from "@/lib/route";
import type { GuestFilter } from "@/lib/guest-list";
import { checksOf, ctStatus, hasNote, isActive, isProblem, isStale, needsAttention, noContainersSeen, stillChecking } from "@/lib/status";
import { cn } from "@/lib/utils";

export function GuestsPage(props: PageProps & { open?: number }) {
  const { overview, now } = props;
  const [filter, setFilter] = useState<GuestFilter>("all");
  const showAttention = () => {
    setFilter("attention");
    document.getElementById("ct-filters")?.scrollIntoView({ block: "start" });
  };
  return (
    <>
      <PageHeader
        title={PAGE_TITLE.guests}
        sub={<CheckedText overview={overview} now={now} />}
        action={
          <div className="flex flex-wrap gap-2">
            {overview.dockerUpdatesEnabled && overview.cts.length + overview.vms.length > 0 && (
              <Button variant="secondary" onClick={() => props.onAction({ kind: "apt-many" })}>
                Update packages
              </Button>
            )}
            <CheckButton {...props} />
          </div>
        }
      />
      <EnableNotice overview={overview} onEnableUpdates={props.onEnableUpdates} className="mb-4" />
      <HostStrip overview={overview} now={now} away={props.atlas.loadError !== null} onAttention={showAttention} />
      {overview.vmsError && <p className="mb-4 text-muted-foreground">The VMs are missing, because Atlas can't read them from Proxmox: {overview.vmsError}</p>}
      {overview.cts.length || overview.vms.length ? (
        <GuestTable cts={overview.cts} vms={overview.vms} limits={overview.disk.thresholds} checks={checksOf(overview)} open={props.open} filter={filter} onFilter={setFilter} atlas={props.atlas} onAction={props.onAction} />
      ) : (
        <p className={cn(boxClass, "p-4 text-muted-foreground")}>
          {overview.proxmoxError ? "Atlas can't list the containers and VMs until it can read Proxmox." : "This host has no containers or VMs yet. New ones show up here."}
        </p>
      )}
    </>
  );
}

/** The host at a glance. CPU and memory show their last day, and lead to the full charts. The last cell is the verdict on the containers. */
function HostStrip({ overview, now, away, onAttention }: { overview: Overview; now: number; away: boolean; onAttention: () => void }) {
  const { host, cts, vms, disk } = overview;
  const history = useHistory("host", "day");
  const storage = host?.storage;
  const running = (guests: { status: string | null }[]) => guests.filter((g) => g.status === "running").length;
  return (
    <section aria-label="Host" className={cn(boxClass, "mb-4 grid grid-cols-2 overflow-hidden *:border-border *:px-4 *:py-3 @max-[50rem]:*:nth-[even]:border-l @max-[50rem]:*:nth-[n+3]:border-t @min-[50rem]:grid-cols-4 @min-[50rem]:*:not-first:border-l max-split:[&_p.justify-between]:flex-col max-split:[&_p.justify-between]:gap-0 max-split:[&_p.justify-between>span]:text-left max-split:*:nth-[-n+2]:border-t max-split:*:nth-3:col-span-2 max-split:*:last:order-first max-split:*:last:col-span-2 max-split:*:last:border-t-0! max-split:*:last:border-l-0!")}>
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
          <span className="text-right">
            {host ? `${running(cts)} of ${cts.length} containers` : "–"}
            {host && vms.length > 0 && <span className="block">{`${running(vms)} of ${vms.length} VMs`}</span>}
          </span>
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

const VERDICT = "flex items-start gap-1.5 font-semibold [&>svg]:mt-0.5";
const PRESS = "rounded-xs text-left hover:underline max-split:py-3";
// On a phone the room to press sticks out of the line, but not into a disk link next to it.
const UP = "max-split:-mt-2.5";
const DOWN = "max-split:-mb-2.5";

/**
 * One line on all containers: how many have a problem, and how many wait for a review, which is an update or a
 * decision. It only says there are no problems when a recent check backs that up.
 */
function Verdict({ overview, now, away, onAttention }: { overview: Overview; now: number; away: boolean; onAttention: () => void }) {
  const need = overview.cts.filter((c) => needsAttention(c, overview.disk.thresholds));
  const problems = need.filter((c) => isProblem(c, overview.disk.thresholds)).length;
  const review = need.length - problems;
  // Apps Atlas is looking at again, or that hadn't finished starting. Nobody knows yet whether they're fine.
  const waiting = overview.cts.filter(stillChecking).length;
  // One that's already counted as a problem or a review isn't counted again.
  const alsoWaiting = overview.cts.filter((c) => stillChecking(c) && !need.includes(c)).length;
  const missing = overview.cts.filter(noContainersSeen).length;
  const unmanaged = overview.cts.filter((c) => !c.managed && !c.self && c.status === "running").length;
  // "No problems" is about the apps Atlas checks. The others only have their power state and disk behind it.
  const unmanagedNote = unmanaged > 0 && (
    <p className="mt-1 text-muted-foreground">
      Apps in {unmanaged} running container{unmanaged === 1 ? " that isn't" : "s that aren't"} managed aren't checked
    </p>
  );
  const checks = checksOf(overview);
  const fresh = checks === "checked" && !isStale(overview.lastCheck!, now) && !overview.proxmoxError && !away;
  // The counts are about containers. The disks of VMs and the storage get their own line, which names them and leads to them.
  const others = overview.disk.warnings.filter((w) => w.level === "critical" && w.kind !== "ct");
  const otherDisks = others.length > 0 && (
    <p className={cn(VERDICT, "text-destructive", problems > 0 && "mt-1 font-normal")}>
      {!problems && <CircleX aria-hidden className="size-4 shrink-0" />}
      <span>
        {problems ? "Also almost full: " : "Almost full: "}
        {others.map((w, i) => (
          <span key={`${w.kind} ${w.id} ${w.mount}`} title={[diskName(w).detail, diskAmount(w)].filter(Boolean).join(": ")}>
            {i > 0 && ", "}
            <DiskLink warning={w} cts={overview.cts} /> {w.percent}%
          </span>
        ))}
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
        <button type="button" onClick={onAttention} className={cn(VERDICT, PRESS, UP, !otherDisks && DOWN, "text-destructive")}>
          <CircleX aria-hidden className="size-4 shrink-0" />
          <span>
            {problems} problem{problems === 1 ? "" : "s"}
            {review > 0 && <span className="font-normal text-foreground">, {review} more to review</span>}
            {missing > 0 && (
              <span className="font-normal text-foreground">
                {" "}
                ({missing} app{missing === 1 ? "" : "s"} not found)
              </span>
            )}
            {alsoWaiting > 0 && <span className="font-normal text-foreground">, still checking {alsoWaiting}</span>}
            {/* Before a check, the count is only about power and disks. */}
            {checks !== "checked" && <span className="font-normal text-foreground">{overview.checking ? ", checking apps…" : ", apps not checked"}</span>}
          </span>
        </button>
        {otherDisks}
      </>
    );
  }
  if (review) {
    const calm = fresh && !otherDisks && !waiting && !missing;
    return (
      <>
        {otherDisks}
        <button type="button" onClick={onAttention} className={cn(VERDICT, PRESS, DOWN, otherDisks ? "mt-1" : UP, "text-warning")}>
          <TriangleAlert aria-hidden className="size-4 shrink-0" />
          <span>
            {calm && <span className="font-normal text-foreground">No problems, </span>}
            {/* The apps that weren't found are among what's to review, so they aren't a second count. */}
            {review === missing ? `${missing} app${missing === 1 ? "" : "s"} not found` : `${review} to review`}
            {missing > 0 && review > missing && (
              <span className="font-normal text-foreground">
                {" "}
                ({missing} app{missing === 1 ? "" : "s"} not found)
              </span>
            )}
            {alsoWaiting > 0 && <span className="font-normal text-foreground">, still checking {alsoWaiting}</span>}
          </span>
        </button>
        {calm && unmanagedNote}
      </>
    );
  }
  // Not problems, but not a green line either: amber notes, and apps Atlas is still looking at.
  const noted = overview.cts.filter(hasNote);
  const texts = noted.map((c) => ctStatus(c).text);
  const count = (text: string) => texts.filter((t) => t === text).length;
  const unchecked = count("Couldn't check");
  const notFound = count("No containers seen");
  const stopped = noted.length - unchecked - notFound;
  const off = overview.cts.filter((c) => !isActive(c.job) && ctStatus(c).text === "App is off").length;
  const notes = [
    unchecked && `${unchecked} not fully checked`,
    notFound && `${notFound} app${notFound === 1 ? "" : "s"} not found`,
    stopped && `${stopped} app${stopped === 1 ? "" : "s"} stopped`,
    off && `${off} managed container${off === 1 ? "" : "s"} off`,
    waiting && `still checking ${waiting}`,
  ]
    .filter(Boolean)
    .join(", ");
  if (fresh && notes) {
    const calm = !noted.length;
    const Icon = !calm ? TriangleAlert : waiting ? Clock : CircleDashed;
    return (
      <>
        {otherDisks}
        <p className={cn(VERDICT, "font-normal", otherDisks && "mt-1")}>
          <Icon aria-hidden className={cn("size-4 shrink-0", !calm ? "text-warning" : waiting ? "text-info" : "text-muted-foreground")} />
          {/* Not "No problems" under a disk that's almost full. */}
          {otherDisks ? `${notes[0]!.toUpperCase()}${notes.slice(1)}` : `${waiting ? "No problems so far" : "No problems"}, ${notes}`}
        </p>
        {!otherDisks && unmanagedNote}
      </>
    );
  }
  if (fresh) {
    return (
      <>
      {otherDisks}
      <p className={cn(VERDICT, otherDisks ? "mt-1 font-normal [&>svg]:text-success" : "text-success")}>
        <CircleCheck aria-hidden className="size-4 shrink-0" />
        <span>
          {/* Not "nothing" under a disk that's almost full. */}
          {otherDisks ? "The containers are fine" : "Nothing needs attention"}
          {/* App health is only as new as the last check. */}
          {now - overview.lastCheck! > 3600_000 && <span className="font-normal text-muted-foreground">, as of {ago(overview.lastCheck!, now)}</span>}
        </span>
      </p>
      {unmanagedNote}
      </>
    );
  }
  return (
    <>
    {otherDisks}
    <p className={cn(VERDICT, "font-normal text-muted-foreground", otherDisks && "mt-1")}>
      <CircleDashed aria-hidden className="size-4 shrink-0" />
      {overview.proxmoxError ? "Can't read Proxmox" : checks === "unpaired" ? "Apps aren't checked yet" : checks === "unchecked" ? (overview.checking ? "Checking apps and updates…" : "Not checked yet") : "The last check is old"}
    </p>
    </>
  );
}
