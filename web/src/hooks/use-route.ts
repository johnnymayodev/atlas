import { useMemo, useSyncExternalStore } from "react";
import { parseRoute } from "@/lib/route";

const listeners = new Set<() => void>();

function subscribe(fn: () => void) {
  listeners.add(fn);
  window.addEventListener("popstate", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("popstate", fn);
  };
}

/** Opens a page at its top. `keepScroll` is for parts of a page, such as tabs. */
export function navigate(path: string, { keepScroll = false } = {}) {
  if (path === location.pathname) return;
  history.pushState(null, "", path);
  // Not on Back: the browser returns to the old place itself.
  if (!keepScroll) window.scrollTo(0, 0);
  for (const fn of listeners) fn();
}

/** The page in the URL. See lib/route.ts for the paths. */
export function useRoute() {
  const path = useSyncExternalStore(subscribe, () => location.pathname);
  return useMemo(() => parseRoute(path), [path]);
}
