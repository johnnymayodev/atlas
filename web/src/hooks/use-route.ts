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

export function navigate(path: string) {
  if (path === location.pathname) return;
  history.pushState(null, "", path);
  for (const fn of listeners) fn();
}

/** The page in the URL. See lib/route.ts for the paths. */
export function useRoute() {
  const path = useSyncExternalStore(subscribe, () => location.pathname);
  return useMemo(() => parseRoute(path), [path]);
}
