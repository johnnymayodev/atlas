import { type LucideIcon, Play, Power, PowerOff, RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { CheckButton } from "@/components/check-updates";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { PowerAction } from "@/lib/api";
import { checksOf, ctSummary, isActive, JOB_NAME, POWER_LABEL, powerActions, sentence, startingApps } from "@/lib/status";
import { cn } from "@/lib/utils";
import type { CtProps } from "./types";

export const POWER_ICON: Record<PowerAction, LucideIcon> = { start: Play, reboot: RotateCw, shutdown: Power, stop: PowerOff };

export const DOING: Record<PowerAction, string> = {
  start: "Starting…",
  shutdown: "Shutting down…",
  stop: "Stopping…",
  reboot: "Rebooting…",
};

const DONE: Record<PowerAction, string> = { start: "Started.", shutdown: "Shut down.", stop: "Stopped.", reboot: "Rebooted." };

/** The power buttons, or why there are none. */
export function CtPower({ ct, atlas, onAction }: CtProps) {
  const power = atlas.power[ct.id];
  if (ct.self) return <Hint>Atlas runs here, so it can't turn itself off. Use the Proxmox UI.</Hint>;
  if (ct.status === null) return <Hint>Power needs Proxmox, and Atlas can't read it right now.</Hint>;
  if (power && !power.error) {
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {DOING[power.action]}
      </p>
    );
  }
  const busy = isActive(ct.job);
  const did = atlas.powered[ct.id];
  // Not when the container was started or stopped somewhere else since.
  const done = did && (did === "shutdown" || did === "stop" ? ct.status === "stopped" : ct.status === "running") ? did : undefined;
  // The server says whether it has looked since the boot, so no clock of the browser is involved.
  // Not recheckPending: a job that ended later says nothing about this reboot.
  const rechecked = ct.managed?.checkedSinceBoot !== false;
  const starting = startingApps(ct);
  // Atlas looks at the apps again by itself after a start or a reboot. The button is for those who don't want to wait.
  const recheck = (done === "start" || done === "reboot") && !!ct.managed && ct.status === "running" && !!atlas.overview?.dockerUpdatesEnabled;
  return (
    <div className="flex flex-wrap gap-2">
      <p role="status" className="w-full text-sm text-muted-foreground empty:hidden">
        {done && `${DONE[done]}${!recheck ? "" : rechecked ? ` Atlas has checked its apps again.${starting.length ? ` ${starting.join(", ")} ${starting.length === 1 ? "is" : "are"} still starting. Atlas keeps looking for about half an hour.` : ""}` : " Atlas checks its apps again in about half a minute."}`}
      </p>
      {/* The panel covers the one on the page. The callout has its own when its text says to press it. */}
      {recheck && !rechecked && atlas.overview && !ctSummary(ct, checksOf(atlas.overview)).text.includes("Check now") && (
        <div className="w-full">
          <CheckButton overview={atlas.overview} atlas={atlas} variant="secondary" />
        </div>
      )}
      {power?.error && (
        <Notice
          tone="bad"
          role="alert"
          className="w-full"
          actions={
            <Button variant="secondary" onClick={() => atlas.dismissPowerError(ct.id)}>
              Dismiss
            </Button>
          }
        >
          {POWER_LABEL[power.action]} failed: {sentence(power.error)} The full log is in Proxmox, under this container's Task History.
        </Notice>
      )}
      {busy && ct.job && <Hint className="w-full">Power is locked until the {JOB_NAME[ct.job.kind]} finishes.</Hint>}
      {powerActions(ct).map((action) => {
        const Icon = POWER_ICON[action];
        return (
          <Button
            key={action}
            variant={action === "stop" ? "destructive" : "secondary"}
            disabled={busy}
            onClick={() => onAction({ kind: "power", id: ct.id, action })}
          >
            <Icon aria-hidden className="size-4" />
            {POWER_LABEL[action]}
          </Button>
        );
      })}
    </div>
  );
}

const Hint = ({ children, className }: { children: ReactNode; className?: string }) => (
  <p className={cn("max-w-prose text-sm text-muted-foreground", className)}>{children}</p>
);
