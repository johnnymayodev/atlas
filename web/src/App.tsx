import { useCallback, useEffect, useRef, useState } from "react";
import { ActionDialog } from "@/components/action-dialog";
import { AptDialog } from "@/components/apt-dialog";
import { AptManyDialog } from "@/components/apt-many-dialog";
import { AppNotices } from "@/components/app-notices";
import { CtPanel } from "@/components/ct-panel";
import { DockerUpdatesDialog, type SetupReason } from "@/components/docker-updates-dialog";
import { Login } from "@/components/login";
import { QuickSearch } from "@/components/quick-search";
import { StartError, StartLoading } from "@/components/start-screen";
import { Nav } from "@/components/nav";
import type { PageProps } from "@/components/page";
import { ActivityPage } from "@/components/pages/activity";
import { GuestsPage } from "@/components/pages/guests";
import { HostPage } from "@/components/pages/host";
import { SettingsPage } from "@/components/pages/settings";
import { UpdatesPage } from "@/components/pages/updates";
import { ShrinkDialog } from "@/components/shrink-dialog";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { VmPanel } from "@/components/vm-panel";
import { useAtlas } from "@/hooks/use-atlas";
import { useNow } from "@/hooks/use-now";
import { navigate, useRoute } from "@/hooks/use-route";
import { useWide } from "@/hooks/use-wide";
import { api, type HistoryRange, setSignedOutHandler } from "@/lib/api";
import { ctPath, PAGE_TITLE, pagePath, vmPath } from "@/lib/route";
import { needsSetup } from "@/lib/setup";
import { cn } from "@/lib/utils";
import { type ActionRequest, ctName, isBroken, updateLists, vmName } from "@/lib/status";

type Session = { authenticated: boolean; passwordSet: boolean };

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    api.session().then(setSession, (err: Error) => setError(err.message));
  };
  useEffect(() => {
    setSignedOutHandler(() => setSession((s) => ({ passwordSet: s?.passwordSet ?? true, authenticated: false })));
    load();
  }, []);

  if (error) {
    return <StartError actions={<Button onClick={load}>Try again</Button>}>{error}</StartError>;
  }
  if (!session) return null;
  if (!session.authenticated) {
    return <Login passwordSet={session.passwordSet} onSignedIn={() => setSession({ passwordSet: true, authenticated: true })} />;
  }
  return <Shell onSignOut={() => setSession({ ...session, authenticated: false })} />;
}

