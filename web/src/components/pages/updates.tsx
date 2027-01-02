import { CheckButton, CheckedText, EnableNotice } from "@/components/check-updates";
import { CtActions, isPowering } from "@/components/ct/ct-actions";
import { CtJob } from "@/components/ct/ct-job";
import { CtIcon } from "@/components/ct-icon";
import type { PageProps } from "@/components/page";
import { boxClass, PageHeader } from "@/components/parts";
import { CtLink } from "@/components/route-link";
import { StatusPill } from "@/components/status-pill";
import { Button } from "@/components/ui/button";
import type { CtView } from "@/lib/api";
import { navigate } from "@/hooks/use-route";
import { ctPath, PAGE_TITLE } from "@/lib/route";
import { shortImage } from "@/lib/format";
import { blockedReason, canOfferUpdate, checksOf, criticalOff, ctName, ctStatus, decision, isBroken, ctSummary, isActive, updateLists } from "@/lib/status";
import { cn } from "@/lib/utils";

export function UpdatesPage(props: PageProps & { open?: number }) {
  const { overview, now } = props;
  const { pending, unchecked } = updateLists(overview.cts);
  return (
    <>
      <PageHeader title={PAGE_TITLE.updates} sub={<CheckedText overview={overview} now={now} />} action={<CheckButton {...props} />} />
      <EnableNotice overview={overview} onEnableUpdates={props.onEnableUpdates} className="mb-4" />
      {pending.length > 0 && <List {...props} cts={pending} />}
      {!overview.dockerUpdatesEnabled && (!overview.proxmoxSetUp || overview.proxmoxError) && (
        <p className={cn(boxClass, "p-4 text-muted-foreground")}>
          {overview.proxmoxSetUp ? "Atlas can't set up updates until it can read Proxmox." : "Connect Atlas to Proxmox first. Then you can enable updates here."}
        </p>
      )}
      {!pending.length && overview.dockerUpdatesEnabled && (
        <p className={cn(boxClass, "p-4 text-muted-foreground")}>
          {overview.lastCheck === null && overview.checking
            ? "Checking your containers for updates…"
            : overview.lastCheck === null
            ? "Press Check now to look for new images."
            : unchecked.length
              ? "No updates found, but some images couldn't be checked."
              : "The last check found no newer images."}
        </p>
      )}
      {unchecked.length > 0 && (
        <>
          <h2 className="mt-6 mb-2 font-semibold">Couldn't check</h2>
          <List {...props} cts={unchecked} />
        </>
      )}
    </>
  );
}

/** The images an update would pull, each once, with how many Docker containers use it when that's more than one. */
function newImages(ct: CtView): string[] {
  const names = (ct.managed?.images ?? []).filter((i) => i.status === "update").map((i) => shortImage(i.image));
  return [...new Set(names)].map((name) => {
    const n = names.filter((x) => x === name).length;
    return n > 1 ? `${name} (${n} containers)` : name;
  });
}

const List = ({ cts, overview, atlas, onAction, open }: PageProps & { cts: CtView[]; open?: number }) => (
  <ul data-slot="ct-list" className={cn(boxClass, "divide-y overflow-hidden")}>
    {cts.map((ct) => (
      <li
        key={ct.id}
        // The whole row opens the container, as in the table. The name is the link, for the keyboard and new tabs.
        onClick={(e) => {
          if ((e.target as Element).closest("a, button, summary, pre") || !getSelection()?.isCollapsed) return;
          navigate(ctPath(ct.id));
        }}
        className={cn(
          "flex cursor-pointer flex-wrap items-start gap-x-3.5 gap-y-3 p-4",
          isBroken(ct) && "shadow-[inset_3px_0_0_var(--destructive-fill)]",
          ct.id === open ? "bg-selected" : "hover:bg-muted",
        )}
      >
        <span className="grid size-9 shrink-0 place-items-center rounded-md bg-track text-muted-foreground">
          <CtIcon ct={ct} />
        </span>
        <div className="min-w-0 flex-1 basis-60">
          <p className="flex flex-wrap items-center gap-x-3">
            <CtLink ct={ct} />
            <StatusPill status={ctStatus(ct, checksOf(overview))} />
          </p>
          {canOfferUpdate(ct) && <p className="font-mono text-xs wrap-anywhere">{newImages(ct).join(", ")}</p>}
          <p className="wrap-anywhere text-muted-foreground">{ctSummary(ct, checksOf(overview)).text}</p>
          {/* The open panel shows the same steps. */}
          {isActive(ct.job) && ct.id !== open && (
            <div className="mt-3 max-w-md">
              <CtJob ct={ct} error={atlas.jobErrors[ct.id]} />
            </div>
          )}
        </div>
        <div className="flex flex-wrap gap-2 empty:hidden max-split:w-full max-split:*:flex-1">
          {/* Nothing about a critical container can be judged while it's off. */}
          {criticalOff(ct) && !isActive(ct.job) && (
            <Button disabled={isPowering(atlas, ct.id)} aria-label={`Start ${ctName(ct)}`} onClick={() => onAction({ kind: "power", id: ct.id, action: "start" })}>
              Start
            </Button>
          )}
          <CtActions ct={ct} atlas={atlas} onAction={onAction} inList />
          {/* The one thing that unblocks it from here. */}
          {ct.status === "stopped" && !ct.self && !criticalOff(ct) && !isActive(ct.job) && ((canOfferUpdate(ct) && blockedReason(ct)) || (decision(ct) && ct.job?.status === "healthy")) && (
            <Button variant="secondary" disabled={isPowering(atlas, ct.id)} aria-label={`Start ${ctName(ct)}`} onClick={() => onAction({ kind: "power", id: ct.id, action: "start" })}>
              Start
            </Button>
          )}
        </div>
      </li>
    ))}
  </ul>
);
