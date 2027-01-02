import type { PageProps } from "@/components/page";
import { Box, Facts, PageHeader, UsageBar } from "@/components/parts";
import { CtJob } from "@/components/ct/ct-job";
import { CtLink, RouteLink } from "@/components/route-link";
import { Button } from "@/components/ui/button";
import { Meter } from "@/components/ui/meter";
import { RangePicker, UsageChart } from "@/components/usage-chart";
import { useHistory } from "@/hooks/use-history";
import type { AtlasCtlView, CtView, DiskThresholds, Overview } from "@/lib/api";
import { LEVEL_TEXT, NO_USAGE, usageLevel } from "@/lib/disk";
import { ago, bytes, duration, percent } from "@/lib/format";
import { PAGE_TITLE, pagePath } from "@/lib/route";
import { canOfferApt, ctName, vmName } from "@/lib/status";
import { cn } from "@/lib/utils";

export function HostPage({ overview, atlas, now, range, onRange, onAction, onEnableUpdates, onUpdateCtl }: PageProps) {
  const { host, cts, disk } = overview;
  const history = useHistory(null, range);
  const running = cts.filter((c) => c.status === "running");
  const chart = { history, range, now, className: "h-50" };
  return (
    <>
      <PageHeader title={PAGE_TITLE.host} action={<RangePicker range={range} onRange={onRange} />} />
      <div className="grid gap-3 @min-[35rem]:grid-cols-2 @min-[50rem]:grid-cols-6">
        <Box title="CPU" aside={host && `${Math.round(host.cpu * 100)}% of ${host.cpus} cores`} className="@min-[50rem]:col-span-3">
          <UsageChart {...chart} metric="cpu" live={host?.cpu ?? null} max={1} />
        </Box>
        <Box title="Memory" aside={host && `${bytes(host.memUsed)} of ${bytes(host.memTotal)}`} className="@min-[50rem]:col-span-3">
          <UsageChart {...chart} metric="mem" live={host?.memUsed ?? null} max={host?.memTotal ?? null} />
        </Box>
        <Ranking title="Memory by container" aside="In use" cts={running} value={(c) => c.mem} text={bytes} />
        <Ranking title="Disk by container" aside="How full" cts={running} value={(c) => percent(c.disk, c.maxdisk)} text={(v) => `${v}%`} max={100} limits={disk.thresholds} />
        <Box id="host-details" title="Details" className="@min-[35rem]:col-span-2">
          {host?.storage && (
            <div className="border-b pb-3">
              <UsageBar
                label={host.storage.name ?? "Storage"}
                text={`${bytes(host.storage.used)} of ${bytes(host.storage.total)} (${percent(host.storage.used, host.storage.total)}%)`}
                pct={percent(host.storage.used, host.storage.total)}
                limits={disk.thresholds}
              />
            </div>
          )}
          <Facts
            items={[
              ["Uptime", host && duration(host.uptime)],
              ["Containers", host && `${running.length} of ${cts.length} running`],
              ["Allotted to guests", disk.overcommit && `${bytes(disk.overcommit.allocated)}, more than the storage holds`],
              ["Processor", host?.cpuModel],
              ["Proxmox", host?.pveVersion],
              ["Atlas", overview.version],
              ["Docker updates", overview.dockerUpdatesEnabled ? "Enabled" : "Not enabled"],
              ["Last check", overview.lastCheck === null ? null : ago(overview.lastCheck, now)],
            ]}
          />
        </Box>
        <AtlasCtl overview={overview} atlas={atlas} now={now} onEnableUpdates={onEnableUpdates} onUpdateCtl={onUpdateCtl} />
        {(overview.vms.length > 0 || overview.vmsError) && <VirtualMachines overview={overview} atlas={atlas} onAction={onAction} />}
      </div>
    </>
  );
}

const CTL_STATE: Record<AtlasCtlView["state"], string> = {
  "not-set-up": "Not set up",
  checking: "Checking…",
  current: "Up to date",
  outdated: "Doesn't match this version of Atlas",
  unreachable: "Can't be reached",
};

