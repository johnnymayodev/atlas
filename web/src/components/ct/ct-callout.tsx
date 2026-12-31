import { StatusPill } from "@/components/status-pill";
import { ago } from "@/lib/format";
import { ctSummary, decision } from "@/lib/status";
import { CtActions, hasActions } from "./ct-actions";
import type { CtProps } from "./types";

/** The CT's state, why it's in it, and what to do about it. */
export function CtCallout({ ct, atlas, now, onAction }: CtProps & { now: number }) {
  const { tone, title, text } = ctSummary(ct, atlas.overview?.lastCheck ?? null);
  const restore = decision(ct)?.restore;
  return (
    <div>
      <StatusPill status={{ tone, text: title }} className="text-sm font-semibold" />
      <p className="mt-0.5 wrap-anywhere text-muted-foreground">{text}</p>
      {restore && (
        <p className="mt-1 text-xs wrap-anywhere text-muted-foreground">
          {restore.kind === "vzdump" ? "Backup" : "Snapshot"} <span className="font-mono">{restore.name}</span>
          {restore.created !== null && ` from ${ago(restore.created * 1000, now)}`} is on disk.
        </p>
      )}
      {hasActions(ct) && (
        <div className="mt-3 flex flex-wrap gap-2">
          <CtActions ct={ct} onAction={onAction} />
        </div>
      )}
    </div>
  );
}