/** Loads the data and owns the dialogs. The pages and the panel show it. */
function Shell({ onSignOut }: { onSignOut: () => void }) {
  const atlas = useAtlas();
  const { route, page } = useRoute();
  const wide = useWide();
  const now = useNow(30_000);
  const [range, setRange] = useState<HistoryRange>("day");
  const [action, setAction] = useState<ActionRequest | null>(null);
  // What the last action did, when its row went away with it. ID 0 is for one that wasn't about a single container.
  const [done, setDone] = useState<{ id: number; text: string } | null>(null);
  // Quick search can act on a container that's nowhere on the page, so its power actions open the panel.
  const [fromSearch, setFromSearch] = useState(false);
  const [setup, setSetup] = useState<SetupReason | null>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const { overview } = atlas;
  const ct = route.page === "ct" ? overview?.cts.find((c) => c.id === route.id) : undefined;
  const vm = route.page === "vm" ? overview?.vms.find((v) => v.id === route.id) : undefined;
  const title = "id" in route ? (ct ? ctName(ct) : vm && vmName(vm)) : PAGE_TITLE[route.page];

  useEffect(() => {
    document.title = title ? `${title} · Atlas` : "Atlas";
  }, [title]);

  const main = useRef<HTMLElement>(null);
  // Proxmox never gives a container and a VM the same ID.
  const openId = "id" in route ? route.id : undefined;
  const openPath = "id" in route ? (route.page === "vm" ? vmPath : ctPath)(route.id) : undefined;
  const closePanel = useCallback(() => navigate(pagePath(page)), [page]);

  // When the panel goes, the keyboard goes back to the container or VM it was about.
  // The page gets narrower next to the panel, and a notice about a failed job pushes it down. Both can move the open row out of view.
  // Good news about one container is old news on another page or in another container's panel.
  // Also when its own panel closes: it was read there.
  useEffect(() => setDone((d) => (d && d.id !== openId ? null : d)), [openId]);
  useEffect(() => setDone(null), [page]);
  const openBroken = ct ? isBroken(ct) : false;
  useEffect(() => {
    if (openPath === undefined) return;
    requestAnimationFrame(() => main.current?.querySelector(`[data-slot=ct-list] a[href="${openPath}"]`)?.closest("tr, li")?.scrollIntoView({ block: "nearest" }));
  }, [openPath, openBroken]);

  useEffect(() => {
    if (openPath === undefined) return;
    return () => {
      requestAnimationFrame(() => {
        if (document.activeElement !== document.body || document.querySelector("[data-slot=guest-panel]")) return;
        // Its row in the list, not its name in a notice above it.
        const at = `a[href="${openPath}"]`;
        const link = main.current?.querySelector<HTMLElement>(`[data-slot=ct-list] ${at}`) ?? main.current?.querySelector<HTMLElement>(at);
        (link ?? main.current)?.focus({ preventScroll: true });
      });
    };
  }, [openPath]);

  const signOut = () => api.logout().then(onSignOut, (err: Error) => setSignOutError(err.message));

  if (!overview) {
    return atlas.loadError ? (
      <StartError>{atlas.loadError} Atlas keeps trying.</StartError>
    ) : (
      <StartLoading>Loading containers…</StartLoading>
    );
  }

  const props: PageProps = {
    overview,
    atlas,
    now,
    range,
    onRange: setRange,
    onAction: (a) => {
      setDone(null);
      setFromSearch(false);
      setAction(a);
    },
    onEnableUpdates: () => setSetup("updates"),
    onUpdateCtl: () => setSetup("ctl"),
  };
  // Where the container is: in its panel when that's open, which covers the page on a phone.
  const doneNotice = done && (
    <Notice tone="ok" role="status" className="mb-4" actions={<Button variant="secondary" onClick={() => setDone(null)}>Dismiss</Button>}>
      {done.text}
    </Notice>
  );
  // On phones the panel covers everything else, so nothing behind it takes the keyboard.
  const covered = openId !== undefined && !wide;

  return (
    <>
      <div inert={covered} className="split:grid split:grid-cols-[12.5rem_minmax(0,1fr)]">
        <a
          href="#main"
          onClick={(e) => {
            e.preventDefault();
            main.current?.focus();
          }}
          className="sr-only z-40 rounded-md bg-primary px-4 py-2.5 font-semibold text-primary-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
        >
          Skip to content
        </a>
        <Nav
          page={page}
          waiting={updateLists(overview.cts).pending.length}
          setup={needsSetup(overview.setup).length}
          onSearch={() => setSearchOpen(true)}
          onSignOut={signOut}
          signOutError={signOutError}
        />
        <main ref={main} id="main" tabIndex={-1} className={cn("@container min-h-dvh min-w-0 px-3 pt-4 pb-10 outline-none split:px-6 split:pt-5", openId !== undefined && "min-[80rem]:pr-[29rem]")}>
          <AppNotices overview={overview} atlas={atlas} selfOpen={ct?.self === true} now={now} openId={openId} page={page} className="mb-4" />
          {done && done.id !== openId && doneNotice}
          {page === "guests" && <GuestsPage {...props} open={openId} />}
          {page === "updates" && <UpdatesPage {...props} open={openId} />}
          {page === "activity" && <ActivityPage {...props} />}
          {page === "host" && <HostPage {...props} />}
          {page === "settings" && <SettingsPage {...props} />}
        </main>
      </div>
      {route.page === "vm" && <VmPanel {...props} id={route.id} onClose={closePanel} />}
      {route.page === "ct" && <CtPanel {...props} id={route.id} onClose={closePanel} notice={done?.id === route.id && doneNotice} />}
      <QuickSearch
        cts={overview.cts}
        vms={overview.vms}
        atlas={atlas}
        open={searchOpen}
        onOpenChange={setSearchOpen}
        onAction={(a) => {
          setDone(null);
          setFromSearch(true);
          setAction(a);
        }}
      />
      {action?.kind === "apt-many" ? (
        <AptManyDialog
          overview={overview}
          atlas={atlas}
          onClose={() => setAction(null)}
          onDone={(text) => setDone({ id: 0, text })}
          onSetup={() => {
            setAction(null);
            setSetup("apt");
          }}
        />
      ) : action?.kind === "apt" ? (
        <AptDialog
          ct={overview.cts.find((c) => c.id === action.id)}
          vm={overview.vms.find((v) => v.id === action.id)}
          atlas={atlas}
          onClose={() => setAction(null)}
          onSetup={() => {
            setAction(null);
            setSetup("apt");
          }}
        />
      ) : action?.kind === "shrink" ? (
        <ShrinkDialog
          ct={overview.cts.find((c) => c.id === action.id)}
          atlas={atlas}
          onClose={() => setAction(null)}
          onSetup={() => {
            setAction(null);
            setSetup("shrink");
          }}
        />
      ) : (
        action && <ActionDialog request={action} cts={overview.cts} atlas={atlas} onClose={() => setAction(null)} onDone={(text) => setDone({ id: action.id, text })} openPanel={fromSearch} />
      )}
      {setup && <DockerUpdatesDialog atlas={atlas} reason={setup} onClose={() => setSetup(null)} />}
    </>
  );
}
