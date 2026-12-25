import { type LucideIcon, Play, Power, PowerOff, RotateCw } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { PowerAction } from "@/lib/api";
import { isActive, POWER_LABEL, powerActions } from "@/lib/status";
import { cn } from "@/lib/utils";
import type { CtProps } from "./types";

export const POWER_ICON: Record<PowerAction, LucideIcon> = { start: Play, reboot: RotateCw, shutdown: Power, stop: PowerOff };

const DOING: Record<PowerAction, string> = {
  start: "Starting…",
  shutdown: "Shutting down…",
  stop: "Stopping…",
  reboot: "Rebooting…",
};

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
  const busy = isActive(ct.managed?.job);
  return (
    <div className="flex flex-wrap gap-2">
      {busy && <Hint className="w-full">Power is locked until the {ct.managed?.job?.kind} finishes.</Hint>}
      {powerActions(ct).map((action) => {
        const Icon = POWER_ICON[action];
        return (
          <Button
            key={action}
            size="sm"
            variant={action === "start" ? "default" : action === "stop" ? "destructive" : "secondary"}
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
