// What each URL path means. No DOM here, so it can be tested.

export const PAGES = ["guests", "updates", "activity", "host", "settings"] as const;

export type Page = (typeof PAGES)[number];
/** A container or a VM opens in a panel over the page it was opened from. */
export type Route = { page: Page } | { page: "ct" | "vm"; id: number };

/** Guests is what Proxmox calls containers and VMs together. */
export const PAGE_TITLE: Record<Page, string> = { guests: "Guests", updates: "Updates", activity: "Activity", host: "Host", settings: "Settings" };

const isPage = (value: unknown): value is Page => (PAGES as readonly unknown[]).includes(value);

/** Unknown paths open the list of guests. A container can have a word after its ID, from when it had tabs. */
export function parseRoute(path: string): Route {
  const ct = /^\/ct\/(\d+)(?:\/[a-z]+)?\/?$/.exec(path);
  if (ct) return { page: "ct", id: Number(ct[1]) };
  const vm = /^\/vm\/(\d+)\/?$/.exec(path);
  if (vm) return { page: "vm", id: Number(vm[1]) };
  const page = /^\/([a-z]+)\/?$/.exec(path)?.[1];
  return { page: isPage(page) ? page : "guests" };
}

export const pagePath = (page: Page) => (page === "guests" ? "/" : `/${page}`);

export const ctPath = (id: number) => `/ct/${id}`;

export const vmPath = (id: number) => `/vm/${id}`;

/** The page that shows for a path, also behind a panel. `under` is what the history entry remembers. */
export function pageOf(path: string, under: unknown): Page {
  const route = parseRoute(path);
  if (!("id" in route)) return route.page;
  return isPage(under) ? under : "guests";
}
