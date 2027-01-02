import { useEffect } from "react";
import { RouteLink } from "@/components/route-link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { useDismissed } from "@/hooks/use-dismissed";
import type { SetupItem } from "@/lib/api";
import { pagePath } from "@/lib/route";
import { needsSetup, newOptional } from "@/lib/setup";
import { cn } from "@/lib/utils";

/**
 * What has to be done outside Atlas, above every page until it's done. When there's nothing, what could be,
 * until it was seen. Settings has the steps, so it doesn't show there.
 */
export function SetupNotices({ setup, onSettings }: { setup: SetupItem[]; onSettings: boolean }) {
  const [seen, setSeen] = useDismissed("atlas.seen-setup");
  const needed = needsSetup(setup);
  const fresh = newOptional(setup, seen);
  const freshIds = fresh.map((i) => i.id).join();
  const markSeen = () => setSeen([...seen, ...fresh.map((i) => i.id)]);
  // Settings lists them, so they've been seen there.
  useEffect(() => {
    if (onSettings && freshIds) markSeen();
  }, [onSettings, freshIds]);
  if (onSettings) return null;
  return (
    <>
      {needed.length > 0 && (
        <Notice
          tone="warn"
          role="status"
          actions={
            <RouteLink to={pagePath("settings")} className={buttonVariants()}>
              How to fix {needed.length === 1 ? "it" : "them"}
            </RouteLink>
          }
        >
          {needed.length === 1 ? (
            <>
              <span className="font-semibold">{needed[0]!.title}:</span> {needed[0]!.detail}
            </>
          ) : (
            <>
              <span className="font-semibold">{needed.length} things outside Atlas need fixing:</span> {names(needed)}.
            </>
          )}
        </Notice>
      )}
      {needed.length === 0 && fresh.length > 0 && (
        <Notice
          tone="info"
          role="status"
          actions={
            <>
              <RouteLink to={pagePath("settings")} className={cn(buttonVariants({ variant: "secondary" }))}>
                See how
              </RouteLink>
              <Button variant="secondary" onClick={markSeen}>
                Dismiss
              </Button>
            </>
          }
        >
          Optional, and needs setup outside Atlas: {names(fresh)}.
        </Notice>
      )}
    </>
  );
}

const names = (items: SetupItem[]) => items.map((i) => i.title).join(", ");
