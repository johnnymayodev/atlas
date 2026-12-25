// What each URL path means, in both views. No DOM here, so it can be tested.

export const PAGES = ["containers", "updates", "activity", "host"] as const;
export const CT_TABS = ["overview", "images", "updates", "power"] as const;

export type Page = (typeof PAGES)[number];
export type CtTab = (typeof CT_TABS)[number];
export type Route = { page: Page } | { page: "ct"; id: number; tab: CtTab };

export const PAGE_TITLE: Record<Page, string> = { containers: "Containers", updates: "Updates", activity: "Activity", host: "Host" };

const isOneOf = <T extends string>(list: readonly T[], value: string | undefined): value is T =>
  (list as readonly string[]).includes(value ?? "");

/** Unknown paths open the container list, and unknown tabs the overview tab. */
export function parseRoute(path: string): Route {
  const ct = /^\/ct\/(\d+)(?:\/([a-z]+))?\/?$/.exec(path);
  if (ct) return { page: "ct", id: Number(ct[1]), tab: isOneOf(CT_TABS, ct[2]) ? ct[2] : "overview" };
  const page = /^\/([a-z]+)\/?$/.exec(path)?.[1];
  return { page: isOneOf(PAGES, page) ? page : "containers" };
}

export const pagePath = (page: Page) => (page === "containers" ? "/" : `/${page}`);

export const ctPath = (id: number, tab: CtTab = "overview") => (tab === "overview" ? `/ct/${id}` : `/ct/${id}/${tab}`);

/** The panel the map opens for a route: a container, the host, or none. */
export function mapPanel(route: Route): number | "host" | null {
  if (route.page === "ct") return route.id;
  return route.page === "host" || route.page === "activity" ? "host" : null;
}
