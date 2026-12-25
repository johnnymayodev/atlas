import { useEffect, useState } from "react";
import { ActionDialog } from "@/components/action-dialog";
import { Console } from "@/components/console/console";
import { DockerUpdatesDialog } from "@/components/docker-updates-dialog";
import { Login } from "@/components/login";
import { QuickSearch } from "@/components/quick-search";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { useAtlas } from "@/hooks/use-atlas";
import { useNow } from "@/hooks/use-now";
import { useRoute } from "@/hooks/use-route";
import { api, setSignedOutHandler } from "@/lib/api";
import { PAGE_TITLE } from "@/lib/route";
import { type ActionRequest, ctName } from "@/lib/status";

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

/** Loads the data and owns the dialogs. The view shows it. */
function Shell({ onSignOut }: { onSignOut: () => void }) {
  const atlas = useAtlas();
  const route = useRoute();
  const now = useNow(30_000);
  const [action, setAction] = useState<ActionRequest | null>(null);
  const [pairOpen, setPairOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const { overview } = atlas;
  const ct = route.page === "ct" ? overview?.cts.find((c) => c.id === route.id) : undefined;
  const title = route.page !== "ct" ? PAGE_TITLE[route.page] : ct && ctName(ct);

  useEffect(() => {
    document.title = title ? `${title} · Atlas` : "Atlas";
  }, [title]);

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
    <>
      <Console
        route={route}
        overview={overview}
        atlas={atlas}
        now={now}
        onAction={setAction}
        onEnableUpdates={() => setPairOpen(true)}
        onSearch={() => setSearchOpen(true)}
        onSignOut={signOut}
        signOutError={signOutError}
      />
      <QuickSearch cts={overview.cts} atlas={atlas} open={searchOpen} onOpenChange={setSearchOpen} onAction={setAction} />
      {action && <ActionDialog request={action} cts={overview.cts} atlas={atlas} onClose={() => setAction(null)} />}
      {pairOpen && <DockerUpdatesDialog atlas={atlas} onClose={() => setPairOpen(false)} />}
    </>
  );
}
