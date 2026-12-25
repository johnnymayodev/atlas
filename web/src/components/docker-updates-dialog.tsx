// Guides the user through enabling Docker image checks and 1-click updates
// with a single copy-paste command on the Proxmox host.
import { type FormEvent, useEffect, useRef, useState } from "react";
import { AlertDialog, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from "@/components/ui/alert-dialog";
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

export function DockerUpdatesDialog({ atlas, onClose }: { atlas: Atlas; onClose: () => void }) {
  const [pairing, setPairing] = useState<PairingStart | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [manualError, setManualError] = useState<string | null>(null);
  const [savingManual, setSavingManual] = useState(false);
  const [connected, setConnected] = useState(false);
  const triggeredCheck = useRef(false);

  useEffect(() => {
    let active = true;
    api.pairStart().then(
      (res) => {
        if (active) setPairing(res);
      },
      (err: Error) => {
        if (active) setError(err.message);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  // Poll overview while waiting for the host script to call /api/pair/complete.
  useEffect(() => {
    if (connected) return;
    const id = setInterval(() => void atlas.refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [atlas.refresh, connected]);

  // As soon as pairing succeeds, run an initial check automatically.
  useEffect(() => {
    if (atlas.overview?.dockerUpdatesEnabled && !triggeredCheck.current) {
      triggeredCheck.current = true;
      setConnected(true);
      void atlas.check();
    }
  }, [atlas.overview?.dockerUpdatesEnabled, atlas.check]);

  const copy = async () => {
    if (!pairing) return;
    if (await copyText(pairing.command)) {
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
        <AlertDialogTitle>Enable Docker updates</AlertDialogTitle>
        <AlertDialogDescription>
          Run this command once as root on your Proxmox host. It installs a restricted helper, authorizes Atlas's SSH
          key, and finds your Docker Compose containers automatically.
        </AlertDialogDescription>

        {connected ? (
          <Notice tone="ok" className="mt-4">
            Connected to your Proxmox host. Atlas is checking your containers for updates now.
          </Notice>
        ) : error ? (
          <Notice tone="bad" role="alert" className="mt-4">
            {error}
          </Notice>
        ) : pairing ? (
          <div className="mt-4 flex flex-col gap-3">
            <pre className="overflow-x-auto rounded-md border bg-background p-3 font-mono text-xs leading-relaxed select-all">
              {pairing.command}
            </pre>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button type="button" size="sm" onClick={copy}>
                {copied ? "Copied" : "Copy command"}
              </Button>
              <span className="text-xs text-muted-foreground">Waiting for your Proxmox host…</span>
            </div>

            <details className="mt-2 rounded-md border px-3 py-2 text-sm">
              <summary className="cursor-pointer text-xs text-muted-foreground">
                Proxmox host can't reach Atlas directly? Enter its SSH fingerprint manually
              </summary>
              <form onSubmit={submitManual} className="mt-3 flex flex-col gap-2">
                <label htmlFor="hostKey" className="text-xs font-medium">
                  SSH host key fingerprint
                </label>
                <div className="flex gap-2">
                  <Input
                    id="hostKey"
                    name="hostKey"
                    placeholder="SHA256:..."
                    className="font-mono text-xs"
                    required
                  />
                  <Button type="submit" size="sm" variant="secondary" disabled={savingManual}>
                    {savingManual ? "Saving…" : "Save"}
                  </Button>
                </div>
                {manualError && (
                  <p role="alert" className="text-xs text-destructive">
                    {manualError}
                  </p>
                )}
              </form>
            </details>
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">Preparing command…</p>
        )}

        <div className="mt-5 flex justify-end">
          <Button variant={connected ? "default" : "secondary"} onClick={onClose}>
            {connected ? "Done" : "Close"}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
