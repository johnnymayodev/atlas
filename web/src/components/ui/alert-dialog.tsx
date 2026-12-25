import { AlertDialog as Primitive } from "@base-ui/react/alert-dialog";
import { backdropClass } from "@/components/ui/dialog";
import { glassVariants } from "@/components/ui/glass";
import { cn } from "@/lib/utils";

const AlertDialog = Primitive.Root;

function AlertDialogContent({ className, children, ...props }: Primitive.Popup.Props) {
  return (
    <Primitive.Portal>
      <Primitive.Backdrop className={backdropClass} />
      <Primitive.Popup
        data-slot="alert-dialog-content"
        className={cn(
          glassVariants({ variant: "thick" }),
          "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl outline-none",
          className,
        )}
        {...props}
      >
        {/* Scrolls inside, so the lit rim stays put. */}
        <div className="min-h-0 overflow-y-auto p-6">{children}</div>
      </Primitive.Popup>
    </Primitive.Portal>
  );
}

function AlertDialogTitle({ className, ...props }: Primitive.Title.Props) {
  return <Primitive.Title className={cn("text-xl font-semibold text-balance", className)} {...props} />;
}

function AlertDialogDescription({ className, ...props }: Primitive.Description.Props) {
  return <Primitive.Description className={cn("mt-2 text-sm text-muted-foreground", className)} {...props} />;
}

export { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle };
