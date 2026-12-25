import { useEffect, useState } from "react";
import { ActionDialog, type ActionRequest } from "@/components/action-dialog";
import { CtList, RouteLink } from "@/components/ct-list";
import { CtPane } from "@/components/ct-pane";
import { DockerUpdatesDialog } from "@/components/docker-updates-dialog";
import { Login } from "@/components/login";
import { OverviewPane } from "@/components/overview-pane";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { useAtlas } from "@/hooks/use-atlas";
import { useNow } from "@/hooks/use-now";
import { useRoute } from "@/hooks/use-route";
import { api, setSignedOutHandler } from "@/lib/api";
import { ctName } from "@/lib/status";
import { cn } from "@/lib/utils";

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
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-4">
        <Notice tone="bad" role="alert" actions={<Button size="sm" variant="secondary" onClick={load}>Try again</Button>}>
          {error}
        </Notice>
      </main>
    );
  }
  if (!session) return null;
  if (!session.authenticated) {
    return <Login passwordSet={session.passwordSet} onSignedIn={() => setSession({ passwordSet: true, authenticated: true })} />;
  }
  return <Shell onSignOut={() => setSession({ ...session, authenticated: false })} />;
}

function Shell({ onSignOut }: { onSignOut: () => void }) {
  const atlas = useAtlas();
  const route = useRoute();
  const selected = route.page === "ct" ? route.id : null;
  const now = useNow(30_000);
  const [action, setAction] = useState<ActionRequest | null>(null);
  const [pairOpen, setPairOpen] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const { overview } = atlas;
  const ct = overview?.cts.find((c) => c.id === selected);

  useEffect(() => {
    document.title = ct ? `${ctName(ct)} · Atlas` : "Atlas";
  }, [ct && ctName(ct)]);

  // One column on phones: a newly opened page starts at its top.
  useEffect(() => {
    window.scrollTo(0, 0); // not returned: newer browsers return a promise here
  }, [selected]);

  const signOut = () => api.logout().then(onSignOut, (err: Error) => setSignOutError(err.message));

  if (!overview) {
    return (
      <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-4 text-sm">
        {atlas.loadError ? (
          <Notice tone="bad" role="alert">{atlas.loadError} Atlas keeps trying.</Notice>
        ) : (
          <p className="text-center text-muted-foreground">Loading containers…</p>
        )}
      </main>
    );
  }

  return (
    <div className="flex min-h-dvh flex-col split:grid split:h-dvh split:grid-cols-[24rem_1fr]">
      <nav
        aria-label="Containers"
        className={cn("order-2 flex flex-col split:order-1 split:overflow-y-auto split:border-r split:bg-card", selected !== null && "max-split:hidden")}
      >
        <div className="flex items-center gap-3 px-4 py-3">
          <RouteLink to="/" current={selected === null} className="rounded-sm text-lg font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Atlas
          </RouteLink>
          {overview.dockerUpdatesEnabled ? (
            <Button variant="secondary" size="sm" className="ml-auto" disabled={atlas.checking} onClick={atlas.check}>
              {atlas.checking ? "Checking…" : "Check now"}
            </Button>
          ) : (
            <Button variant="secondary" size="sm" className="ml-auto" onClick={() => setPairOpen(true)}>
              Enable updates
            </Button>
          )}
        </div>
        <CtList cts={overview.cts} selected={selected} onUpdate={(id) => setAction({ kind: "update", id })} />
        <div className="mt-auto p-3">
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={signOut}>
            Sign out
          </Button>
          {signOutError && <p role="alert" className="px-3 text-sm text-destructive">{signOutError}</p>}
        </div>
      </nav>

      <main className="@container order-1 min-w-0 p-4 split:order-2 split:overflow-y-auto split:p-6">
        <div className="mx-auto flex max-w-4xl flex-col gap-4">
          {selected !== null && (
            <RouteLink to="/" className="w-fit rounded-sm py-1 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring split:hidden">
              ← Containers
            </RouteLink>
          )}
          {atlas.loadError && <Notice tone="bad" role="alert">{atlas.loadError} The page shows the last data it got.</Notice>}
          {overview.proxmoxError && (
            <Notice tone="warn">Can't read live status from Proxmox: {overview.proxmoxError}</Notice>
          )}
          {atlas.checkError && (
            <Notice
              tone="bad"
              role="alert"
              actions={<Button size="sm" variant="secondary" onClick={atlas.dismissCheckError}>Dismiss</Button>}
            >
              The check for updates failed: {atlas.checkError}
            </Notice>
          )}
          {selected === null ? (
            <OverviewPane overview={overview} atlas={atlas} now={now} onAction={setAction} onEnableUpdates={() => setPairOpen(true)} />
          ) : ct ? (
            <CtPane key={ct.id} ct={ct} atlas={atlas} now={now} onAction={setAction} />
          ) : (
            <Notice tone="idle">There's no container with ID {selected}.</Notice>
          )}
        </div>
      </main>

      {action && <ActionDialog request={action} cts={overview.cts} atlas={atlas} onClose={() => setAction(null)} />}
      {pairOpen && <DockerUpdatesDialog atlas={atlas} onClose={() => setPairOpen(false)} />}
    </div>
  );
}
