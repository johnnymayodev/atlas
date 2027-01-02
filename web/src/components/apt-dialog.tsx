// "Update packages": runs apt in a container or a VM. Asks what to run, and
// whether to use sudo when atlas-ctl found it there. Says what that means before
// anything starts.
import { type FormEvent, useEffect, useState } from "react";
import { focusPanel, OutageCheck } from "@/components/action-dialog";
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import type { Atlas } from "@/hooks/use-atlas";
import { api, ApiError, type AptMode, type AptPlan, type CtView, type VmView } from "@/lib/api";
import { APT_CONFIRM, aptCommand } from "@/lib/apt";
import { ctName, sentence, vmName } from "@/lib/status";

const MODES: readonly { id: AptMode; label: string }[] = [
  { id: "full", label: "Both" },
  { id: "update", label: "Update only" },
  { id: "upgrade", label: "Upgrade only" },
];

const WHAT: Record<AptMode, string> = {
  full: "Gets the latest package lists, then upgrades the packages that have a newer version.",
  update: "Only gets the latest package lists, and says how many packages can be upgraded. Installs nothing.",
  upgrade: "Only upgrades the packages, going by the package lists it already has.",
};

export function AptDialog({ ct, vm, atlas, onClose, onSetup }: {
  /** One of the two. Both undefined when it's gone. */
  ct?: CtView;
  vm?: VmView;
  atlas: Atlas;
  onClose: () => void;
  /** Shows the command that updates atlas-ctl. */
  onSetup: () => void;
}) {
  const [plan, setPlan] = useState<AptPlan | null>(null);
  const [mode, setMode] = useState<AptMode>("full");
  const [sudo, setSudo] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  // Counts the tries, so "Try again" asks once more.
  const [tries, setTries] = useState(0);
  const guest = ct ?? vm;
  const id = guest?.id;
  const isVm = !ct;

  useEffect(() => {
    if (id === undefined) return;
    let stale = false;
    api.aptPlan(id).then(
      (p) => {
        if (stale) return;
        setPlan(p);
        // VMs are often set up around sudo, containers around root.
        setSudo(isVm && p.sudo);
      },
      (err: Error) => !stale && setError(err),
    );
    return () => {
      stale = true;
    };
  }, [id, isVm, tries]);

  if (!guest) return null;
  const upgrades = mode !== "update";
  // An upgrade can restart any service, Docker included. New package lists don't.
  const outage = plan && upgrades ? (ct?.outageWarning ?? null) : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!plan || pending || (outage && !accepted)) return;
    setPending(true);
    setError(null);
    try {
      await atlas.apt(guest.id, mode, sudo);
      onClose();
      // The button is gone or locked while it runs. A VM has no panel, so then the keyboard goes to its box.
      if (ct) focusPanel(true);
      else setTimeout(() => document.getElementById("vm-disks")?.focus({ preventScroll: true }), 50);
    } catch (err) {
      setError(err as Error);
      setPending(false);
    }
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <AlertDialogContent>
        <form onSubmit={submit}>
          <AlertDialogTitle>Update the packages of {ct ? ctName(ct) : vmName(guest)}?</AlertDialogTitle>
          <AlertDialogDescription>{WHAT[mode]}</AlertDialogDescription>
          {!plan && !error && (
            <p role="status" className="mt-4 text-sm text-muted-foreground">
              Looking into the {ct ? "container" : "VM"}. This takes a few seconds.
            </p>
          )}
          {plan && (
            <fieldset disabled={pending} className="mt-4 flex flex-col gap-4 text-sm">
              <Segmented label="What to run" value={mode} options={MODES} onChange={setMode} className="flex" />
              {plan.sudo && (
                <label className="flex cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={sudo}
                    onChange={(e) => setSudo(e.target.checked)}
                    className="mt-0.5 size-4 shrink-0 cursor-pointer accent-primary"
                  />
                  <span>
                    Run with sudo
                    <span className="block text-muted-foreground">Optional: Atlas runs it as root either way.</span>
                  </span>
                </label>
              )}
              <div>
                <p className="text-muted-foreground">Does the same as</p>
                <p className="mt-1.5 rounded-md bg-muted px-3 py-2 font-mono text-xs/5 wrap-anywhere">{aptCommand(mode, sudo)}</p>
              </div>
              {upgrades && (
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t pt-3">
                  <dt className="text-muted-foreground">Restore point</dt>
                  <dd>None. Atlas can't roll this back, so take a snapshot in Proxmox first if you want one.</dd>
                  <dt className="text-muted-foreground">Downtime</dt>
                  <dd>Services may restart when their packages are upgraded. Nothing is rebooted.</dd>
                  <dt className="text-muted-foreground">Settings</dt>
                  <dd>Configuration files you changed stay as they are.</dd>
                </dl>
              )}
              {ct?.self && upgrades && (
                <Notice tone="info">Atlas runs here. This page may lose its connection if Atlas restarts, and reconnects by itself.</Notice>
              )}
            </fieldset>
          )}
          {outage && <OutageCheck text={outage} ct={ct} checked={accepted} disabled={pending} onChange={setAccepted} />}
          {error && (
            <Notice
              tone="bad"
              role="alert"
              className="mt-4"
              actions={
                error instanceof ApiError && error.kind === "outdated" ? (
                  <Button type="button" variant="secondary" onClick={onSetup}>
                    Show the command
                  </Button>
                ) : (
                  !plan && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setError(null);
                        setTries(tries + 1);
                      }}
                    >
                      Try again
                    </Button>
                  )
                )
              }
            >
              {sentence(error.message)}
            </Notice>
          )}
          <AlertDialogActions>
            <Button type="button" variant="secondary" disabled={pending} onClick={onClose}>
              {plan || !error ? "Cancel" : "Close"}
            </Button>
            {plan && (
              <Button type="submit" variant={outage ? "destructive" : "default"} disabled={pending || (!!outage && !accepted)}>
                {pending ? "Starting…" : APT_CONFIRM[mode]}
              </Button>
            )}
          </AlertDialogActions>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
