import type { MouseEvent, ReactNode } from "react";
import { StateDot, StatusPill } from "@/components/status-pill";
import { Button } from "@/components/ui/button";
import { navigate } from "@/hooks/use-route";
import type { CtView } from "@/lib/api";
import { ctPath } from "@/lib/route";
import { blockedReason, canOfferUpdate, ctName, ctStatus } from "@/lib/status";
import { cn } from "@/lib/utils";

/** A real link (open in new tab works) that navigates without a page load. */
export function RouteLink({ to, className, children, current }: {
  to: string;
  className?: string;
  children: ReactNode;
  current?: boolean;
}) {
  const onClick = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  return (
    <a href={to} onClick={onClick} className={className} aria-current={current ? "page" : undefined}>
      {children}
    </a>
  );
}

export function CtList({ cts, selected, onUpdate }: {
  cts: CtView[];
  selected: number | null;
  onUpdate: (id: number) => void;
}) {
  return (
    <ul className="divide-y border-y">
      {cts.map((ct) => (
        <li
          key={ct.id}
          className={cn(
            "relative flex items-center gap-3 px-4 py-2.5 hover:bg-muted",
            ct.id === selected && "bg-muted shadow-[inset_3px_0_0_var(--info)]",
          )}
        >
          <StateDot state={ct.status} />
          <div className="min-w-0 flex-1">
            <RouteLink
              to={ctPath(ct.id)}
              current={ct.id === selected}
              className="block truncate text-sm font-medium outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
            >
              {ctName(ct)}
            </RouteLink>
            <p className="truncate text-xs text-muted-foreground">
              {ct.id}
              {ct.ip && ` · ${ct.ip}`}
              {ct.status && ct.status !== "running" && ` · ${ct.status}`}
            </p>
          </div>
          <StatusPill status={ctStatus(ct)} />
          {canOfferUpdate(ct) && !blockedReason(ct) && (
            <Button size="sm" variant="secondary" className="relative z-10" onClick={() => onUpdate(ct.id)} aria-label={`Update ${ctName(ct)}`}>
              Update
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
