// Every action that changes a container goes through this confirm dialog, or
// through shrink-dialog.tsx or apt-dialog.tsx. It says what will happen, and shows the server's
// reason if it's refused.
import { type ReactNode, useState } from "react";
import {
  AlertDialog,
  AlertDialogActions,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { Atlas } from "@/hooks/use-atlas";
import { navigate } from "@/hooks/use-route";
import type { CtView, JobKind, PowerAction } from "@/lib/api";
import { shortDigest, shortImage } from "@/lib/format";
import { ctPath } from "@/lib/route";
import { appProblem, type ConfirmRequest, criticalOff, ctName, decision, JOB_NAME, POWER_LABEL, ROLLED_BACK, rolledBack, sentence, startingApps, unseenSinceBoot, wasAt } from "@/lib/status";

type Spec = {
  title: string;
  description: string;
  confirm: string;
  pending: string;
  destructive?: boolean;
  body?: ReactNode;
  /** Must be ticked before confirming. */
  outage?: string | null;
  run: () => Promise<void>;
  /** What to say once it went through, when nothing else on the page would. */
  done?: string;
};

export function ActionDialog({ request, cts, atlas, onClose, onDone, openPanel }: {
  request: ConfirmRequest;
  cts: CtView[];
  atlas: Atlas;
  onClose: () => void;
  onDone?: (text: string) => void;
  /** Also open the panel after a power action: the container may be nowhere on the page, and its Power section says how it goes. */
  openPanel?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const ct = cts.find((c) => c.id === request.id);
  // Frozen once the action is sent, so the text can't change under the user, also when it's refused.
  const [frozen, setFrozen] = useState<Spec | null>(null);
  const spec = frozen ?? (ct ? specFor(request, ct, atlas, accepted) : null);
  if (!spec) return null;

  const confirm = async () => {
    setFrozen(spec);
    setPending(true);
    setError(null);
    try {
      await spec.run();
      onClose();
      if (spec.done) onDone?.(spec.done);
      // A job's steps are in the panel. The button that started it is gone, so the keyboard goes there too.
      const job = request.kind === "update" || request.kind === "rollback" || (request.kind === "power" && openPanel === true);
      if (job) navigate(ctPath(request.id));
      focusPanel(job);
    } catch (err) {
      setError(sentence((err as Error).message));
      setPending(false);
    }
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <AlertDialogContent>
        <AlertDialogTitle>{spec.title}</AlertDialogTitle>
        <AlertDialogDescription>{spec.description}</AlertDialogDescription>
        {spec.body && <div className="mt-4 flex flex-col gap-3 text-sm">{spec.body}</div>}
        {spec.outage && <OutageCheck text={spec.outage} ct={ct} checked={accepted} disabled={pending} onChange={setAccepted} />}
        {error && (
          <Notice tone="bad" role="alert" className="mt-4">
            {error}
          </Notice>
        )}
        <AlertDialogActions>
          <Button variant="secondary" disabled={pending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={spec.destructive ? "destructive" : "default"}
            disabled={pending || (!!spec.outage && !accepted)}
            onClick={confirm}
          >
            {pending ? spec.pending : spec.confirm}
          </Button>
        </AlertDialogActions>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/**
 * Puts the keyboard on the open panel's title. Without `always`, only when the button that had the focus went
 * away with the action, which would leave the next Tab at the top of the page.
 */
export function focusPanel(always = false) {
  setTimeout(() => {
    if (always || document.activeElement === null || document.activeElement === document.body) {
      // Without a panel, the page itself: the row that had the button may be gone.
      (document.getElementById("panel-title") ?? document.getElementById("main"))?.focus({ preventScroll: true });
    }
  }, 50);
}

/** The second confirm, for a critical CT. */
export function OutageCheck({ text, ct, checked, disabled, onChange }: {
  text: string;
  /** The server's text has only the ID. With the CT, it gets the name too. */
  ct?: CtView;
  checked: boolean;
  disabled: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-md bg-destructive/10 px-3.5 py-3 text-sm">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 size-4 shrink-0 cursor-pointer accent-destructive"
      />
      <span>{ct?.name ? text.replace(/^CT \d+ is/, `${ct.name} (CT ${ct.id}) is`) : text} I understand.</span>
    </label>
  );
}

function specFor(request: ConfirmRequest, ct: CtView, atlas: Atlas, accepted: boolean): Spec | null {
  const name = ctName(ct);
  if (request.kind === "power") return powerSpec(request.action, ct, atlas, accepted);

  if (request.kind === "update") {
    const m = ct.managed;
    if (!m) return null;
    const images = m.images.filter((i) => i.status === "update");
    const problem = appProblem(ct);
    const starting = startingApps(ct);
    return {
      title: `Update ${name}?`,
      description: "Atlas takes a restore point, pulls the new images and recreates the containers.",
      confirm: "Update",
      pending: "Starting…",
      // It goes down like in a reboot, so it asks the same.
      outage: ct.outageWarning,
      destructive: ct.outageWarning !== null,
      run: () => atlas.update(ct.id),
      body: (
        <>
          <ul className="flex flex-col gap-2">
            {images.map((i) => (
              <li key={i.container}>
                <p className="wrap-anywhere">{i.container}</p>
                <p className="font-mono text-xs wrap-anywhere text-muted-foreground">{shortImage(i.image)}</p>
                {i.remoteDigest && (
                  <p className="font-mono text-xs text-muted-foreground">
                    {shortDigest(i.imageId)} → {shortDigest(i.remoteDigest)}
                  </p>
                )}
              </li>
            ))}
          </ul>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t pt-3">
            <dt className="text-muted-foreground">Restore point</dt>
            <dd>{RESTORE_TEXT[m.restoreMethod ?? "unknown"]}</dd>
            <dt className="text-muted-foreground">Downtime</dt>
            <dd>
              {m.quiesce
                ? "Down while the restore point is taken, and again while the containers restart."
                : "Down while the containers restart."}
            </dd>
            <dt className="text-muted-foreground">Afterwards</dt>
            <dd>
              {ct.self
                ? "Atlas checks that it's healthy. If it isn't, your Proxmox host puts the old version back by itself."
                : "Atlas checks that the app is healthy. Then you choose to keep the update or roll back."}
            </dd>
          </dl>
          {problem && (
            <Notice tone="warn">
              {wasAt(problem)}. The restore point will contain that problem, so rolling back won't fix it.
            </Notice>
          )}
          {starting.length > 0 && (
            <Notice tone="warn">
              Atlas doesn't know yet whether {starting.join(", ")} {starting.length === 1 ? "is" : "are"} healthy. If it's broken now, the restore
              point will contain that problem, so rolling back won't fix it.
            </Notice>
          )}
          {rolledBack(ct) && <Notice tone="warn">{ROLLED_BACK}</Notice>}
          {ct.self && <Notice tone="info">Atlas runs here. This page loses its connection while Atlas restarts, and reconnects by itself.</Notice>}
        </>
      ),
    };
  }

  const { restore } = ct;
  if (!restore) return null;
  const backup = restore.kind === "vzdump";
  if (request.kind === "rollback") {
    return {
      title: `Roll back ${name}?`,
      description: `The container goes back to how it was ${BEFORE[ct.job?.kind ?? "update"]}${
        restore.created === null ? "" : `, on ${new Date(restore.created * 1000).toLocaleString()}`
      }. Everything written in it since then is lost.`,
      confirm: "Roll back",
      pending: "Starting…",
      destructive: true,
      outage: ct.outageWarning,
      run: () => atlas.rollback(ct.id),
      body: (
        <>
          <p>
            {backup
              ? "It stays down while the whole backup is restored, which can take minutes. Mounted host folders aren't changed."
              : "It restarts from the snapshot. The snapshot is deleted afterwards."}
          </p>
          {ct.self && (
            <Notice tone="info">
              Atlas runs here, so its own settings and activity go back too. This page reconnects by itself, but you may have to sign in again.
            </Notice>
          )}
        </>
      ),
    };
  }

  const d = decision(ct);
  const healthy = ct.job?.status === "healthy";
  const failed = d?.tone === "bad" && !healthy;
  const off = healthy && criticalOff(ct);
  // The job went through, and the app broke after it. "Didn't end well" would be wrong about the job.
  const problem = healthy ? appProblem(ct) : null;
  const what = ct.job?.kind === "shrink" ? "smaller disk" : "update";
  const lastCopy = ct.job?.status === "rollback-failed";
  return {
    title: lastCopy || (d && !d.rollback) ? `Delete the restore point of ${name}?` : failed ? `Keep ${name} as it is?` : `Keep the ${what} of ${name}?`,
    description: `${
      lastCopy
        ? `The rollback failed, so this may be the only working copy of ${name}. `
        : problem
        ? `${wasAt(problem)}. `
        : d?.tone === "warn" && d.wait
          ? `The last check found no Docker containers in ${name}, so its app is probably down. `
        : d?.wait
          ? `Atlas doesn't know yet whether the app works: ${unseenSinceBoot(ct) ? `it hasn't seen ${name}'s app since it started` : "its health check hadn't answered at the last check"}. `
          : off
          ? `${name} is marked as critical, and it's off, so nobody has tried it since. `
          : failed
            ? `The ${JOB_NAME[ct.job?.kind ?? "update"]} didn't end well, and ${name} may not be working. `
            : healthy && ct.status === "stopped"
              ? `${name} is off, so it hasn't been tried since. `
              : ""
    }This deletes the ${backup ? "backup" : "snapshot"}. You can't roll back after that.`,
    confirm: d?.keepLabel ?? "Keep update",
    pending: "Deleting restore point…",
    done: `${name}: ${lastCopy || (d && !d.rollback) ? "" : failed ? "kept as it is, " : `${what} kept, `}restore point deleted.`,
    destructive: failed || off || problem !== null || d?.wait === true || (healthy && ct.status === "stopped"),
    run: () => atlas.keep(ct.id),
  };
}

const BEFORE: Record<JobKind, string> = {
  update: "before the update",
  shrink: "before the shrink, with its old disk size",
  // A rollback that failed. What it was for isn't known any more.
  rollback: "when the restore point was taken",
  // Never needed: apt doesn't run while a restore point is open, and leaves none.
  apt: "when the restore point was taken",
};

const RESTORE_TEXT = {
  snapshot: "Snapshot. Rolling back is quick.",
  vzdump: "Full backup, because this container has mounted host folders. Those folders aren't in it, and rolling back takes longer.",
  unknown: "Taken before anything changes.",
};

const POWER: Record<PowerAction, { text: string; pending: string }> = {
  start: { text: "The container boots and its apps start.", pending: "Starting…" },
  reboot: { text: "The container shuts down cleanly and starts again.", pending: "Rebooting…" },
  shutdown: { text: "The container shuts down cleanly and stays off until you start it.", pending: "Shutting down…" },
  stop: {
    text: "This cuts the power at once, and apps can lose data they haven't saved. Use it only if shutting down hangs.",
    pending: "Stopping…",
  },
};

function powerSpec(action: PowerAction, ct: CtView, atlas: Atlas, accepted: boolean): Spec {
  const p = POWER[action];
  const outage = action === "start" ? null : ct.outageWarning;
  return {
    title: `${POWER_LABEL[action]} ${ctName(ct)}?`,
    description: p.text,
    confirm: POWER_LABEL[action],
    pending: p.pending,
    destructive: action === "stop" || outage !== null,
    outage,
    run: () => atlas.setPowerState(ct.id, action, accepted),
  };
}
