import { useRender } from "@base-ui/react/use-render";
import { cva, type VariantProps } from "class-variance-authority";
import { useEffect, useRef } from "react";
import { attachLens } from "@/lib/lens";
import { cn } from "@/lib/utils";

const glassVariants = cva("glass", {
  variants: {
    variant: {
      /** Over a backdrop we control, never over scrolling content. */
      clear: "glass-clear",
      /** Bars that the page scrolls under. */
      regular: "",
      /** Panels and dialogs with a lot to read. */
      thick: "glass-thick",
    },
  },
  defaultVariants: { variant: "regular" },
});

/** A floating glass surface. `lens` bends the backdrop at its rim (Chromium only). */
function Glass({ className, variant, lens = false, render, ...props }: useRender.ComponentProps<"div"> &
  VariantProps<typeof glassVariants> & { lens?: boolean }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    if (lens && ref.current) return attachLens(ref.current);
  }, [lens]);
  return useRender({
    render,
    ref,
    props: { "data-slot": "glass", className: cn(glassVariants({ variant }), className), ...props },
  });
}

export { Glass, glassVariants };
