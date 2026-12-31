import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      data-slot="input"
      className={cn(
        // 16px and 44px high on phones, so iOS doesn't zoom in on focus.
        "h-11 w-full rounded-md border border-input bg-card px-3 text-base placeholder:text-muted-foreground focus-visible:outline-offset-0 aria-invalid:border-destructive split:h-8 split:text-sm",
        className,
      )}
      {...props}
    />
  );
}
