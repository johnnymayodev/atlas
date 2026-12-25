import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-full text-sm font-semibold whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:not-disabled:bg-primary/85",
        secondary: "bg-fill hover:not-disabled:bg-fill-strong",
        ghost: "hover:not-disabled:bg-fill",
        destructive: "bg-fill text-destructive hover:not-disabled:bg-fill-strong",
      },
      size: {
        // At least 44px on phones.
        default: "h-11 px-5 split:h-10",
        sm: "h-11 px-4 split:h-9",
        lg: "h-12 px-5 split:h-11",
        icon: "size-11 split:size-10",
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
