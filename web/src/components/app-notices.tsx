import type { Page } from "@/lib/route";
import { DiskNotices } from "@/components/disk-notices";
import { JobNotices } from "@/components/job-notices";
import { CtLink } from "@/components/route-link";
import { SelfNotices } from "@/components/self-notices";
import { SetupNotices } from "@/components/setup-notices";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { Atlas } from "@/hooks/use-atlas";
import { NOT_ANSWERING, type Overview, type PowerAction } from "@/lib/api";
import { ctStatus, isBroken, selfJob, sentence } from "@/lib/status";
import { cn } from "@/lib/utils";

const POWER: Record<PowerAction, string> = { start: "Start", shutdown: "Shutdown", stop: "Force stop", reboot: "Reboot" };

/**
 * What went wrong and which disks are getting full, above every page. A power task can fail after its page was
 * left, so those are here too.
 */
export function AppNotices({ overview, atlas, selfOpen, now, openId, page, className }: {
  overview: Overview;
  atlas: Atlas;
  /** The panel of Atlas's own CT is open. It covers these notices, so it shows the ones about Atlas itself. */
  selfOpen: boolean;
  now: number;
  /** The CT whose panel is open. Its failed power action shows there. */
  openId?: number;
  page: Page;
  className?: string;
}) {
  const failed = Object.entries(atlas.power).filter(([id, p]) => p.error && Number(id) !== openId);
  const dismiss = (onClick: () => void) => (
    <Button variant="secondary" onClick={onClick}>
      Dismiss
    </Button>
  );
  return (
    <div className={cn("flex flex-col gap-3 empty:hidden", className)}>
      {!selfOpen && <SelfNotices overview={overview} atlas={atlas} />}
      {atlas.loadError && !(atlas.loadError === NOT_ANSWERING && selfJob(overview.cts)) && (
        <Notice tone="bad" role="alert">
          {atlas.loadError} The page shows the last data it got.
        </Notice>
      )}
      <SetupNotices setup={overview.setup} onSettings={page === "settings"} />
      <BrokenNotice overview={overview} atlas={atlas} />
      <DiskNotices overview={overview} brief={page === "guests"} />
      <JobNotices cts={overview.cts} vms={overview.vms} openId={openId} now={now} />
      {atlas.checkError && (
        <Notice tone="bad" role="alert" actions={dismiss(atlas.dismissCheckError)}>
          The check for updates failed: {atlas.checkError}
        </Notice>
      )}
      {failed.map(([key, p]) => {
        const id = Number(key);
        const ct = overview.cts.find((c) => c.id === id);
        return (
          <Notice key={id} tone="bad" role="alert" actions={dismiss(() => atlas.dismissPowerError(id))}>
            {POWER[p.action]} of {ct ? <CtLink ct={ct} className="underline max-split:inline-block max-split:py-2" /> : `CT ${id}`} failed: {sentence(p.error ?? "")} The full log is in Proxmox, under
            this container's Task History.
          </Notice>
        );
      })}
    </div>
  );
}

/**
 * The containers where something is broken, by name, above every page: a row far down a long table is easy to
 * miss. The one whose panel is open stays in it, so the page doesn't move when a panel opens.
 */
function BrokenNotice({ overview, atlas }: { overview: Overview; atlas: Atlas }) {
  // Not one that's being started or rebooted: that is what it needed. It's back here if that fails.
  const coming = (id: number) => {
    const power = atlas.power[id];
    return power !== undefined && !power.error && (power.action === "start" || power.action === "reboot");
  };
  const broken = overview.cts.filter((ct) => isBroken(ct) && !coming(ct.id));
  if (!broken.length) return null;
  return (
    <Notice tone="bad">
      <span className="font-semibold text-destructive">Needs you now:</span>{" "}
      {broken.map((ct, i) => {
        const { text } = ctStatus(ct);
        return (
          <span key={ct.id}>
            {i > 0 && ", "}
            <CtLink ct={ct} className="underline max-split:inline-block max-split:py-2" /> {text[0]!.toLowerCase()}
            {text.slice(1)}
          </span>
        );
      })}
    </Notice>
  );
}
