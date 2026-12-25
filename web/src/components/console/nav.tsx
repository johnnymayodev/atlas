import { Box, CircleArrowUp, Clock, Cpu, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { RouteLink } from "@/components/route-link";
import { Button } from "@/components/ui/button";
import { toneDot } from "@/components/status-pill";
import type { ViewProps } from "@/components/view";
import { ctPath, PAGES, type Page, pagePath } from "@/lib/route";
import { ctName, ctStatus, updateLists } from "@/lib/status";
import { cn } from "@/lib/utils";
import { PAGE_TITLE } from "./pages";

const ICONS: Record<Page, LucideIcon> = { containers: Box, updates: CircleArrowUp, activity: Clock, host: Cpu };

/** The sidebar's content, also inside the phone's drawer. */
export function ConsoleNav({ route, overview, onSignOut, signOutError, onPick }: ViewProps & { onPick?: () => void }) {
  const pending = updateLists(overview.cts).pending.length;
  return (
    <>
      <nav aria-label="Main" className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 [scrollbar-width:thin]">
        <ul>
          {PAGES.map((page) => {
            const Icon = ICONS[page];
            return (
              <li key={page}>
                <Item to={pagePath(page)} current={route.page === page} onPick={onPick} className="min-h-11 split:min-h-10.5">
                  <Icon aria-hidden className="size-5 shrink-0" />
                  {PAGE_TITLE[page]}
                  {page === "updates" && pending > 0 && (
                    <span className="ml-auto tabular-nums">
                      {pending}
                      <span className="sr-only"> waiting</span>
                    </span>
                  )}
                </Item>
                {page === "containers" && overview.cts.length > 0 && (
                  // In ID order, so nothing jumps when a state changes.
                  <ul className="mt-0.5 mb-2 ml-5.5 border-l border-fill-strong pl-2.5">
                    {overview.cts.map((ct) => {
                      const { tone, text } = ctStatus(ct);
                      return (
                        <li key={ct.id}>
                          <Item to={ctPath(ct.id)} current={route.page === "ct" && route.id === ct.id} onPick={onPick} className="min-h-11 split:min-h-9">
                            <span className="truncate">{ctName(ct)}</span>
                            <span className="sr-only">, {text}</span>
                            {tone !== "ok" && tone !== "idle" && <span aria-hidden title={text} className={cn("ml-auto size-2 shrink-0 rounded-full", toneDot[tone])} />}
                          </Item>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="pt-2">
        <Button variant="ghost" className="w-full justify-start px-3 font-medium" onClick={onSignOut}>
          Sign out
        </Button>
        {signOutError && (
          <p role="alert" className="px-3 text-sm">
            {signOutError}
          </p>
        )}
      </div>
    </>
  );
}

function Item({ to, current, onPick, className, children }: { to: string; current: boolean; onPick?: () => void; className?: string; children: ReactNode }) {
  return (
    <RouteLink
      to={to}
      current={current}
      onClick={onPick}
      className={cn(
        "flex items-center gap-3 rounded-md px-3 font-medium outline-none hover:bg-fill focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-inset",
        current && "bg-fill font-semibold",
        className,
      )}
    >
      {children}
    </RouteLink>
  );
}
