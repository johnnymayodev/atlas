import { HardDrive } from "lucide-react";
import type { CSSProperties } from "react";
import { CtIcon } from "@/components/ct-icon";
import { HostUsage } from "@/components/host-usage";
import { RouteLink } from "@/components/route-link";
import { StatusPill } from "@/components/status-pill";
import { Meter } from "@/components/ui/meter";
import { useNow } from "@/hooks/use-now";
import type { CtView, Overview } from "@/lib/api";
import { duration, percent } from "@/lib/format";
import type { MapLayout, Rect } from "@/lib/map-layout";
import { ctPath, pagePath } from "@/lib/route";
import { ctName, ctStatus, isActive, type Tone } from "@/lib/status";
import { cn } from "@/lib/utils";

const at = (r?: Rect): CSSProperties | undefined => r && { position: "absolute", left: r.x, top: r.y, width: r.w, height: r.h };

/** Plain and see-through instead of glass: blur on 40 nodes would be slow. */
const surface = "border border-fill-strong bg-background/85 dark:bg-card/85";
const ring = "outline-none focus-visible:ring-3 focus-visible:ring-ring aria-[current=page]:ring-3 aria-[current=page]:ring-foreground";

/** A soft light around a node that isn't just running. */
const GLOW: Record<Tone, string> = {
  ok: "",
  idle: "",
  warn: "shadow-[0_0_2.5rem] shadow-warning/35",
  bad: "shadow-[0_0_2.5rem] shadow-destructive/45",
  info: "shadow-[0_0_2.5rem] shadow-info/40",
};

/** Its disk, or why it has none, hangs below it. Without `rect` it's a row of the phone's list. */
export function CtNode({ ct, open, rect }: { ct: CtView; open: boolean; rect?: Rect }) {
  const status = ctStatus(ct);
  const job = ct.managed?.job;
  const off = ct.status !== null && ct.status !== "running" ? ct.status : null;
  const disk = ct.status === "running" ? percent(ct.disk, ct.maxdisk) : null;
  return (
    <li
      data-node={ct.id}
      style={at(rect)}
      className={cn(
        !rect && [
          "relative mt-3 ml-8 before:absolute before:-top-3 before:-left-5 before:h-[calc(50%+0.75rem)] before:w-5 before:rounded-bl-lg before:border-b-2 before:border-l-2 before:border-(--map-line)",
          "not-last:after:absolute not-last:after:top-0 not-last:after:bottom-0 not-last:after:-left-5 not-last:after:border-l-2 not-last:after:border-(--map-line)",
        ],
      )}
    >
      <RouteLink
        to={ctPath(ct.id)}
        current={open}
        keepScroll
        draggable={false}
        className={cn("relative flex rounded-lg px-4 py-3", surface, ring, GLOW[status.tone], rect ? "h-20 flex-col justify-between" : "flex-wrap items-center justify-between gap-x-4 gap-y-1")}
      >
        <span className="flex min-w-0 items-center gap-2.5 text-base/6 font-semibold">
          <CtIcon ct={ct} />
          <span className="truncate">{ctName(ct)}</span>
        </span>
        <span className="flex items-center justify-between gap-3">
          <StatusPill status={status} />
          {isActive(job) && job?.started && <Elapsed since={job.started} />}
          {!rect && off && <span className="text-sm text-muted-foreground block first-letter:uppercase">{off}</span>}
        </span>
      </RouteLink>
      {rect && (disk !== null || off) && (
        <div className="mx-4 flex h-8 items-center gap-2 rounded-b-md border border-t-0 border-fill-strong bg-background/85 px-3 text-xs text-muted-foreground tabular-nums dark:bg-card/85">
          {disk === null ? (
            <span className="block first-letter:uppercase">{off}</span>
          ) : (
            <>
              <HardDrive aria-hidden className="size-3.5 shrink-0" />
              <div className="flex-1">
                <Meter value={disk} label={`Root disk of ${ctName(ct)}`} />
              </div>
              {disk}%
            </>
          )}
        </div>
      )}
    </li>
  );
}

/** `since` in seconds. */
function Elapsed({ since }: { since: number }) {
  const now = useNow(1000);
  return <span className="text-sm text-muted-foreground tabular-nums">{duration(now / 1000 - since)}</span>;
}

export function HostNode({ overview, open, rect }: { overview: Overview; open: boolean; rect?: Rect }) {
  const { cts, host, proxmoxError } = overview;
  const running = cts.filter((c) => c.status === "running").length;
  return (
    <div data-node="host" style={at(rect)} className={cn("relative flex flex-col rounded-2xl p-5", surface)}>
      <RouteLink
        to={pagePath("host")}
        current={open}
        keepScroll
        draggable={false}
        className="text-xl font-semibold outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-3 focus-visible:after:ring-ring aria-[current=page]:after:ring-3 aria-[current=page]:after:ring-foreground"
      >
        Proxmox host
      </RouteLink>
      <p className="mb-4 text-sm text-muted-foreground tabular-nums">
        {cts.length
          ? host && `${running} of ${cts.length} containers running`
          : proxmoxError
            ? "Atlas can't list the containers."
            : "No containers yet. New ones show up here."}
      </p>
      <HostUsage host={host} />
    </div>
  );
}

const WIRE: Record<Tone, string> = {
  ok: "stroke-(--map-line) stroke-2",
  idle: "stroke-(--map-line) stroke-2",
  warn: "stroke-warning stroke-[2.5]",
  bad: "stroke-destructive stroke-[2.5]",
  info: "stroke-info stroke-[2.5]",
};

/** Dashed to a container that is off, thick while a job runs. */
export function Wires({ layout, cts }: { layout: MapLayout; cts: CtView[] }) {
  const byId = new Map(cts.map((c) => [c.id, c]));
  const wires = layout.wires.flatMap(({ id, d }) => {
    const ct = byId.get(id);
    return ct ? [{ id, d, ct, tone: ctStatus(ct).tone }] : [];
  });
  // Colored ones on top.
  const plain = (tone: Tone) => tone === "ok" || tone === "idle";
  wires.sort((a, b) => Number(plain(b.tone)) - Number(plain(a.tone)));
  return (
    <svg aria-hidden width={layout.w} height={layout.h} fill="none" strokeLinecap="round" className="absolute inset-0">
      {wires.map(({ id, d, ct, tone }) => (
        <path
          key={id}
          d={d}
          className={cn(WIRE[tone], isActive(ct.managed?.job) && "stroke-[6]")}
          strokeDasharray={ct.status !== null && ct.status !== "running" ? "2 8" : undefined}
        />
      ))}
    </svg>
  );
}
