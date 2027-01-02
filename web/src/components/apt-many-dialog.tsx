// "Update packages" on the Guests page: runs apt in several containers and VMs at once. Each has its own
// choice of what to run and whether to use sudo. The dialog of a single one is apt-dialog.tsx.
import { type FormEvent, useEffect, useState } from "react";
import { OutageCheck } from "@/components/action-dialog";
import { APT_MODES, UpgradeFacts } from "@/components/apt-dialog";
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
import { api, ApiError, type AptMode, type AptPlan, type Overview } from "@/lib/api";
import { aptChoice, type AptSetting, commonMode } from "@/lib/apt";
import { canOfferApt, ctName, sentence, vmName } from "@/lib/status";

/** How many guests the host looks into at once. A browser opens six connections, and the page needs some too. */
const LOOKS = 4;

/** What the host said about a guest. */
type Answer = { plan: AptPlan } | { refused: string };

export function AptManyDialog({ overview, atlas, onClose, onDone, onSetup }: {
  overview: Overview;
  atlas: Atlas;
  onClose: () => void;
  /** Says what was started, when all of it was. */
  onDone: (text: string) => void;
  /** Shows the command that updates atlas-ctl. */
  onSetup: () => void;
}) {
  const guests = [
    ...overview.cts.map((ct) => ({ id: ct.id, name: ctName(ct), isVm: false, ct, can: canOfferApt(ct, true) })),
    ...overview.vms.map((vm) => ({ id: vm.id, name: vmName(vm), isVm: true, ct: undefined, can: canOfferApt(vm, true) })),
  ].sort((a, b) => a.id - b.id);
  // Fixed when it opens, so no row comes or goes under the pointer.
  const [ids] = useState(() => guests.filter((g) => g.can).map((g) => g.id));
  const [answers, setAnswers] = useState<Record<number, Answer>>({});
  const [settings, setSettings] = useState<Record<number, AptSetting>>({});
  const [all, setAll] = useState<AptMode>("full");
  /** The critical containers the box was ticked for. Another one needs a new tick. */
  const [accepted, setAccepted] = useState("");
  const [started, setStarted] = useState<readonly number[]>([]);
  const [failed, setFailed] = useState<Record<number, string>>({});
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  /** The host stopped answering before it had looked into all of them. */
  const [gaveUp, setGaveUp] = useState(false);
  // Counts the tries, so "Try again" asks once more.
  const [tries, setTries] = useState(0);

  useEffect(() => {
    let stale = false;
    const left = ids.filter((id) => !answers[id]);
    const look = async () => {
      for (let id = left.shift(); id !== undefined && !stale; id = left.shift()) {
        const guest = id;
        const say = (answer: Answer) => !stale && setAnswers((a) => ({ ...a, [guest]: answer }));
        try {
          say({ plan: await api.aptPlan(guest) });
        } catch (err) {
          if (err instanceof ApiError && err.kind === "refused") say({ refused: err.message });
          else if (!stale) {
            // Not about this guest, so the others would only say the same.
            left.length = 0;
            setError(err as Error);
            setGaveUp(true);
          }
        }
      }
    };
    for (let i = 0; i < LOOKS; i++) void look();
    return () => {
      stale = true;
    };
    // Only what's still missing is asked again, and only on a new try.
  }, [ids, tries]);

  const rows = guests
    .filter((g) => ids.includes(g.id))
    .map((g) => {
      const answer = answers[g.id];
      const set = settings[g.id] ?? {};
      const plan = answer && "plan" in answer ? answer.plan : null;
      const refused = answer && "refused" in answer ? answer.refused : null;
      const done = started.includes(g.id);
      const open = refused === null && !done && !(gaveUp && !answer);
      const picked = open && set.picked === true;
      return { ...g, plan, refused, done, open, picked, mode: set.mode ?? all, choice: picked && plan ? aptChoice(g, plan, set, all) : null };
    });
  const open = rows.filter((r) => r.open);
  const picked = rows.filter((r) => r.picked);
  const choices = picked.flatMap((r) => (r.choice ? [r.choice] : []));
  const looking = gaveUp ? 0 : ids.filter((id) => !answers[id]).length;
  const upgrades = picked.filter((r) => r.mode !== "update");
  // An upgrade can restart any service, Docker included. New package lists don't.
  const critical = upgrades.flatMap((r) => (r.ct?.outageWarning ? [r.ct] : []));
  const criticalKey = critical.map((ct) => ct.id).join();
  const agreed = !critical.length || accepted === criticalKey;
  const ready = choices.length > 0 && choices.length === picked.length && agreed;
  const others = guests.length - ids.length;
  const failures = Object.keys(failed).length;

  const change = (id: number, set: AptSetting) => setSettings((s) => ({ ...s, [id]: { ...s[id], ...set } }));
  const pickAll = (on: boolean) => setSettings((s) => ({ ...s, ...Object.fromEntries(open.map((r) => [r.id, { ...s[r.id], picked: on }])) }));
  const modeForAll = (mode: AptMode) => {
    setAll(mode);
    setSettings((s) => Object.fromEntries(Object.entries(s).map(([id, { mode: _, ...rest }]) => [id, rest])));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!ready || pending) return;
    setPending(true);
    setError(null);
    setFailed({});
    try {
      const results = await atlas.aptMany(choices);
      const ok = results.filter((r) => r.error === null).map((r) => r.id);
      if (ok.length === results.length) {
        onDone(
          `Package update started in ${ok.length === 1 ? guests.find((g) => g.id === ok[0])!.name : `${ok.length} containers and VMs`}. The list below shows where it runs, and Activity how each one ended.`,
        );
        onClose();
        return;
      }
      setStarted((s) => [...s, ...ok]);
      setFailed(Object.fromEntries(results.flatMap((r) => (r.error === null ? [] : [[r.id, r.error]]))));
    } catch (err) {
      setError(err as Error);
    }
    setPending(false);
  };

  return (
    <AlertDialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <AlertDialogContent className="max-w-2xl">
        <form onSubmit={submit}>
          <AlertDialogTitle>Update packages</AlertDialogTitle>
          <AlertDialogDescription>
            Runs apt in every container and VM you pick, at the same time. Update only gets the latest package lists and installs nothing. Upgrade only goes by the
            lists that are there.
          </AlertDialogDescription>
          {ids.length === 0 ? (
            <p className="mt-4 text-sm">There's nothing to update right now.</p>
          ) : (
            <fieldset disabled={pending} className="mt-4 min-w-0 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-3">
                <label className="flex min-h-11 cursor-pointer items-center gap-3 pl-3.25 split:min-h-8">
                  <input
                    type="checkbox"
                    ref={(el) => {
                      if (el) el.indeterminate = picked.length > 0 && picked.length < open.length;
                    }}
                    checked={open.length > 0 && picked.length === open.length}
                    disabled={!open.length}
                    onChange={(e) => pickAll(e.target.checked)}
                    className="size-4 shrink-0 cursor-pointer accent-primary"
                  />
                  <span>{picked.length ? `${picked.length} of ${rows.length} picked` : "Pick all"}</span>
                </label>
                <div className="flex items-center gap-3 max-split:w-full">
                  <span aria-hidden className="text-muted-foreground">For all</span>
                  <Segmented
                    label="What to run in all of them"
                    value={commonMode(picked.map((r) => r.mode), all)}
                    options={APT_MODES}
                    onChange={modeForAll}
                    className="max-split:flex-1"
                  />
                </div>
              </div>
              <ul aria-label="Containers and VMs" className="max-h-[45dvh] divide-y overflow-y-auto rounded-md border">
                {rows.map((r) => {
                  const note = r.done
                    ? "Started"
                    : failed[r.id]
                      ? sentence(failed[r.id]!)
                      : r.refused !== null
                        ? sentence(r.refused)
                        : r.plan
                          ? null
                          : gaveUp
                            ? "Not looked into"
                            : "Looking into it…";
                  return (
                    <li key={r.id} className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 px-3 py-1.5">
                      <label className="flex min-h-8 min-w-0 flex-1 basis-48 cursor-pointer items-center gap-3 has-disabled:cursor-default max-split:min-h-11">
                        <input
                          type="checkbox"
                          checked={r.picked}
                          disabled={!r.open}
                          onChange={(e) => change(r.id, { picked: e.target.checked })}
                          className="size-4 shrink-0 cursor-pointer accent-primary disabled:cursor-default"
                        />
                        <span className="min-w-0 wrap-anywhere">
                          <span className={r.open ? "font-semibold" : "font-semibold text-muted-foreground"}>{r.name}</span>{" "}
                          <span className="text-xs whitespace-nowrap text-muted-foreground">{r.isVm ? `VM ${r.id}` : r.id}</span>
                          {note && <span className={failed[r.id] && !r.done ? "block text-xs text-destructive" : "block text-xs text-muted-foreground"}>{note}</span>}
                        </span>
                      </label>
                      {r.choice && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 max-split:w-full max-split:pb-1.5">
                          <Segmented
                            label={`What to run in ${r.name}`}
                            value={r.mode}
                            options={APT_MODES}
                            onChange={(mode) => change(r.id, { mode })}
                            className="max-split:w-full"
                          />
                          {/* Keeps its room without sudo, so the buttons line up. */}
                          <span className="max-split:empty:hidden split:w-14">
                            {r.plan?.sudo && (
                              <label className="flex min-h-11 cursor-pointer items-center gap-2 split:min-h-8">
                                <input
                                  type="checkbox"
                                  aria-label={`Run with sudo in ${r.name}`}
                                  checked={r.choice.sudo}
                                  onChange={(e) => change(r.id, { sudo: e.target.checked })}
                                  className="size-4 shrink-0 cursor-pointer accent-primary"
                                />
                                sudo
                              </label>
                            )}
                          </span>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
              <p role="status" className="mt-2 text-xs text-muted-foreground">
                {looking > 0
                  ? `Looking into ${looking} more. This takes a few seconds.`
                  : "sudo is offered where it's installed and asks for no password. Atlas runs apt as root either way."}
              </p>
            </fieldset>
          )}
          {others > 0 && (
            <p className="mt-2 text-xs text-muted-foreground">
              {others} {others === 1 ? "isn't" : "aren't"} listed: switched off, busy with a job, or waiting for Keep or Roll back.
            </p>
          )}
          {upgrades.length > 0 && (
            <div className="mt-4 flex flex-col gap-4 text-sm">
              <UpgradeFacts />
              {upgrades.some((r) => r.ct?.self) && (
                <Notice tone="info">
                  Atlas runs in one of these, which goes last. This page may lose its connection if Atlas restarts, and reconnects by itself.
                </Notice>
              )}
            </div>
          )}
          {critical.length > 0 && (
            <OutageCheck
              text={
                critical.length === 1
                  ? critical[0]!.outageWarning!
                  : `${critical.map(ctName).join(", ")} are marked as critical. Other services may stop working while they're down.`
              }
              ct={critical.length === 1 ? critical[0] : undefined}
              checked={agreed}
              disabled={pending}
              onChange={(on) => setAccepted(on ? criticalKey : "")}
            />
          )}
          {failures > 0 && (
            <Notice tone="bad" role="alert" className="mt-4">
              {failures === 1 ? "One of them" : `${failures} of them`} didn't start, and the list says why.{started.length > 0 && ` ${started.length} started.`}
            </Notice>
          )}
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
                  gaveUp && (
                    <Button
                      type="button"
                      variant="secondary"
                      onClick={() => {
                        setError(null);
                        setGaveUp(false);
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
              {ids.length && !started.length ? "Cancel" : "Close"}
            </Button>
            {ids.length > 0 && (
              <Button type="submit" variant={critical.length ? "destructive" : "default"} disabled={pending || !ready}>
                {pending ? "Starting…" : picked.length ? `Start ${picked.length} update${picked.length === 1 ? "" : "s"}` : "Start updates"}
              </Button>
            )}
          </AlertDialogActions>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
