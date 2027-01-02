// Guides the user through enabling Docker image checks and 1-click updates
// with a single copy-paste command on the Proxmox host.
import { Check, ChevronRight, Copy } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import type { Atlas } from "@/hooks/use-atlas";
import { api, type PairingStart } from "@/lib/api";
import { copyText } from "@/lib/copy";
import { appProblem, canOfferUpdate, noContainersSeen, sentence } from "@/lib/status";

const POLL_MS = 2_500;

/** Names that mean "this computer", which is a different one on the Proxmox host. */
const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/;

/** Why the command is shown: for updates, because atlas-ctl is too old to shrink disks or to run apt, or to update it for its own sake. */
export type SetupReason = "updates" | "shrink" | "apt" | "ctl";

const AGAIN: Record<SetupReason, { title: string; text: string }> = {
  updates: {
    title: "Set up Atlas updates",
    text: "Run this command as root on your Proxmox host. It installs the helper that belongs to this version of Atlas, and prints the lines to add to /etc/atlas/cts.conf. Add them, then press Check now.",
  },
  shrink: {
    title: "Update atlas-ctl",
    text: "Run this command as root on your Proxmox host. It installs the atlas-ctl that belongs to this version of Atlas and leaves your /etc/atlas/cts.conf as it is. Then you can shrink disks.",
  },
  apt: {
    title: "Update atlas-ctl",
    text: "Run this command as root on your Proxmox host. It installs the atlas-ctl that belongs to this version of Atlas and leaves your /etc/atlas/cts.conf as it is. Then you can update packages.",
  },
  ctl: {
    title: "Update atlas-ctl",
    text: "Run this command as root on your Proxmox host. It installs the atlas-ctl that belongs to this version of Atlas and leaves your /etc/atlas/cts.conf as it is.",
  },
};

