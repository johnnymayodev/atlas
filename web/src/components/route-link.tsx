import type { ComponentProps, MouseEvent } from "react";
import { navigate } from "@/hooks/use-route";

/** A real link (open in new tab works) that navigates without a page load. */
export function RouteLink({ to, current, onClick, ...props }: Omit<ComponentProps<"a">, "href"> & {
  to: string;
  /** This link points at the open page. */
  current?: boolean;
}) {
  const follow = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    onClick?.(e);
    navigate(to);
  };
  return <a {...props} href={to} onClick={follow} aria-current={current ? "page" : undefined} />;
}
