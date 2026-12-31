import { AlertDialog as Primitive } from "@base-ui/react/alert-dialog";
import type { ReactNode } from "react";
import { backdropClass } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

const AlertDialog = Primitive.Root;

function AlertDialogContent({ className, children, ...props }: Primitive.Popup.Props) {
  return (
    <Primitive.Portal>
      <Primitive.Backdrop className={backdropClass} />
      <Primitive.Popup
        data-slot="alert-dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-xl border border-input bg-card shadow-2xl outline-none",
          className,
        )}
        {...props}
      >
        <div className="min-h-0 overflow-y-auto p-5">{children}</div>
      </Primitive.Popup>
    </Primitive.Portal>
  );
}

function AlertDialogTitle({ className, ...props }: Primitive.Title.Props) {
  return <Primitive.Title className={cn("text-base font-semibold text-balance", className)} {...props} />;
}

function AlertDialogDescription({ className, ...props }: Primitive.Description.Props) {
  return <Primitive.Description className={cn("mt-1.5 text-sm text-muted-foreground", className)} {...props} />;
}

/** Buttons at the end of the row. On phones they share it, and stack when their words don't fit. */
function AlertDialogActions({ children }: { children: ReactNode }) {
  return <div className="mt-5 flex flex-wrap justify-end gap-2 max-split:*:flex-1">{children}</div>;
}

export { AlertDialog, AlertDialogActions, AlertDialogContent, AlertDialogDescription, AlertDialogTitle };
