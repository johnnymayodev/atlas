import { Search } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AppNotices } from "@/components/app-notices";
import { CheckButton } from "@/components/check-updates";
import { RouteLink } from "@/components/route-link";
import { Button } from "@/components/ui/button";
import { isDialogOpen } from "@/components/ui/dialog";
import { Glass } from "@/components/ui/glass";
import { pageFocus, type ViewProps } from "@/components/view";
import { ViewSwitch } from "@/components/view-switch";
import { navigate } from "@/hooks/use-route";
import { useWide } from "@/hooks/use-wide";
import { mapLayout } from "@/lib/map-layout";
import { mapPanel, pagePath } from "@/lib/route";
import { updateLists } from "@/lib/status";
import { cn } from "@/lib/utils";
import { MapCanvas } from "./canvas";
import { CtNode, HostNode, Wires } from "./nodes";
import { MapPanel } from "./panel";

const close = () => navigate(pagePath("containers"), { keepScroll: true });

/** The host and its containers as connected nodes. A list under the host on phones. */
export default function MapView(props: ViewProps) {
  const { route, overview, atlas } = props;
  const { cts } = overview;
  const wide = useWide();
  const panel = mapPanel(route);
  const ids = cts.map((c) => c.id).join();
  const layout = useMemo(() => mapLayout(ids ? ids.split(",").map(Number) : []), [ids]);
  const pending = updateLists(cts).pending.length;

  // The host panel shows two pages, so the page is part of what's open.
  const shown = route.page === "ct" ? String(route.id) : panel && route.page;
  const before = useRef(shown);
  useEffect(() => {
    const last = before.current;
    before.current = shown;
    if (last === shown) return;
    if (shown !== null) return pageFocus()?.focus({ preventScroll: true });
    // Back to the node, unless closing it was done from somewhere else.
    if (document.activeElement && document.activeElement !== document.body) return;
    const node = document.querySelector<HTMLElement>(`[data-node="${Number(last) ? last : "host"}"] a`);
    (node ?? pageFocus())?.focus({ preventScroll: true });
  }, [shown]);

  useEffect(() => {
    if (shown === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !isDialogOpen()) close();
    };
    // Before a dialog closes on the same key.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [shown]);

  const selected = panel === "host" ? layout.host : panel === null ? null : (layout.nodes.find((n) => n.id === panel) ?? layout.host);
  // On phones the panel covers most of the page, so it takes over.
  const covered = !wide && panel !== null;

  // The map keeps clear of the notices, so they never hide a container.
  const notices = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    const el = notices.current!;
    const measure = () => setTop(el.offsetHeight && el.getBoundingClientRect().bottom);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const nodes = cts.map((ct) => (
    <CtNode key={ct.id} ct={ct} open={panel === ct.id} rect={wide ? layout.nodes.find((n) => n.id === ct.id) : undefined} />
  ));

  return (
    <div className={cn("min-h-dvh bg-(--map-ground)", !wide && "map-dots")}>
      <Glass
        lens
        render={<header inert={covered} />}
        className="sticky top-2.5 z-20 mx-3.5 mt-2.5 flex items-center gap-1 rounded-full p-1 pl-4.5 split:fixed split:top-5 split:left-5 split:m-0 split:p-1.5 split:pl-6"
      >
        <RouteLink to="/" className="rounded-sm text-xl font-bold outline-none focus-visible:ring-2 focus-visible:ring-foreground max-split:py-2 max-[21.5rem]:sr-only">
          Atlas
        </RouteLink>
        <span className="mx-3 text-muted-foreground max-split:hidden">
          {pending ? `${pending} of ${cts.length} waiting for you` : overview.lastCheck === null ? "Not checked yet" : "Nothing waiting"}
        </span>
        <Button variant="ghost" size="icon" aria-label="Quick search" className="max-split:ml-auto" onClick={props.onSearch}>
          <Search aria-hidden className="size-5" />
        </Button>
        <ViewSwitch to="console" compact />
        <CheckButton {...props} />
      </Glass>
      <main id="main" tabIndex={-1} inert={covered} className="outline-none max-split:px-3.5 max-split:pt-5 max-split:pb-10">
        <h1 className="sr-only">Containers</h1>
        <div ref={notices} className="split:fixed split:top-22 split:left-5 split:z-20 split:w-100">
          <AppNotices
            overview={overview}
            atlas={atlas}
            className="max-split:mb-5 glass glass-thick rounded-2xl p-3 split:max-h-[50dvh] split:overflow-y-auto"
          />
        </div>
        {wide ? (
          <MapCanvas layout={layout} top={top} selected={selected}>
            <Wires layout={layout} cts={cts} />
            <HostNode overview={overview} open={panel === "host"} rect={layout.host} />
            <ul>{nodes}</ul>
          </MapCanvas>
        ) : (
          <>
            <HostNode overview={overview} open={panel === "host"} />
            <ul>{nodes}</ul>
          </>
        )}
      </main>
      {covered && <div aria-hidden onClick={close} className="fixed inset-0 z-30 bg-black/30 dark:bg-black/60" />}
      {panel !== null && <MapPanel key={shown} {...props} onClose={close} />}
    </div>
  );
}
