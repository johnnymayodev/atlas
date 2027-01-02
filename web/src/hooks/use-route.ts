import { useMemo, useSyncExternalStore } from "react";
import { pageOf, parseRoute } from "@/lib/route";

const listeners = new Set<() => void>();

function subscribe(fn: () => void) {
  listeners.add(fn);
  window.addEventListener("popstate", fn);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("popstate", fn);
  };
}

const currentPage = () => pageOf(location.pathname, (history.state as { under?: unknown } | null)?.under);

/** Opens a page at its top. A container or a VM opens over the page that's there, which stays where it is. */
export function navigate(path: string) {
  if (path === location.pathname) return;
  const under = currentPage();
  history.pushState({ under }, "", path);
  // Not on Back: the browser returns to the old place itself.
  if (currentPage() !== under) window.scrollTo(0, 0);
  for (const fn of listeners) fn();
}

/** What the URL asks for, and the page to show: with a panel open, the one behind it. */
export function useRoute() {
  const path = useSyncExternalStore(subscribe, () => location.pathname);
  const page = useSyncExternalStore(subscribe, currentPage);
  return useMemo(() => ({ route: parseRoute(path), page }), [path, page]);
}