export function DockerUpdatesDialog({ atlas, reason, onClose }: { atlas: Atlas; reason: SetupReason; onClose: () => void }) {
  const [pairing, setPairing] = useState<PairingStart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  // The command has a token that only works for a while. Counted from when the answer came, so a wrong clock here doesn't matter.
  const [expired, setExpired] = useState(false);
  const [lifetime, setLifetime] = useState<number | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);
  const [savingManual, setSavingManual] = useState(false);
  const [connected, setConnected] = useState(false);
  const triggeredCheck = useRef(false);
  // Already paired: the command is only run again, for a newer atlas-ctl.
  const [again] = useState(atlas.overview?.dockerUpdatesEnabled === true);
  // The command makes Atlas ask the host again. For "updates" it also prints lines to add, so the text has to stay.
  const ctl = atlas.overview?.atlasCtl;
  const [askedBefore, setAskedBefore] = useState(ctl?.checkedAt ?? null);
  const [pairedBefore, setPairedBefore] = useState(ctl?.pairedAt ?? null);
  // As it was when the dialog opened, so the title doesn't change when the command has run.
  const [wasOutdated] = useState(ctl?.state === "outdated");
  const checkedSince = again && reason !== "updates" && ctl !== undefined && ctl.checkedAt !== askedBefore;
  const updated = checkedSince && ctl.state === "current";
  // The command ran and used up its token, but Atlas can't reach the helper. Waiting on won't change that.
  // Atlas also asks by itself while the helper is away, so an answer alone doesn't mean that the command ran.
  const ran = checkedSince && ctl.pairedAt !== null && ctl.pairedAt !== pairedBefore && (ctl.checkedAt ?? 0) >= ctl.pairedAt;
  const unreachable = ran && ctl.state === "unreachable";

  // Only the answer to the last request counts: each one makes the command before it useless.
  const asked = useRef(0);
  const start = () => {
    const mine = ++asked.current;
    setError(null);
    // The command before is used up or about to be.
    setPairing(null);
    setAskedBefore(ctl?.checkedAt ?? null);
    setPairedBefore(ctl?.pairedAt ?? null);
    api.pairStart().then(
      (res) => {
        if (mine !== asked.current) return;
        setPairing(res);
        setExpired(false);
        setCopied(false);
        setCopyFailed(false);
        // An Atlas from before `expiresIn` only has the time.
        setLifetime(Math.max(0, res.expiresIn ?? res.expiresAt - Date.now()));
      },
      (err: Error) => {
        if (mine === asked.current) setError(err.message);
      },
    );
  };
  useEffect(() => {
    start();
    return () => {
      asked.current++;
    };
  }, []);

  useEffect(() => {
    if (!pairing || lifetime === null) return;
    const id = setTimeout(() => setExpired(true), lifetime);
    return () => clearTimeout(id);
  }, [pairing, lifetime]);

  // Poll overview while waiting for the host script to call /api/pair/complete.
  useEffect(() => {
    if (connected || updated || unreachable || expired || (again && reason === "updates")) return;
    const id = setInterval(() => void atlas.refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [atlas.refresh, connected, updated, unreachable, expired, again, reason]);

  // As soon as pairing succeeds, run an initial check automatically.
  useEffect(() => {
    if (!again && atlas.overview?.dockerUpdatesEnabled && !triggeredCheck.current) {
      triggeredCheck.current = true;
      setConnected(true);
      // The server starts the first check when pairing ends. Only ask when that hasn't left a result yet.
      if (atlas.overview.lastCheck === null) void atlas.check();
    }
  }, [again, atlas.overview?.dockerUpdatesEnabled, atlas.check]);

  const copy = async () => {
    if (!pairing) return;
    const ok = await copyText(pairing.command);
    setCopyFailed(!ok);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  const submitManual = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const hostKey = String(new FormData(e.currentTarget).get("hostKey") ?? "").trim();
    const fail = (text: string) => {
      setManualError(text);
      document.getElementById("hostKey")?.focus();
    };
    if (!hostKey) return fail("Paste the fingerprint first. It starts with SHA256:");
    setSavingManual(true);
    setManualError(null);
    try {
      await api.pairManual(hostKey);
      await atlas.refresh();
    } catch (err) {
      fail((err as Error).message);
    } finally {
      setSavingManual(false);
    }
  };

  const local = LOCAL.test(location.hostname);
  const command = pairing && (
    <>
      {/* Wraps, so people can read all of what they run as root. */}
      <pre className="rounded-md bg-muted p-3 font-mono text-xs leading-relaxed wrap-anywhere whitespace-pre-wrap select-all">{pairing.command}</pre>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <Button type="button" variant={local ? "secondary" : "default"} onClick={copy}>
          {copied ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}
          {copied ? "Copied" : "Copy command"}
        </Button>
        <span className="text-sm text-muted-foreground">
          {(!again || reason !== "updates") && !local && "Waiting for your Proxmox host. "}
          {lifetime !== null && `The command works for ${Math.round(lifetime / 60_000)} minutes.`}
        </span>
      </div>
    </>
  );
  // "Done" only once the first check has said what it found.
  const done = updated || (connected && !atlas.checking && atlas.overview?.lastCheck != null);
  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="max-w-lg">
        <AlertDialogTitle>{!again ? "Enable updates" : reason === "ctl" && !wasOutdated ? "Host setup command" : AGAIN[reason].title}</AlertDialogTitle>
        {!updated && !connected && (
          <AlertDialogDescription>
            {again
              ? AGAIN[reason].text
              : "Run this command once as root on your Proxmox host: in the Proxmox web UI, select your node, open Shell, and paste it there. Don't run it inside a container. It installs a restricted helper, authorizes Atlas's SSH key, and finds your Docker Compose containers automatically."}
          </AlertDialogDescription>
        )}
        {!updated && !connected && (
          <p className="mt-2 text-sm text-muted-foreground">
            It also adds the permissions Atlas's API token lacks to its role, like the read-only one for how full VM disks are, and prints what it added.
          </p>
        )}

        {updated ? (
          <Notice tone="ok" role="status" className="mt-4">
            Done. atlas-ctl on your Proxmox host now matches this version of Atlas.
            {atlas.overview?.setup.some((i) => i.id === "permissions" && i.state === "attention") &&
              " The API token still lacks permissions. The command printed why."}
          </Notice>
        ) : unreachable ? (
          <Notice tone="bad" role="alert" className="mt-4" actions={<Button variant="secondary" onClick={start}>Get a new command</Button>}>
            The command ran, but Atlas still can't reach atlas-ctl on your Proxmox host. {sentence(ctl.reason ?? "")} The command works only once, so get a
            new one to try again.
          </Notice>
        ) : connected ? (
          <FirstCheck atlas={atlas} />
        ) : error ? (
          <Notice tone="bad" role="alert" className="mt-4" actions={<Button variant="secondary" onClick={start}>Try again</Button>}>
            {sentence(error)}
          </Notice>
        ) : pairing ? (
          <div className="mt-4 flex flex-col gap-3">
            {expired ? (
              <Notice tone="warn" role="status" actions={<Button onClick={start}>Get a new command</Button>}>
                This command has expired.
              </Notice>
            ) : (
              <>
                {local && (
                  <Notice tone="warn">
                    You opened Atlas as {location.hostname}, which your Proxmox host can't reach. Open Atlas by its IP address, then{" "}
                    {again ? "get the command" : "enable updates"} from there.
                  </Notice>
                )}
                {local ? (
                  <details className="text-sm">
                    <summary className="cursor-pointer rounded-sm py-2 text-muted-foreground hover:text-foreground">Show the command anyway</summary>
                    <div className="mt-2 flex flex-col gap-3">{command}</div>
                  </details>
                ) : (
                  command
                )}
                {!local && (
                  <p className="text-sm text-muted-foreground">
                    Your Proxmox host has to be able to open <span className="font-mono text-xs">{location.origin}</span>. If curl can't connect, open
                    Atlas by its IP address and get a new command there.
                  </p>
                )}
                {copyFailed && (
                  <p role="alert" className="text-sm text-destructive">
                    Couldn't copy. Select the command and copy it yourself.
                  </p>
                )}
              </>
            )}

            {!again && (
              <details className="group mt-2 border-t pt-2 text-sm">
                <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-md py-1 text-muted-foreground [&::-webkit-details-marker]:hidden">
                  <ChevronRight aria-hidden className="size-4 shrink-0 group-open:rotate-90" />
                  Did the command print a fingerprint instead? Paste it here
                </summary>
                <form noValidate onSubmit={submitManual} className="mt-2 flex flex-col gap-2">
                  <label htmlFor="hostKey" className="font-medium">
                    SSH host key fingerprint
                  </label>
                  <div className="flex gap-2">
                    <Input
                      id="hostKey"
                      name="hostKey"
                      placeholder="SHA256:..."
                      className="font-mono split:text-xs"
                      aria-invalid={manualError ? true : undefined}
                      aria-describedby={manualError ? "hostKey-error" : undefined}
                    />
                    <Button type="submit" variant="secondary" disabled={savingManual}>
                      {savingManual ? "Saving…" : "Save"}
                    </Button>
                  </div>
                  {manualError && (
                    <p id="hostKey-error" role="alert" className="text-sm text-destructive">
                      {manualError}
                    </p>
                  )}
                </form>
              </details>
            )}
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">Preparing command…</p>
        )}

        <AlertDialogActions>
          <Button variant={done ? "default" : "secondary"} onClick={onClose}>
            {done ? "Done" : "Close"}
          </Button>
          {again && reason === "updates" && (
            <Button
              variant="secondary"
              onClick={() => {
                void atlas.check();
                onClose();
              }}
            >
              Check now
            </Button>
          )}
        </AlertDialogActions>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** Pairing worked. How the first check went, which is what says whether updates really work now. */
function FirstCheck({ atlas }: { atlas: Atlas }) {
  const o = atlas.overview;
  if (atlas.checkError) {
    return (
      <Notice tone="bad" role="alert" className="mt-4" actions={<Button variant="secondary" onClick={atlas.check}>Try again</Button>}>
        Connected to your Proxmox host, but the first check failed: {sentence(atlas.checkError)}
      </Notice>
    );
  }
  if (atlas.checking || !o || o.lastCheck === null) {
    return (
      <Notice tone="info" role="status" className="mt-4">
        Connected to your Proxmox host. Checking your containers for updates…
      </Notice>
    );
  }
  const managed = o.cts.filter((c) => c.managed).length;
  const updates = o.cts.filter(canOfferUpdate).length;
  const broken = o.cts.filter((c) => appProblem(c) !== null).length;
  const unchecked = o.cts.filter((c) => c.managed?.images.some((i) => i.status === "unknown")).length;
  const empty = o.cts.filter(noContainersSeen).length;
  const off = o.cts.filter((c) => c.managed && c.status === "stopped").length;
  const left = o.cts.filter((c) => !c.managed && !c.self && c.status === "running").length;
  const found = [
    updates && `${updates} ${updates === 1 ? "has an update" : "have updates"}`,
    broken && `${broken} ${broken === 1 ? "has an app" : "have apps"} with a problem`,
    unchecked && `${unchecked} couldn't be checked fully`,
    empty && `${empty} had no Docker containers running`,
    off && `${off} ${off === 1 ? "is" : "are"} off`,
  ].filter((x): x is string => !!x);
  if (!managed) {
    return (
      <Notice tone="warn" role="status" className="mt-4" actions={<Button variant="secondary" onClick={atlas.check}>Check now</Button>}>
        Connected, but Atlas found no Docker Compose apps. Close this and open the container your app runs in: it shows the lines to add on your
        Proxmox host. Then press Check now.
      </Notice>
    );
  }
  return (
    <Notice tone={broken || unchecked || empty ? "warn" : "ok"} role="status" className="mt-4">
      Connected. Atlas can update {managed} container{managed === 1 ? "" : "s"}
      {found.length ? `: ${found.length > 1 ? `${found.slice(0, -1).join(", ")} and ${found.at(-1)}` : found[0]}` : ", and all are up to date"}.
      {left > 0 && ` ${left} running container${left === 1 ? " isn't" : "s aren't"} set up for updates. Open one to see the lines to add.`}
    </Notice>
  );
}
