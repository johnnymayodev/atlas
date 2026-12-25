import { Menu, Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { AppNotices } from "@/components/app-notices";
import { SearchButton } from "@/components/quick-search";
import { RouteLink } from "@/components/route-link";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Glass } from "@/components/ui/glass";
import { Notice } from "@/components/ui/notice";
import type { ViewProps } from "@/components/view";
import { WIDE } from "@/hooks/use-wide";
import { CtPage } from "./ct-page";
import { ConsoleNav } from "./nav";
import { ConsolePage } from "./pages";

/** The default view: a sidebar and one page at a time. */
export function Console(props: ViewProps) {
  const { route, overview, atlas, now, onAction } = props;
  const main = useRef<HTMLElement>(null);
  const ct = route.page === "ct" ? overview.cts.find((c) => c.id === route.id) : undefined;

  return (
    <div className="split:pl-72">
      <div aria-hidden className="console-light fixed inset-0 -z-10" />
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          main.current?.focus();
        }}
        className="sr-only z-30 rounded-full bg-primary px-5 py-3 font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>
      <Glass
        lens
        render={<header />}
        className="sticky top-2.5 z-20 mx-3.5 mt-2.5 grid grid-cols-[2.75rem_1fr_2.75rem] items-center rounded-full p-1 split:hidden"
      >
        <Drawer {...props} returnFocus={() => main.current} />
        <Brand className="justify-self-center" />
        <Button variant="ghost" size="icon" aria-label="Quick search" onClick={props.onSearch}>
          <Search aria-hidden className="size-5" />
        </Button>
      </Glass>
      <Glass variant="clear" render={<div />} className="fixed inset-y-3.5 left-3.5 z-20 hidden w-65 flex-col rounded-2xl p-3.5 split:flex">
        <Brand className="mx-3 mt-1.5 mb-3.5 w-fit" />
        <SearchButton onClick={props.onSearch} className="mb-3.5" />
        <ConsoleNav {...props} />
      </Glass>

      <main ref={main} id="main" tabIndex={-1} className="@container mx-auto max-w-6xl px-4.5 pt-7 pb-12 outline-none split:px-7 split:pt-9 lg:px-10">
        <AppNotices overview={overview} atlas={atlas} className="mb-6" />
        {route.page !== "ct" ? (
          <ConsolePage {...props} page={route.page} />
        ) : ct ? (
          <CtPage key={ct.id} ct={ct} tab={route.tab} atlas={atlas} now={now} onAction={onAction} />
        ) : (
          <Notice tone="idle">
            {overview.proxmoxError
              ? `Atlas can't tell whether there's a container with ID ${route.id} until it can read Proxmox.`
              : `There's no container with ID ${route.id}.`}
          </Notice>
        )}
      </main>
    </div>
  );
}

const Brand = ({ className }: { className?: string }) => (
  <RouteLink to="/" className={`rounded-sm text-xl font-bold max-split:py-2 outline-none focus-visible:ring-2 focus-visible:ring-foreground ${className}`}>
    Atlas
  </RouteLink>
);

/** The sidebar on phones. Picking a page closes it and moves on to that page. */
function Drawer({ returnFocus, ...props }: ViewProps & { returnFocus: () => HTMLElement | null }) {
  const [open, setOpen] = useState(false);
  const picked = useRef(false);

  // The sidebar itself shows from here on, so don't leave the drawer over it.
  useEffect(() => {
    const wide = matchMedia(WIDE);
    const close = () => wide.matches && setOpen(false);
    wide.addEventListener("change", close);
    return () => wide.removeEventListener("change", close);
  }, []);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        picked.current = false;
        setOpen(next);
      }}
    >
      <DialogTrigger render={<Button variant="ghost" size="icon" aria-label="Open menu" />}>
        <Menu aria-hidden className="size-5" />
      </DialogTrigger>
      <DialogContent
        finalFocus={() => (picked.current ? returnFocus() : true)}
        className="inset-y-2.5 left-2.5 w-[min(19rem,85%)] p-3.5 duration-200 data-ending-style:-translate-x-[110%] data-starting-style:-translate-x-[110%] motion-safe:transition-transform"
      >
        <div className="mb-2 flex items-center justify-between pl-3">
          <DialogTitle>Atlas</DialogTitle>
          <DialogClose render={<Button variant="ghost" size="icon" aria-label="Close menu" />}>
            <X aria-hidden className="size-5" />
          </DialogClose>
        </div>
        <ConsoleNav
          {...props}
          onPick={() => {
            picked.current = true;
            setOpen(false);
          }}
        />
      </DialogContent>
    </Dialog>
  );
}
