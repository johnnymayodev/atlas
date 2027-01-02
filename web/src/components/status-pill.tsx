import { Ban, CircleAlert, CircleArrowUp, CircleCheck, CircleDashed, CircleX, Clock, type LucideIcon } from "lucide-react";
import type { CtView, PowerAction } from "@/lib/api";
import { DOING } from "@/components/ct/ct-power";
import type { Status, Tone } from "@/lib/status";
import { cn } from "@/lib/utils";

const TONE: Record<Tone, [LucideIcon, string]> = {
  ok: [CircleCheck, "text-success"],
  warn: [CircleArrowUp, "text-warning"],
  bad: [CircleX, "text-destructive"],
  info: [Clock, "text-info"],
  idle: [CircleDashed, "text-muted-foreground"],
};

/** An icon and the state in words, in the color of the state. */
export function StatusPill({ status, className }: { status: Status; className?: string }) {
  const [ToneIcon, color] = TONE[status.tone];
  const Icon = status.blocked ? Ban : status.alert ? CircleAlert : ToneIcon;
  return (
    <span className={cn("inline-flex items-center gap-1.5 align-middle text-xs font-medium whitespace-nowrap", color, className)}>
      <Icon aria-hidden className="size-4 shrink-0" />
      {status.text}
    </span>
  );
}

/** Whether a CT runs: a dot, filled when it does. `doing` is the power action that's under way. */
export function RunState({ ct, doing }: { ct: Pick<CtView, "status">; doing?: PowerAction | null }) {
  const on = ct.status === "running";
  return (
    <span className={cn("inline-flex items-center gap-1.5 align-middle text-xs whitespace-nowrap", (!on || doing) && "text-muted-foreground")}>
      <span
        aria-hidden
        className={cn("size-2 shrink-0 rounded-full", doing ? "bg-info" : on ? "bg-success" : "border-2 border-muted-foreground")}
      />
      <span className="first-letter:uppercase">{doing ? DOING[doing] : (ct.status ?? "unknown")}</span>
    </span>
  );
}
