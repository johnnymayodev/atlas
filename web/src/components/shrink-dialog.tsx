// "Shrink disk": shows what atlas-ctl found out about the disk, asks for the
// new size, and says what it means before anything starts.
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
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import type { Atlas } from "@/hooks/use-atlas";
import { api, ApiError, type CtView, type DiskThresholds, type ShrinkPlan } from "@/lib/api";
import { bytes } from "@/lib/format";
import { LEVEL_TEXT, usageLevel } from "@/lib/disk";
import { checkSize, defaultSize, fullAfter } from "@/lib/shrink";
import { ctName, sentence } from "@/lib/status";

export function ShrinkDialog({ ct, atlas, onClose, onSetup }: {
  /** Undefined when it's gone. */
  ct: CtView | undefined;
  atlas: Atlas;
  onClose: () => void;
  /** Shows the command that updates atlas-ctl. */
  onSetup: () => void;
}) {
  const [plan, setPlan] = useState<ShrinkPlan | null>(null);
  const [size, setSize] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  // Counts the tries, so "Try again" asks once more.
  const [tries, setTries] = useState(0);
  const id = ct?.id;

  useEffect(() => {
    if (id === undefined) return;
    let stale = false;
    api.shrinkPlan(id).then(
      (p) => {
        if (stale) return;
        setPlan(p);
        setSize(String(defaultSize(p) ?? ""));
      },
      (err: Error) => !stale && setError(err),
    );
    return () => {
      stale = true;
    };
  }, [id, tries]);

  if (!ct) return null;
  const checked = plan && checkSize(size, plan);
  const gib = checked && "gib" in checked ? checked.gib : null;
  const ready = plan !== null && plan.blocked === null;
  const outage = ready ? ct.outageWarning : null;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || gib === null || pending || (outage && !accepted)) return;
    setPending(true);
    setError(null);
    try {
      await atlas.shrink(ct.id, gib, accepted);
      onClose();
      // "Shrink disk" is gone while it runs.
      focusPanel(true);
    } catch (err) {
      setError(err as Error);
      setPending(false);
    }
  };

  return (
    <AlertDialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <AlertDialogContent>
        <form onSubmit={submit} noValidate>
          <AlertDialogTitle>Shrink the disk of {ctName(ct)}?</AlertDialogTitle>
          <AlertDialogDescription>
            Atlas backs up the whole container and restores it onto a smaller disk. You can roll back afterwards.
          </AlertDialogDescription>
          <div className="mt-4 flex flex-col gap-3 text-sm">
            {!plan && !error && (
              <p role="status" className="text-muted-foreground">
                Looking into the container. This takes a few seconds.
              </p>
            )}
            {plan?.blocked && (
              <Notice tone="warn" role="status">
                {sentence(plan.blocked)}
              </Notice>
            )}
            {ready && (
              <div>
                <label htmlFor="shrink-size" className="font-medium">
                  New size
                </label>
                <div className="mt-1.5 flex items-center gap-2">
                  <Input
                    id="shrink-size"
                    type="number"
                    inputMode="numeric"
                    min={plan.minGib ?? undefined}
                    max={plan.maxGib ?? undefined}
                    step={1}
                    value={size}
                    disabled={pending}
                    aria-invalid={gib === null}
                    aria-describedby="shrink-hint"
                    onChange={(e) => setSize(e.target.value)}
                    className="w-28"
                  />
                  GiB
                </div>
                <p id="shrink-hint" role="status" className={gib === null ? "mt-1.5 text-destructive" : "mt-1.5 text-muted-foreground"}>
                  {checked && "problem" in checked ? checked.problem : <Hint plan={plan} gib={gib} limits={atlas.overview?.disk.thresholds} />}
                </p>
              </div>
            )}
            {plan && <PlanFacts plan={plan} ct={ct} ready={ready} />}
            {ready && plan.bindMounts.length > 0 && (
              <Notice tone="info">
                Mounted host folders stay as they are and aren't in the backup: <span className="font-mono text-xs">{plan.bindMounts.join(", ")}</span>
              </Notice>
            )}
          </div>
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
              {ready || (!plan && !error) ? "Cancel" : "Close"}
            </Button>
            {ready && (
              <Button type="submit" variant={outage ? "destructive" : "default"} disabled={pending || gib === null || (!!outage && !accepted)}>
                {pending ? "Starting…" : gib === null ? "Shrink" : `Shrink to ${gib} GiB`}
              </Button>
            )}
          </AlertDialogActions>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The sizes that work, and how full the new disk would be. That part is marked when Atlas would warn about such a disk. */
function Hint({ plan, gib, limits }: { plan: ShrinkPlan; gib: number | null; limits?: DiskThresholds }) {
  const range = plan.minGib === plan.maxGib ? `Only ${plan.minGib} GiB is possible.` : `From ${plan.minGib} to ${plan.maxGib} GiB.`;
  const full = gib === null ? null : fullAfter(plan, gib);
  if (full === null) return range;
  const level = limits ? usageLevel(full, limits) : null;
  return (
    <>
      {range}{" "}
      <span className={level ? `font-semibold ${LEVEL_TEXT[level]}` : undefined}>
        The new disk would be {full}% full{level ? ", which is close to full" : ""}.
      </span>
    </>
  );
}

function PlanFacts({ plan, ct, ready }: { plan: ShrinkPlan; ct: CtView; ready: boolean }) {
  const { archive } = plan;
  const items: [string, string | null][] = [
    [
      "Disk now",
      plan.size === null ? null : `${bytes(plan.size, true)}${plan.used === null ? "" : `, ${bytes(plan.used, true)} in use`}${plan.storage ? `, on ${plan.storage}` : ""}`,
    ],
    [
      "Backup",
      archive.need === null
        ? null
        : `Up to ${bytes(archive.need, true)} on ${archive.storage}${archive.free === null ? "" : `, which has ${bytes(archive.free, true)} free`}. Kept until you decide.`,
    ],
    [
      "Downtime",
      !ready
        ? null
        : ct.status === "running"
          ? "Off while it's backed up and restored. That takes minutes, and longer for a full disk."
          : "It's off now and stays off.",
    ],
  ];
  const known = items.filter((i) => i[1] !== null);
  if (!known.length) return null;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 border-t pt-3">
      {known.map(([label, text]) => (
        <div key={label} className="contents">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="wrap-anywhere">{text}</dd>
        </div>
      ))}
    </dl>
  );
}
