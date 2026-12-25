import type { ComponentProps, MouseEvent, ReactNode } from "react";
import { navigate } from "@/hooks/use-route";
import { type Page, pagePath } from "@/lib/route";

/** A real link (open in new tab works) that navigates without a page load. */
export function RouteLink({ to, current, keepScroll, onClick, ...props }: Omit<ComponentProps<"a">, "href"> & {
  to: string;
  /** This link points at the open page. */
  current?: boolean;
  /** Stay at this place of the page, for what opens on top of it. */
  keepScroll?: boolean;
}) {
  const follow = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onClick?.(e);
    navigate(to, { keepScroll });
  };
  return <a {...props} href={to} onClick={follow} aria-current={current ? "page" : undefined} />;
}

/** An underlined link to a page, next to a heading or in a breadcrumb. */
export const PageLink = ({ page, keepScroll, children }: { page: Page; keepScroll?: boolean; children: ReactNode }) => (
  <RouteLink
    to={pagePath(page)}
    keepScroll={keepScroll}
    className="rounded-sm text-sm underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-split:-my-3 max-split:py-3"
  >
    {children}
  </RouteLink>
);