/** The helper on the Proxmox host. Atlas only shows the command that updates it: whoever can replace it is root there. */
function AtlasCtl({ overview, atlas, now, onEnableUpdates, onUpdateCtl }: Pick<PageProps, "overview" | "atlas" | "now" | "onEnableUpdates" | "onUpdateCtl">) {
  const { state, reason, checkedAt } = overview.atlasCtl;
  const managed = overview.cts.filter((c) => c.managed).length;
  return (
    <Box title="atlas-ctl" aside="The helper on your Proxmox host" className="@min-[35rem]:col-span-2 @min-[50rem]:col-span-6">
      {/* The box is as wide as the page. The rows aren't, so each value stays next to its name. */}
      <div className="max-w-lg">
        <Facts
          items={[
            ["Status", CTL_STATE[state]],
            ["Problem", state === "unreachable" ? reason : null],
            ["Last asked", checkedAt === null ? null : ago(checkedAt, now)],
            ["Containers it can update", overview.lastCheck === null ? null : `${managed}, from /etc/atlas/cts.conf`],
          ]}
        />
      </div>
      {atlas.ctlError && (
        <p role="alert" className="text-destructive">
          {atlas.ctlError}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {state === "not-set-up" && (!overview.proxmoxSetUp || overview.proxmoxError) ? (
          <p className="text-muted-foreground">
            {overview.proxmoxSetUp ? "Fix the Proxmox connection first, then enable updates here." : "Connect Atlas to Proxmox first, then enable updates here."}
          </p>
        ) : state === "not-set-up" ? (
          <Button onClick={onEnableUpdates}>Enable updates</Button>
        ) : (
          <>
            <Button variant={state === "outdated" ? "default" : "secondary"} onClick={onUpdateCtl}>
              {state === "outdated" ? "Update atlas-ctl" : "Show setup command"}
            </Button>
            <Button variant="secondary" disabled={atlas.checkingCtl} onClick={atlas.checkCtl}>
              {atlas.checkingCtl ? "Checking…" : "Check again"}
            </Button>
          </>
        )}
      </div>
    </Box>
  );
}

/** The disks of VMs, and apt in them. The list of containers and VMs links here. How full they are is known when the guest agent answers, otherwise just their size. */
function VirtualMachines({ overview: { vms, vmsError, disk, setup, dockerUpdatesEnabled }, atlas, onAction }: { overview: Overview } & Pick<PageProps, "atlas" | "onAction">) {
  const canFix = setup.some((i) => i.id === "vm-disks" && i.state === "optional");
  return (
    <Box id="vm-disks" title="Virtual machines" className="@min-[35rem]:col-span-2 @min-[50rem]:col-span-6">
      {vmsError && <p className="text-muted-foreground">Can't read the virtual machines from Proxmox: {vmsError}</p>}
      <ul className="grid gap-x-8 gap-y-5 @min-[35rem]:grid-cols-2 @min-[50rem]:grid-cols-3">
        {vms.map((vm) => (
          <li key={vm.id} className="flex min-w-0 flex-col gap-2">
            <p className="flex items-baseline gap-2">
              <span className="font-semibold wrap-anywhere">{vmName(vm)}</span>
              <span className="text-xs text-muted-foreground">{vm.id}</span>
              <span className="ml-auto shrink-0 text-xs text-muted-foreground">{vm.maxdisk ? `${bytes(vm.maxdisk)} allocated` : "No boot disk"}</span>
            </p>
            {vm.usage === "live" ? (
              vm.filesystems.map((fs) => {
                const pct = percent(fs.used, fs.total);
                return (
                  <UsageBar
                    key={fs.mount}
                    label={fs.mount}
                    text={`${pct}%, ${bytes(fs.used)} of ${bytes(fs.total)}`}
                    pct={pct}
                    limits={disk.thresholds}
                  />
                );
              })
            ) : (
              <p className="text-muted-foreground">
                {NO_USAGE[vm.usage]}{" "}
                {canFix && (vm.usage === "no-agent" || vm.usage === "no-permission") && (
                  <RouteLink to={pagePath("settings")} className="rounded-xs underline max-split:inline-block max-split:py-2">
                    How to set it up
                  </RouteLink>
                )}
              </p>
            )}
            {canOfferApt(vm, dockerUpdatesEnabled) && (
              <div>
                <Button variant="secondary" aria-label={`Update packages of ${vmName(vm)}`} onClick={() => onAction({ kind: "apt", id: vm.id })}>
                  Update packages
                </Button>
              </div>
            )}
            {vm.job && (
              <div className="mt-1 border-t pt-3">
                <CtJob ct={vm} error={atlas.jobErrors[vm.id]} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </Box>
  );
}

const TOP = 6;

/** The containers that use most. Bars are relative to the first, or to `max`, where they also show what's nearly full. */
function Ranking({ title, aside, cts, value, text, max, limits }: {
  title: string;
  aside: string;
  cts: CtView[];
  value: (ct: CtView) => number | null;
  text: (v: number) => string;
  max?: number;
  limits?: DiskThresholds;
}) {
  const rows = cts
    .map((ct) => ({ ct, v: value(ct) ?? 0 }))
    .sort((a, b) => b.v - a.v)
    .slice(0, TOP);
  const most = max ?? (rows[0]?.v || 1);
  return (
    <Box title={title} aside={cts.length > TOP ? `Top ${TOP}, ${aside[0]!.toLowerCase()}${aside.slice(1)}` : aside} className="@min-[50rem]:col-span-2">
      {rows.length ? (
        <ul className="flex flex-col">
          {rows.map(({ ct, v }) => {
            const level = limits ? usageLevel((v / most) * 100, limits) : null;
            return (
              <li key={ct.id} className="grid min-h-7 grid-cols-[6rem_minmax(0,1fr)_4rem] items-center gap-2.5 max-split:min-h-11">
                <CtLink ct={ct} className="truncate font-normal" />
                <Meter value={(v / most) * 100} label={`${title}: ${ctName(ct)}`} plain={max === undefined} limits={limits} />
                <span className={cn("text-right text-xs", level && ["font-semibold", LEVEL_TEXT[level]])}>{text(v)}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="text-muted-foreground">No running containers to compare.</p>
      )}
    </Box>
  );
}
