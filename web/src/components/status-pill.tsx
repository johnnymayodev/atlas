import type { Status } from "@/lib/status";
import { cn } from "@/lib/utils";

const TONES: Record<Status["tone"], string> = {
  ok: "bg-success/10 text-success",
  warn: "bg-warning/10 text-warning",
  bad: "bg-destructive/10 text-destructive",
  info: "bg-primary/10 text-primary",
  idle: "bg-muted text-muted-foreground",
};

export function StatusPill({ status }: { status: Status }) {
  return (
    <span className={cn("inline-flex rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap", TONES[status.tone])}>
      {status.text}
    </span>
  );
}

/** Running, stopped or unknown. The state is also in text for screen readers. */
export function StateDot({ state }: { state: string | null }) {
  return (
    <span
      className={cn(
        "size-2 shrink-0 rounded-full",
        state === "running" ? "bg-success" : state === null ? "border border-muted-foreground" : "bg-muted-foreground",
      )}
    >
      <span className="sr-only">{state ?? "state unknown"}</span>
    </span>
  );
}
