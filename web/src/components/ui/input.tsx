import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Input({ className, ...props }: ComponentProps<"input">) {
  return (
    <input
      data-slot="input"
      className={cn(
        // 16px and 44px high on phones, so iOS doesn't zoom in on focus.
        "h-11 w-full rounded-full border border-transparent bg-fill px-4 text-base outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring aria-invalid:border-destructive split:h-10 split:text-sm",
        className,
      )}
      {...props}
    />
  );
}
