import { DiskNotices } from "@/components/disk-notices";
import { JobNotices } from "@/components/job-notices";
import { SelfNotices } from "@/components/self-notices";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { Atlas } from "@/hooks/use-atlas";
import { NOT_ANSWERING, type Overview, type PowerAction } from "@/lib/api";
import { ctName, selfJob } from "@/lib/status";
import { cn } from "@/lib/utils";

const POWER: Record<PowerAction, string> = { start: "Start", shutdown: "Shutdown", stop: "Force stop", reboot: "Reboot" };

/**
 * What went wrong and which disks are getting full, above every page. A power task can fail after its page was
 * left, so those are here too.
 */
export function AppNotices({ overview, atlas, selfOpen, now, openId, onUpdateCtl, className }: {
  overview: Overview;
  atlas: Atlas;
  /** The panel of Atlas's own CT is open. It covers these notices, so it shows the ones about Atlas itself. */
  selfOpen: boolean;
  now: number;
  /** The CT whose panel is open. Its failed power action shows there. */
  openId?: number;
  onUpdateCtl: () => void;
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
      {overview.proxmoxError && <Notice tone="warn">Can't read live status from Proxmox: {overview.proxmoxError}</Notice>}
      <DiskNotices overview={overview} />
      {overview.atlasCtl.state === "outdated" && (
        <Notice tone="warn" role="status" actions={<Button onClick={onUpdateCtl}>Show the command</Button>}>
          The atlas-ctl on your Proxmox host doesn't match this version of Atlas. Some features may not work until you update it there.
        </Notice>
      )}
      <JobNotices cts={overview.cts} openId={openId} now={now} />
      {atlas.checkError && (
        <Notice tone="bad" role="alert" actions={dismiss(atlas.dismissCheckError)}>
          The check for updates failed: {atlas.checkError}
        </Notice>
      )}
      {failed.map(([key, p]) => {
        const id = Number(key);
        return (
          <Notice key={id} tone="bad" role="alert" actions={dismiss(() => atlas.dismissPowerError(id))}>
            {POWER[p.action]} of {ctName(overview.cts.find((c) => c.id === id) ?? { id, name: "" })} failed: {p.error}
          </Notice>
        );
      })}
    </div>
  );
}
