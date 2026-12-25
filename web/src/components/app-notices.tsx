import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { Atlas } from "@/hooks/use-atlas";
import type { Overview, PowerAction } from "@/lib/api";
import { ctName } from "@/lib/status";
import { cn } from "@/lib/utils";

const POWER: Record<PowerAction, string> = { start: "Start", shutdown: "Shutdown", stop: "Force stop", reboot: "Reboot" };

/**
 * What went wrong, above every page. A power task can fail after its page was
 * left, so those are here too.
 */
export function AppNotices({ overview, atlas, className }: { overview: Overview; atlas: Atlas; className?: string }) {
  const failed = Object.entries(atlas.power).filter(([, p]) => p.error);
  const dismiss = (onClick: () => void) => (
    <Button size="sm" variant="secondary" onClick={onClick}>
      Dismiss
    </Button>
  );
  return (
    <div className={cn("flex flex-col gap-3 empty:hidden", className)}>
      {atlas.loadError && (
        <Notice tone="bad" role="alert">
          {atlas.loadError} The page shows the last data it got.
        </Notice>
      )}
      {overview.proxmoxError && <Notice tone="warn">Can't read live status from Proxmox: {overview.proxmoxError}</Notice>}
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
