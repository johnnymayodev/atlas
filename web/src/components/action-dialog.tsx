// Every action that changes a container goes through this confirm dialog. It
// says what will happen, and shows the server's reason if it's refused.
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
import type { CtView, PowerAction } from "@/lib/api";
import { shortDigest } from "@/lib/format";
import { type ActionRequest, ctName, decision, POWER_LABEL } from "@/lib/status";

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
};

export function ActionDialog({ request, cts, atlas, onClose }: {
  request: ActionRequest;
  cts: CtView[];
  atlas: Atlas;
  onClose: () => void;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState(false);
  const ct = cts.find((c) => c.id === request.id);
  // Frozen while the action runs, so the text can't change under the user.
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
    } catch (err) {
      setError((err as Error).message);
      setPending(false);
      setFrozen(null);
    }
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <AlertDialogContent>
        <AlertDialogTitle>{spec.title}</AlertDialogTitle>
        <AlertDialogDescription>{spec.description}</AlertDialogDescription>
        {spec.body && <div className="mt-4 flex flex-col gap-3 text-sm">{spec.body}</div>}
        {spec.outage && (
          <label className="mt-4 flex cursor-pointer items-start gap-3 rounded-md bg-destructive/10 px-3.5 py-3 text-sm">
            <input
              type="checkbox"
              checked={accepted}
              disabled={pending}
              onChange={(e) => setAccepted(e.target.checked)}
              className="mt-0.5 size-4 shrink-0 cursor-pointer accent-destructive"
            />
            <span>{spec.outage} I understand.</span>
          </label>
        )}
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

function specFor(request: ActionRequest, ct: CtView, atlas: Atlas, accepted: boolean): Spec | null {
  const name = ctName(ct);
  const m = ct.managed;
  if (request.kind === "power") return powerSpec(request.action, ct, atlas, accepted);
  if (!m) return null;

  if (request.kind === "update") {
    const images = m.images.filter((i) => i.status === "update");
    return {
      title: `Update ${name}?`,
      description: "Atlas takes a restore point, pulls the new images and recreates the containers.",
      confirm: "Update",
      pending: "Starting…",
      run: () => atlas.update(ct.id),
      body: (
        <>
          <ul className="flex flex-col gap-2">
            {images.map((i) => (
              <li key={i.container}>
                <p className="wrap-anywhere">{i.container}</p>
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
          </dl>
          {ct.self && <Notice tone="info">Atlas runs here. This page loses its connection while Atlas restarts, and reconnects by itself.</Notice>}
          {ct.outageWarning && <Notice tone="warn">This container is marked as critical. Other services may stop working while it restarts.</Notice>}
        </>
      ),
    };
  }

  if (!m.restore) return null;
  const backup = m.restore.kind === "vzdump";
  if (request.kind === "rollback") {
    return {
      title: `Roll back ${name}?`,
      description: `The container goes back to how it was before the update${
        m.restore.created === null ? "" : `, on ${new Date(m.restore.created * 1000).toLocaleString()}`
      }. Everything written in it since then is lost.`,
      confirm: "Roll back",
      pending: "Starting…",
      destructive: true,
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
          {ct.outageWarning && <Notice tone="warn">This container is marked as critical. Other services may stop working while it restarts.</Notice>}
        </>
      ),
    };
  }

  const d = decision(ct);
  const failed = d?.tone === "bad";
  return {
    title: d && !d.rollback ? `Delete the restore point of ${name}?` : failed ? `Keep ${name} as it is?` : `Keep the update of ${name}?`,
    description: `This deletes the ${backup ? "backup" : "snapshot"}. You can't roll back after that.`,
    confirm: d?.keepLabel ?? "Keep update",
    pending: "Deleting restore point…",
    destructive: failed,
    run: () => atlas.keep(ct.id),
  };
}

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
