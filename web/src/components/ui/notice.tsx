import type { ReactNode } from "react";
import type { Tone } from "@/lib/status";
import { cn } from "@/lib/utils";

const TONES: Record<Tone, string> = {
  ok: "bg-success/15",
  warn: "bg-warning/15",
  bad: "bg-destructive/15",
  info: "bg-info/15",
  idle: "bg-fill",
};

/** A message box. `actions` sit at the end, or below the text when it's narrow. */
export function Notice({ id, tone, children, actions, className, role }: {
  id?: string;
  tone: Tone;
  children: ReactNode;
  actions?: ReactNode;
  className?: string;
  role?: "alert" | "status";
}) {
  return (
    <div
      id={id}
      role={role}
      className={cn("flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg px-5 py-4 text-sm", TONES[tone], className)}
    >
      <div className="min-w-0 flex-1 basis-60 wrap-anywhere">{children}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
