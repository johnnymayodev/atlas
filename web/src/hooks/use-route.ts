import { useSyncExternalStore } from "react";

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

export const ctPath = (id: number) => `/ct/${id}`;

/** The CT in the URL (`/ct/207`), or null for the overview. */
export function useSelectedCt(): number | null {
  const path = useSyncExternalStore(subscribe, () => location.pathname);
  const id = /^\/ct\/(\d+)\/?$/.exec(path)?.[1];
  return id ? Number(id) : null;
}
