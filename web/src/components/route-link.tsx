import type { ComponentProps, MouseEvent } from "react";
import { navigate } from "@/hooks/use-route";
import type { CtView } from "@/lib/api";
import { ctPath, pagePath } from "@/lib/route";
import { ctName } from "@/lib/status";
import { cn } from "@/lib/utils";

/** A real link (open in new tab works) that navigates without a page load. */
export function RouteLink({ to, current, ...props }: Omit<ComponentProps<"a">, "href" | "onClick"> & {
  to: string;
  /** This link points at the open page. */
  current?: boolean;
}) {
  const follow = (e: MouseEvent<HTMLAnchorElement>) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(to);
  };
  return <a {...props} href={to} onClick={follow} aria-current={current ? "page" : undefined} />;
}

/** A container's name, which opens its panel. */
export const CtLink = ({ ct, className }: { ct: Pick<CtView, "id" | "name">; className?: string }) => (
  <RouteLink to={ctPath(ct.id)} className={cn("rounded-xs font-semibold hover:underline", className)}>
    {ctName(ct)}
  </RouteLink>
);

export type HostBox = "vm-disks" | "host-details";

/** Opens the Host page at one of its boxes. */
export function openHostBox(box: HostBox) {
  navigate(pagePath("host"));
  // Once the Host page is there. Also when it already was, where the link would do nothing otherwise.
  setTimeout(() => {
    const el = document.getElementById(box);
    el?.scrollIntoView({ block: "start" });
    el?.focus({ preventScroll: true });
  }, 50);
}

export function HostBoxLink({ box, ...props }: Omit<ComponentProps<"a">, "href" | "onClick"> & { box: HostBox }) {
  const follow = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    openHostBox(box);
  };
  return <a {...props} href={pagePath("host")} onClick={follow} />;
}
