import { CtIcon } from "@/components/ct-icon";
import type { ActionRequest } from "@/components/action-dialog";
import { Section } from "@/components/parts";
import { RouteLink } from "@/components/route-link";
import { StatusPill } from "@/components/status-pill";
import { Button, buttonVariants } from "@/components/ui/button";
import type { CtView } from "@/lib/api";
import { ctPath } from "@/lib/route";
import { blockedReason, canOfferUpdate, ctName, ctStatus, decision, groupCts } from "@/lib/status";

type OnAction = (a: ActionRequest) => void;

/** CTs under the headings of `CT_GROUPS`. */
export function CtGroups({ cts, onAction }: { cts: CtView[]; onAction: OnAction }) {
  return (
    <div className="flex flex-col gap-8">
      {groupCts(cts).map((g) => (
        <Section key={g.id} title={g.label} aside={g.cts.length}>
          <CtRows cts={g.cts} onAction={onAction} />
        </Section>
      ))}
    </div>
  );
}

export function CtRows({ cts, onAction }: { cts: CtView[]; onAction: OnAction }) {
  return (
    <ul className="divide-y">
      {cts.map((ct) => (
        <li key={ct.id} className="group relative flex items-center gap-3.5 py-3">
          <CtIcon ct={ct} className="mt-0.5 self-start @xl:mt-0 @xl:self-center" />
          <div className="flex min-w-0 flex-1 flex-col gap-x-4 gap-y-1 @xl:flex-row @xl:items-center">
            <div className="min-w-0 flex-1">
              {/* The link covers the whole row. */}
              <RouteLink
                to={ctPath(ct.id)}
                className="block truncate font-semibold underline-offset-4 outline-none group-hover:underline after:absolute after:inset-0 after:rounded-sm focus-visible:after:ring-2 focus-visible:after:ring-ring"
              >
                {ctName(ct)}
              </RouteLink>
              <p className="truncate text-sm text-muted-foreground tabular-nums">
                CT {ct.id}
                {ct.ip && ` · ${ct.ip}`}
                {ct.status && ct.status !== "running" && ` · ${ct.status}`}
              </p>
            </div>
            <div className="@xl:w-40">
              <StatusPill status={ctStatus(ct)} />
            </div>
          </div>
          <div className="relative flex justify-end empty:max-@xl:hidden @xl:w-24">
            {canOfferUpdate(ct) && !blockedReason(ct) && (
              <Button size="sm" onClick={() => onAction({ kind: "update", id: ct.id })} aria-label={`Update ${ctName(ct)}`}>
                Update
              </Button>
            )}
            {decision(ct) && (
              <RouteLink to={ctPath(ct.id)} className={buttonVariants({ size: "sm", variant: "secondary" })} aria-label={`Decide about ${ctName(ct)}`}>
                Decide
              </RouteLink>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
