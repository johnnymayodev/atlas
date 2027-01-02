import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** Buttons in one frame, of which one is on. */
export function Segmented<T extends string>({ label, value, options, onChange, className }: {
  label: string;
  /** Null when none is on. */
  value: T | null;
  options: readonly { id: T; label: ReactNode }[];
  onChange: (value: T) => void;
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={cn("inline-flex divide-x divide-input overflow-hidden rounded-md border border-input bg-card", className)}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          aria-pressed={o.id === value}
          onClick={() => onChange(o.id)}
          className="h-10.5 flex-1 px-3 text-xs whitespace-nowrap text-foreground hover:bg-muted focus-visible:-outline-offset-2 aria-pressed:bg-selected aria-pressed:font-semibold split:h-7.5"
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
