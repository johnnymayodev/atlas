import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-1.5 rounded-md border border-transparent text-sm font-medium whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50 aria-disabled:cursor-not-allowed aria-disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:not-disabled:not-aria-disabled:bg-primary/88",
        secondary: "border-input bg-card hover:not-disabled:not-aria-disabled:bg-muted",
        ghost: "hover:not-disabled:bg-muted",
        destructive: "border-input bg-card text-destructive hover:not-disabled:bg-muted",
      },
      size: {
        // At least 44px on phones.
        default: "h-11 px-3 split:h-8",
        icon: "size-11 split:size-8",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

function Button({
  className,
  variant,
  size,
  ...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
  return <ButtonPrimitive data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}

export { Button, buttonVariants };
