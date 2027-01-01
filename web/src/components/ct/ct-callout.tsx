import { StatusPill } from "@/components/status-pill";
import { Button } from "@/components/ui/button";
import { ago } from "@/lib/format";
import { checksOf, ctStatus, ctSummary, decision } from "@/lib/status";
import { CtActions, hasActions } from "./ct-actions";
import type { CtProps } from "./types";

/** The CT's state, why it's in it, and what to do about it. */
export function CtCallout({ ct, atlas, now, onAction, onEnableUpdates }: CtProps & { now: number; onEnableUpdates: () => void }) {
  const checks = atlas.overview ? checksOf(atlas.overview) : "unchecked";
  const { text } = ctSummary(ct, checks);
  const restore = decision(ct)?.restore;
  // Before the first check nobody knows whether it's in cts.conf.
  const canSetUpSelf = ct.self && !ct.managed && atlas.overview?.dockerUpdatesEnabled && atlas.overview.lastCheck !== null;
  return (
    <div>
      <StatusPill status={ctStatus(ct, checks)} className="text-sm font-semibold" />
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
      {/* The text says to press it, and the panel covers the one on the page. */}
      {checks === "unpaired" && !hasActions(ct) && (
        <Button className="mt-3" onClick={onEnableUpdates}>
          Enable updates
        </Button>
      )}
      {canSetUpSelf && (
        <Button variant="secondary" className="mt-3" onClick={onEnableUpdates}>
          Set up Atlas updates
        </Button>
      )}
    </div>
  );
}
