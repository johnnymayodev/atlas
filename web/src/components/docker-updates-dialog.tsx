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

const POLL_MS = 2_500;

async function copyText(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback (plain HTTP on LAN is not a secure context).
    }
  }
  const el = document.createElement("textarea");
  el.value = text;
  el.setAttribute("readonly", "");
  el.style.position = "fixed";
  el.style.opacity = "0";
  document.body.appendChild(el);
  el.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(el);
  return ok;
}

/** Why the command is shown: for updates, because atlas-ctl is too old to shrink disks, or to update it for its own sake. */
export type SetupReason = "updates" | "shrink" | "ctl";

const AGAIN: Record<SetupReason, { title: string; text: string }> = {
  updates: {
    title: "Set up Atlas updates",
    text: "Run this command as root on your Proxmox host. It installs the helper that belongs to this version of Atlas, and prints the lines to add to /etc/atlas/cts.conf. Add them, then press Check now.",
  },
  shrink: {
    title: "Update atlas-ctl",
    text: "Run this command as root on your Proxmox host. It installs the atlas-ctl that belongs to this version of Atlas and leaves your /etc/atlas/cts.conf as it is. Then you can shrink disks.",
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
  const [askedBefore] = useState(ctl?.checkedAt ?? null);
  const updated = again && reason !== "updates" && ctl?.state === "current" && ctl.checkedAt !== askedBefore;

  // Only the answer to the last request counts: each one makes the command before it useless.
  const asked = useRef(0);
  const start = () => {
    const mine = ++asked.current;
    setError(null);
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
    if (connected || updated || expired || (again && reason === "updates")) return;
    const id = setInterval(() => void atlas.refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [atlas.refresh, connected, updated, expired, again, reason]);

  // As soon as pairing succeeds, run an initial check automatically.
  useEffect(() => {
    if (!again && atlas.overview?.dockerUpdatesEnabled && !triggeredCheck.current) {
      triggeredCheck.current = true;
      setConnected(true);
      void atlas.check();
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
    if (!hostKey) return;
    setSavingManual(true);
    setManualError(null);
    try {
      await api.pairManual(hostKey);
      await atlas.refresh();
    } catch (err) {
      setManualError((err as Error).message);
      setSavingManual(false);
    }
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="max-w-lg">
        <AlertDialogTitle>{again ? AGAIN[reason].title : "Enable Docker updates"}</AlertDialogTitle>
        {!updated && (
          <AlertDialogDescription>
            {again
              ? AGAIN[reason].text
              : "Run this command once as root on your Proxmox host. It installs a restricted helper, authorizes Atlas's SSH key, and finds your Docker Compose containers automatically."}
          </AlertDialogDescription>
        )}

        {updated ? (
          <Notice tone="ok" role="status" className="mt-4">
            Done. atlas-ctl on your Proxmox host now matches this version of Atlas.
          </Notice>
        ) : connected ? (
          <Notice tone="ok" className="mt-4">
            Connected to your Proxmox host. Atlas is checking your containers for updates now.
          </Notice>
        ) : error ? (
          <Notice tone="bad" role="alert" className="mt-4">
            {error}
          </Notice>
        ) : pairing ? (
          <div className="mt-4 flex flex-col gap-3">
            {expired ? (
              <Notice tone="warn" role="status" actions={<Button onClick={start}>Get a new command</Button>}>
                This command has expired.
              </Notice>
            ) : (
              <>
                {/* Wraps, so people can read all of what they run as root. */}
                <pre className="rounded-md bg-muted p-3 font-mono text-xs leading-relaxed break-all whitespace-pre-wrap select-all">
                  {pairing.command}
                </pre>
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                  <Button type="button" onClick={copy}>
                    {copied ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}
                    {copied ? "Copied" : "Copy command"}
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    {(!again || reason !== "updates") && "Waiting for your Proxmox host. "}
                    {lifetime !== null && `The command works for ${Math.round(lifetime / 60_000)} minutes.`}
                  </span>
                </div>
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
                  Did the command say it couldn't reach Atlas? Paste the fingerprint it printed
                </summary>
                <form onSubmit={submitManual} className="mt-2 flex flex-col gap-2">
                  <label htmlFor="hostKey" className="font-medium">
                    SSH host key fingerprint
                  </label>
                  <div className="flex gap-2">
                    <Input
                      id="hostKey"
                      name="hostKey"
                      placeholder="SHA256:..."
                      className="font-mono split:text-xs"
                      required
                    />
                    <Button type="submit" variant="secondary" disabled={savingManual}>
                      {savingManual ? "Saving…" : "Save"}
                    </Button>
                  </div>
                  {manualError && (
                    <p role="alert" className="text-sm text-destructive">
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
          <Button variant={connected || updated ? "default" : "secondary"} onClick={onClose}>
            {connected || updated ? "Done" : "Close"}
          </Button>
          {again && reason === "updates" && (
            <Button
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
