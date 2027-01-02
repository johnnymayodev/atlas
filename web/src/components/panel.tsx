import { X } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { isDialogOpen } from "@/components/ui/dialog";

/**
 * The panel of a container or a VM, over the page it was opened from. On phones it covers the page. Give it the
 * guest's ID as `key`, so another one starts at the top with the keyboard on its name.
 */
export function Panel({ icon, title, sub, working = false, onClose, children }: {
  icon?: ReactNode;
  title: string;
  sub?: ReactNode;
  /** A job runs. */
  working?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => document.getElementById("panel-title")?.focus({ preventScroll: true }), []);

  // A job's progress is at the top, and the buttons that start one can be further down.
  useEffect(() => {
    if (working) body.current?.scrollTo({ top: 0 });
  }, [working]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape first closes what is open on top, or leaves a field.
      if (e.key !== "Escape" || e.defaultPrevented || isDialogOpen() || document.querySelector("[role=menu]") || e.target instanceof HTMLInputElement) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <aside
      data-slot="guest-panel"
      aria-labelledby="panel-title"
      className="fixed inset-y-0 right-0 z-30 flex w-full flex-col border-input bg-card split:w-110 split:border-l split:shadow-[-12px_0_32px_#0002]"
    >
      <header className="flex items-center gap-3 border-b px-5 py-3.5">
        {icon && <span className="grid size-9 shrink-0 place-items-center rounded-md bg-track text-muted-foreground">{icon}</span>}
        <div className="min-w-0 flex-1">
          <h2 id="panel-title" tabIndex={-1} className="text-lg/6 font-semibold wrap-anywhere outline-none">
            {title}
          </h2>
          {sub}
        </div>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
          <X aria-hidden className="size-4.5" />
        </Button>
      </header>
      <div ref={body} className="min-h-0 flex-1 divide-y overflow-y-auto overscroll-contain *:px-5 *:py-4">
        {children}
      </div>
    </aside>
  );
}
