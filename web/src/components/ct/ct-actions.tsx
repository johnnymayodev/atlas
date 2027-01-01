import { EllipsisVertical } from "lucide-react";
import { RouteLink } from "@/components/route-link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import type { CtView } from "@/lib/api";
import { ctPath } from "@/lib/route";
import { blockedReason, canOfferUpdate, ctName, decision, isActive, POWER_LABEL, powerActions } from "@/lib/status";
import { cn } from "@/lib/utils";
import { POWER_ICON } from "./ct-power";
import type { CtProps } from "./types";

/** Whether `CtActions` has anything to show. */
export const hasActions = (ct: CtView) => decision(ct) !== null || (canOfferUpdate(ct) && blockedReason(ct) === null);

/** What a CT waits for: an update, or a decision about its restore point. Nothing for a blocked update: the text next to it says why. */
export function CtActions({ ct, onAction }: Pick<CtProps, "ct" | "onAction">) {
  const d = decision(ct);
  if (!d) {
    const n = ct.managed?.updates ?? 0;
    return (
      hasActions(ct) && (
        <Button onClick={() => onAction({ kind: "update", id: ct.id })}>
          Update {n} image{n === 1 ? "" : "s"}
        </Button>
      )
    );
  }
  return (
    <>
      <Button variant={d.tone === "info" ? "default" : "secondary"} onClick={() => onAction({ kind: "keep", id: ct.id })}>
        {d.keepLabel}
      </Button>
      {d.rollback && (
        <Button variant={d.tone === "bad" ? "default" : "secondary"} onClick={() => onAction({ kind: "rollback", id: ct.id })}>
          Roll back
        </Button>
      )}
    </>
  );
}

/** The end of a CT's row: its next step, and the power actions behind a menu. */
export function CtRowActions({ ct, atlas, onAction }: CtProps) {
  const name = ctName(ct);
  const power = atlas.power[ct.id];
  const busy = isActive(ct.job) || (power !== undefined && !power.error);
  const powers = powerActions(ct);
  return (
    <div className="flex justify-end gap-1">
      {decision(ct) ? (
        <RouteLink to={ctPath(ct.id)} aria-label={`Review ${name}`} className={cn(buttonVariants({ variant: "secondary" }))}>
          Review
        </RouteLink>
      ) : hasActions(ct) ? (
        <Button aria-label={`Update ${name}`} onClick={() => onAction({ kind: "update", id: ct.id })}>
          Update
        </Button>
      ) : (
        canOfferUpdate(ct) && (
          <RouteLink to={ctPath(ct.id)} aria-label={`See why the update of ${name} is blocked`} className={cn(buttonVariants({ variant: "secondary" }))}>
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
