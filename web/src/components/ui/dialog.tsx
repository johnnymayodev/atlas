import { Dialog as Primitive } from "@base-ui/react/dialog";
import { cn } from "@/lib/utils";

const Dialog = Primitive.Root;
const DialogClose = Primitive.Close;

/** Shared with the alert dialog, so both dim the page the same way. */
const backdropClass = "fixed inset-0 z-40 bg-black/50";

/** The caller places it. */
function DialogContent({ className, children, ...props }: Primitive.Popup.Props) {
  return (
    <Primitive.Portal>
      <Primitive.Backdrop className={backdropClass} />
      <Primitive.Popup
        data-slot="dialog-content"
        className={cn("fixed z-50 flex flex-col overflow-hidden rounded-xl border border-input bg-card shadow-2xl outline-none", className)}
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
  return <Primitive.Title data-slot="dialog-title" className={cn("text-base font-semibold text-balance", className)} {...props} />;
}

export { backdropClass, Dialog, DialogClose, DialogContent, DialogTitle, isDialogOpen };
