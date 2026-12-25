import type { Status } from "@/lib/status";
import { cn } from "@/lib/utils";

export const toneDot: Record<Status["tone"], string> = {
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
      <span aria-hidden className={cn("size-2.5 shrink-0 rounded-full", toneDot[status.tone])} />
      {status.text}
    </span>
  );
}
