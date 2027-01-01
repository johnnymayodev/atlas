import { StatusPill } from "@/components/status-pill";
import { CheckButton } from "@/components/check-updates";
import { Button } from "@/components/ui/button";
import { ago } from "@/lib/format";
import { appProblem, checksOf, criticalOff, ctStatus, ctSummary, decision, isActive } from "@/lib/status";
import { CtActions, hasActions, isPowering } from "./ct-actions";
import type { CtProps } from "./types";

/** The CT's state, why it's in it, and what to do about it. */
export function CtCallout({ ct, atlas, now, onAction, onEnableUpdates }: CtProps & { now: number; onEnableUpdates: () => void }) {
  const checks = atlas.overview ? checksOf(atlas.overview) : "unchecked";
  const { text } = ctSummary(ct, checks);
  const restore = decision(ct)?.restore;
  const notManaged = checks === "checked" && !ct.managed && !ct.self && !restore;
  // Before the first check nobody knows whether it's in cts.conf.
  const canSetUpSelf = ct.self && !ct.managed && atlas.overview?.dockerUpdatesEnabled && atlas.overview.lastCheck !== null;
  const idle = !isActive(ct.job);
  const problem = idle ? appProblem(ct) : null;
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
          <CtActions ct={ct} atlas={atlas} onAction={onAction} />
        </div>
      )}
      {criticalOff(ct) && idle && (
        <Button className="mt-3" disabled={isPowering(atlas, ct.id)} onClick={() => onAction({ kind: "power", id: ct.id, action: "start" })}>
          Start
        </Button>
      )}
      {problem && problem.names[0] && (
        <div className="mt-3 text-sm">
          <p className="text-muted-foreground">To see its logs, run this on your Proxmox host:</p>
          <pre tabIndex={0} aria-label="Command that shows the logs" className={PRE}>
            {`pct exec ${ct.id} -- docker logs --tail 50 ${problem.names[0]}`}
          </pre>
        </div>
      )}
      {/* The text says to press it, and the panel covers the one on the page. */}
      {atlas.overview && text.includes("Check now") && !isActive(ct.job) && (
        <div className="mt-3">
          <CheckButton overview={atlas.overview} atlas={atlas} variant={checks === "unchecked" ? "default" : "secondary"} />
        </div>
      )}
      {notManaged && <AddToConf id={ct.id} atlas={atlas} />}
      {checks === "unpaired" && !hasActions(ct) && atlas.overview?.proxmoxSetUp && !atlas.overview.proxmoxError && (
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

const PRE = "mt-2 overflow-x-auto rounded-md border bg-background p-3 font-mono text-xs/5 select-all focus-visible:-outline-offset-2";

/** What to add on the host so Atlas updates this container too. */
function AddToConf({ id, atlas }: { id: number; atlas: CtProps["atlas"] }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer rounded-sm text-muted-foreground hover:text-foreground max-split:py-3">How to let Atlas update it</summary>
      <p className="mt-2 text-muted-foreground">
        If it runs a Docker Compose app, add these lines to <span className="font-mono text-xs">/etc/atlas/cts.conf</span> on the Proxmox host, with
        the folder of its compose file. Then press Check now.
      </p>
      <pre tabIndex={0} aria-label="Lines for cts.conf" className={PRE}>
        {`[${id}]\nrecipe = compose\ndir = /path/to/app`}
      </pre>
      {atlas.overview && (
        <div className="mt-3">
          <CheckButton overview={atlas.overview} atlas={atlas} variant="secondary" />
        </div>
      )}
    </details>
  );
}
