import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { ago } from "@/lib/format";
import { blockedReason, canOfferUpdate, ctSummary, decision } from "@/lib/status";
import type { CtProps } from "./types";

/** The CT's state, why it's in it, and what to do about it. */
export function CtCallout({ ct, atlas, now, onAction }: CtProps & { now: number }) {
  const { tone, title, text } = ctSummary(ct, atlas.overview?.lastCheck ?? null);
  const d = decision(ct);
  const updates = ct.managed?.updates ?? 0;

  return (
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
  );
}
