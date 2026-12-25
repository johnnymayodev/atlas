import { type LucideIcon, PanelLeft, Workflow } from "lucide-react";
import { Button } from "@/components/ui/button";
import { setView } from "@/hooks/use-view";
import { cn } from "@/lib/utils";
import { VIEW_LABEL, type View } from "@/lib/view";

export const VIEW_ICON: Record<View, LucideIcon> = { console: PanelLeft, map: Workflow };

/** Shows the other view. The URL stays, so the same container stays open. */
export function ViewSwitch({ to, compact, className }: {
  to: View;
  /** Only the icon on phones. */
  compact?: boolean;
  className?: string;
}) {
  const Icon = VIEW_ICON[to];
  return (
    <Button variant="ghost" className={cn(compact && "max-split:w-11 max-split:px-0", className)} onClick={() => setView(to)}>
      <Icon aria-hidden className="size-5" />
      <span className={cn(compact && "max-split:sr-only")}>{VIEW_LABEL[to]}</span>
    </Button>
  );
}
