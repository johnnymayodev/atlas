import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { PowerAction } from "@/lib/api";
import { ago } from "@/lib/format";
import { blockedReason, canOfferUpdate, ctSummary, decision } from "@/lib/status";
import type { CtProps } from "./types";

const POWER_FAILED: Record<PowerAction, string> = {
  start: "Start",
  shutdown: "Shutdown",
  stop: "Force stop",
  reboot: "Reboot",
};

/** The CT's state, why it's in it, and what to do about it. */
export function CtCallout({ ct, atlas, now, onAction }: CtProps & { now: number }) {
  const { tone, title, text } = ctSummary(ct, atlas.overview?.lastCheck ?? null);
  const power = atlas.power[ct.id];
  const d = decision(ct);
  const updates = ct.managed?.updates ?? 0;

  return (
    <div className="flex flex-col gap-3">
      {power?.error && (
        <Notice
          tone="bad"
          role="alert"
          actions={
            <Button size="sm" variant="secondary" onClick={() => atlas.dismissPowerError(ct.id)}>
              Dismiss
            </Button>
          }
        >
          {POWER_FAILED[power.action]} failed: {power.error}
        </Notice>
      )}
      <Notice
        tone={tone}
        actions={
          d ? (
            <>
              {d.rollback && (
                <Button variant={tone === "bad" ? "default" : "secondary"} onClick={() => onAction({ kind: "rollback", id: ct.id })}>
                  Roll back
                </Button>
              )}
              <Button variant={tone === "info" ? "default" : "secondary"} onClick={() => onAction({ kind: "keep", id: ct.id })}>
                {d.keepLabel}
              </Button>
            </>
          ) : (
            canOfferUpdate(ct) && (
              <Button disabled={blockedReason(ct) !== null} onClick={() => onAction({ kind: "update", id: ct.id })}>
                Update {updates} image{updates === 1 ? "" : "s"}
              </Button>
            )
          )
        }
      >
        <p className="text-base font-semibold">{title}</p>
        <p>{text}</p>
        {d && (
          <p className="mt-1 text-xs text-muted-foreground">
            {d.restore.kind === "vzdump" ? "Backup" : "Snapshot"} <span className="font-mono">{d.restore.name}</span>
            {d.restore.created !== null && ` from ${ago(d.restore.created * 1000, now)}`} is on disk.
          </p>
        )}
      </Notice>
    </div>
  );
}
