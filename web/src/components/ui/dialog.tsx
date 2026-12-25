import { Dialog as Primitive } from "@base-ui/react/dialog";
import { glassVariants } from "@/components/ui/glass";
import { cn } from "@/lib/utils";

const Dialog = Primitive.Root;
const DialogTrigger = Primitive.Trigger;
const DialogClose = Primitive.Close;

/** Shared with the alert dialog, so both dim and frost the page the same way. */
const backdropClass = "fixed inset-0 z-40 bg-black/30 dark:bg-black/60";

/** A glass popup. The caller places it: a centered box, a drawer or a sheet. */
function DialogContent({ className, children, ...props }: Primitive.Popup.Props) {
  return (
    <Primitive.Portal>
      <Primitive.Backdrop className={backdropClass} />
      <Primitive.Popup
        data-slot="dialog-content"
        className={cn(glassVariants({ variant: "thick" }), "fixed z-50 flex flex-col overflow-hidden rounded-2xl outline-none", className)}
        {...props}
      >
        {children}
      </Primitive.Popup>
    </Primitive.Portal>
  );
}

/** Whether a dialog is open, so a page-wide shortcut doesn't act behind it. */
const isDialogOpen = () => document.querySelector("[role=dialog], [role=alertdialog]") !== null;

function DialogTitle({ className, ...props }: Primitive.Title.Props) {
  return <Primitive.Title data-slot="dialog-title" className={cn("text-xl font-semibold text-balance", className)} {...props} />;
}

function DialogDescription({ className, ...props }: Primitive.Description.Props) {
  return <Primitive.Description data-slot="dialog-description" className={cn("text-sm text-muted-foreground", className)} {...props} />;
}

export { backdropClass, Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger, isDialogOpen };
