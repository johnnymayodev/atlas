// Which of the two views this browser shows. Kept in localStorage, so a phone
// and a desktop can differ. No DOM here, so it can be tested.

export type View = "console" | "map";

export const VIEW_LABEL: Record<View, string> = { console: "Console view", map: "Map view" };

const KEY = "atlas-view";
const DEFAULT: View = "console";

/** The part of `localStorage` used here. */
type Store = { getItem(key: string): string | null; setItem(key: string, value: string): void };

/**
 * `storage` is a function because reading `localStorage` can throw by itself,
 * for example when a browser blocks site data. The choice then lasts until the
 * page is reloaded. Other open tabs keep their view until they reload too.
 */
export function createViewStore(storage: () => Store) {
  const listeners = new Set<() => void>();
  let view = DEFAULT;
  try {
    const saved = storage().getItem(KEY);
    if (saved === "console" || saved === "map") view = saved;
  } catch {
    // The default is fine.
  }
  return {
    get: () => view,
    set(next: View) {
      if (next === view) return;
      view = next;
      try {
        storage().setItem(KEY, next);
      } catch {
        // Not remembered, but it still switches.
      }
      for (const fn of listeners) fn();
    },
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
  };
}
