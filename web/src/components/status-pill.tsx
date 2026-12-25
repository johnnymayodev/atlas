import type { Status } from "@/lib/status";
import { cn } from "@/lib/utils";

const TONES: Record<Status["tone"], string> = {
  ok: "bg-success",
  warn: "bg-warning",
  bad: "bg-destructive",
  info: "bg-info",
  idle: "border-2 border-muted-foreground",
};

/** A colored dot and the state in words. The text keeps the normal color, so it reads on glass too. */
export function StatusPill({ status }: { status: Status }) {
  return (
    <span className="inline-flex items-center gap-2 text-sm font-medium whitespace-nowrap">
      <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", TONES[status.tone])} />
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
