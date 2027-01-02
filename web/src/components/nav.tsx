import { Activity, Box, CircleArrowUp, HardDrive, LogOut, type LucideIcon, Search, Server, Settings } from "lucide-react";
import { SEARCH_KEYS } from "@/components/quick-search";
import { RouteLink } from "@/components/route-link";
import { PAGE_TITLE, PAGES, type Page, pagePath } from "@/lib/route";
import { cn } from "@/lib/utils";

export const PAGE_ICON: Record<Page, LucideIcon> = { guests: Box, updates: CircleArrowUp, activity: Activity, host: HardDrive, settings: Settings };

const BADGE = "ml-auto min-w-5 rounded-full bg-badge px-1.5 text-center text-xs font-semibold text-badge-foreground";

const ITEM = "flex h-11 items-center gap-2.5 rounded-md px-2.5 hover:bg-sidebar-accent split:h-9";

type Props = {
  page: Page;
  /** Containers that need someone. */
  waiting: number;
  /** What has to be fixed outside Atlas. */
  setup: number;
  onSearch: () => void;
  onSignOut: () => void;
  signOutError: string | null;
};

/** A column on the left. On phones, a bar on top with the pages below it. */
export function Nav({ page, waiting, setup, onSearch, onSignOut, signOutError }: Props) {
  return (
    <div className="flex flex-wrap items-center gap-x-1 border-b bg-sidebar px-2 py-1.5 text-sidebar-foreground [--ring:#7db0ff] split:sticky split:top-0 split:h-dvh split:flex-col split:flex-nowrap split:items-stretch split:gap-0 split:border-r split:border-b-0 split:px-2.5 split:py-4">
      <RouteLink
        to="/"
        className="mr-auto flex h-11 items-center gap-2.5 rounded-md px-2.5 text-lg font-semibold text-sidebar-accent-foreground split:mr-0 split:mb-3 split:h-8"
      >
        <Server aria-hidden className="size-5" />
        Atlas
      </RouteLink>
      <button
        type="button"
        aria-label="Quick search"
        aria-keyshortcuts="Control+K Meta+K"
        onClick={onSearch}
        className={cn(ITEM, "split:mb-3 split:border split:border-sidebar-accent")}
      >
        <Search aria-hidden className="size-4 max-split:size-5" />
        <span className="max-split:hidden">Search</span>
        <kbd aria-hidden className="ml-auto font-sans text-xs max-split:hidden">
          {SEARCH_KEYS}
        </kbd>
      </button>
      <nav aria-label="Pages" className="max-split:order-last max-split:w-full">
        <ul className="flex max-split:justify-between split:flex-col split:gap-0.5">
          {PAGES.filter((p) => p !== "settings").map((p) => {
            const Icon = PAGE_ICON[p];
            return (
              <li key={p}>
                <RouteLink
                  to={pagePath(p)}
                  current={p === page}
                  className={cn(ITEM, "max-split:gap-1.5", p === page && "bg-sidebar-accent font-semibold text-sidebar-accent-foreground")}
                >
                  <Icon aria-hidden className="size-4 max-split:hidden" />
                  {PAGE_TITLE[p]}
                  {p === "updates" && waiting > 0 && (
                    <span className={BADGE}>
                      {waiting}
                      <span className="sr-only"> waiting</span>
                    </span>
                  )}
                </RouteLink>
              </li>
            );
          })}
        </ul>
      </nav>
      {/* On phones it's an icon next to Search: the bar below has no room for a fifth page. */}
      <RouteLink
        to={pagePath("settings")}
        current={page === "settings"}
        className={cn(ITEM, "split:mt-auto", page === "settings" && "bg-sidebar-accent font-semibold text-sidebar-accent-foreground")}
      >
        <Settings aria-hidden className="size-4 max-split:size-5" />
        <span className="max-split:sr-only">{PAGE_TITLE.settings}</span>
        {setup > 0 && (
          <span className={BADGE}>
            {setup}
            <span className="sr-only"> to fix</span>
          </span>
        )}
      </RouteLink>
      <div>
        {signOutError && (
          <p role="alert" className="px-2.5 py-2 text-xs">
            {signOutError}
          </p>
        )}
        <button type="button" onClick={onSignOut} className={cn(ITEM, "w-full")}>
          <LogOut aria-hidden className="size-4 max-split:size-5" />
          <span className="max-split:sr-only">Sign out</span>
        </button>
      </div>
    </div>
  );
}
