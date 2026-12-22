import type { ReactNode } from "react";
import type { Tone } from "@/lib/status";
import { cn } from "@/lib/utils";

const TONES: Record<Tone, string> = {
  ok: "border-success/30 bg-success/10",
  warn: "border-warning/30 bg-warning/10",
  bad: "border-destructive/30 bg-destructive/10",
  info: "border-primary/30 bg-primary/10",
  idle: "bg-muted",
};

/** A message box. `actions` sit at the end, or below the text when it's narrow. */
export function Notice({ tone, children, actions, className, role }: {
  tone: Tone;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
  role?: "alert" | "status";
}) {
  return (
    <div
      role={role}
      className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border px-4 py-3 text-sm", TONES[tone], className)}
    >
      <div className="min-w-0 flex-1 basis-60 wrap-anywhere">{children}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
