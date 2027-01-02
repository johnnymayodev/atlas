import { EllipsisVertical } from "lucide-react";
import { RouteLink } from "@/components/route-link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import type { CtView } from "@/lib/api";
import { ctPath } from "@/lib/route";
import type { Atlas } from "@/hooks/use-atlas";
import { appProblem, blockedReason, canOfferUpdate, criticalOff, ctName, decision, diskAlmostFull, isActive, noContainersSeen, POWER_LABEL, powerActions, rolledBack, startingApps } from "@/lib/status";
import { cn } from "@/lib/utils";
import { POWER_ICON } from "./ct-power";
import type { CtProps } from "./types";

/** Whether `CtActions` has anything to show. */
export const hasActions = (ct: CtView) => decision(ct) !== null || (canOfferUpdate(ct) && blockedReason(ct) === null);

/** A reboot, shutdown or start is under way. Nothing else should start until it's through. */
export const isPowering = (atlas: Atlas, id: number) => {
  const power = atlas.power[id];
  return power !== undefined && !power.error;
};

/**
 * What a CT waits for: an update, or a decision about its restore point. Nothing for a blocked update: the text next to it says why.
 * `inList` is for a list of CTs: each button names its CT for screen readers, and Update is quiet so decisions stand out.
 */
export function CtActions({ ct, atlas, onAction, inList }: CtProps & { inList?: boolean }) {
  const name = ctName(ct);
  const busy = isPowering(atlas, ct.id);
  const d = decision(ct);
  if (!d) {
    const n = ct.managed?.updates ?? 0;
    return (
      hasActions(ct) && (
        // With a broken app, the logs come before an update. After a rollback, the same update may fail again.
        <Button
          variant={inList || appProblem(ct) || rolledBack(ct) || startingApps(ct).length ? "secondary" : "default"}
          aria-label={inList ? `Update ${n} image${n === 1 ? "" : "s"} of ${name}` : undefined}
          disabled={busy}
          onClick={() => onAction({ kind: "update", id: ct.id })}
        >
          Update {n} image{n === 1 ? "" : "s"}
        </Button>
      )
    );
  }
  // Start comes first for a critical CT that's off: nothing can be judged before that.
  // Nor has anyone tried an app that's off since its update.
  const wait = criticalOff(ct) || d.wait === true || (ct.job?.status === "healthy" && ct.status === "stopped");
  const keep = (
    <Button
      // After a failed rollback the restore point may be the only copy.
      variant={ct.job?.status === "rollback-failed" ? "destructive" : d.tone === "info" && !wait ? "default" : "secondary"}
      aria-label={inList ? `${d.keepLabel} for ${name}` : undefined}
      disabled={busy}
      onClick={() => onAction({ kind: "keep", id: ct.id })}
    >
      {d.keepLabel}
    </Button>
  );
  const rollBack = d.rollback && (
    <Button
      variant={d.tone === "bad" && !wait ? "default" : "secondary"}
      aria-label={inList ? `Roll back ${name}` : undefined}
      disabled={busy}
      onClick={() => onAction({ kind: "rollback", id: ct.id })}
    >
      Roll back
    </Button>
  );
  // The one to press comes first: Roll back when something went wrong.
  return d.tone !== "info" ? (
    <>
      {rollBack}
      {keep}
    </>
  ) : (
    <>
      {keep}
      {rollBack}
    </>
  );
}

/** The end of a CT's row: its next step, and the power actions behind a menu. */
export function CtRowActions({ ct, atlas, onAction }: CtProps) {
  const name = ctName(ct);
  const powering = isPowering(atlas, ct.id);
  const busy = isActive(ct.job) || powering;
  const powers = powerActions(ct);
  // The panel says what's wrong and has the logs command. An update from there is still possible.
  const broken = appProblem(ct) !== null && !isActive(ct.job) && !decision(ct);
  const full = atlas.overview !== null && diskAlmostFull(ct, atlas.overview.disk.thresholds);
  return (
    <div className="flex justify-end gap-1">
      {criticalOff(ct) && !isActive(ct.job) ? (
        <Button aria-label={`Start ${name}`} disabled={powering} onClick={() => onAction({ kind: "power", id: ct.id, action: "start" })}>
          Start
        </Button>
      ) : decision(ct) ? (
        <RouteLink to={ctPath(ct.id)} aria-label={`Review ${name}`} className={cn(buttonVariants({ variant: "secondary" }))}>
          Review
        </RouteLink>
      ) : broken ? (
        <RouteLink to={ctPath(ct.id)} aria-label={`See what's wrong with ${name}`} className={cn(buttonVariants({ variant: "secondary" }))}>
          See why
        </RouteLink>
      ) : noContainersSeen(ct) ? (
        <RouteLink to={ctPath(ct.id)} aria-label={`See why no containers were seen in ${name}`} className={cn(buttonVariants({ variant: "secondary" }))}>
          See why
        </RouteLink>
      ) : hasActions(ct) ? (
        // Quiet in the table, so a row that's broken or has to be started stands out. The dialog it opens has the filled button.
        <Button variant="secondary" aria-label={`Update ${name}`} disabled={powering} onClick={() => onAction({ kind: "update", id: ct.id })}>
          Update
        </Button>
      ) : canOfferUpdate(ct) ? (
        <RouteLink to={ctPath(ct.id)} aria-label={`See why the update of ${name} is blocked`} className={cn(buttonVariants({ variant: "secondary" }))}>
          See why
        </RouteLink>
      ) : (
        full && (
          <RouteLink to={ctPath(ct.id)} aria-label={`See why the disk of ${name} needs attention`} className={cn(buttonVariants({ variant: "secondary" }))}>
            See why
          </RouteLink>
        )
      )}
      {powers.length > 0 ? (
        <Menu>
          <MenuTrigger render={<Button variant="ghost" size="icon" aria-label={`Power actions for ${name}`} />}>
            <EllipsisVertical aria-hidden className="size-4" />
          </MenuTrigger>
          <MenuContent>
            {powers.map((action) => {
              const Icon = POWER_ICON[action];
              return (
                <MenuItem
                  key={action}
                  disabled={busy}
                  onClick={() => onAction({ kind: "power", id: ct.id, action })}
                  className={cn(action === "stop" && "text-destructive")}
                >
                  <Icon aria-hidden className="size-4" />
                  {POWER_LABEL[action]}
                </MenuItem>
              );
            })}
          </MenuContent>
        </Menu>
      ) : (
        <span className="size-11 split:size-8" />
      )}
    </div>
  );
}
