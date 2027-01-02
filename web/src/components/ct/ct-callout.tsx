import { CircleX } from "lucide-react";
import { StatusPill } from "@/components/status-pill";
import { CheckButton } from "@/components/check-updates";
import { Button } from "@/components/ui/button";
import { CopyBlock } from "@/components/copy-block";
import { ago, bytes, percent } from "@/lib/format";
import { cn } from "@/lib/utils";
import { appProblem, checksOf, criticalOff, ctStatus, diskLevel, ctSummary, decision, isActive, stoppedApps } from "@/lib/status";
import { CtActions, hasActions, isPowering } from "./ct-actions";
import { DOING } from "./ct-power";
import type { CtProps } from "./types";

/** The CT's state, why it's in it, and what to do about it. */
export function CtCallout({ ct, atlas, now, onAction, onEnableUpdates }: CtProps & { now: number; onEnableUpdates: () => void }) {
  const checks = atlas.overview ? checksOf(atlas.overview) : "unchecked";
  const { text } = ctSummary(ct, checks);
  const power = atlas.power[ct.id];
  // What was true before Start or Shut down was pressed isn't the thing to read while Proxmox is at it.
  if (power && isPowering(atlas, ct.id) && !isActive(ct.job)) {
    return (
      <div role="status">
        <StatusPill status={{ tone: "info", text: DOING[power.action] }} className="text-sm font-semibold" />
        <p className="mt-0.5 text-muted-foreground">
          Proxmox is working on it.{(power.action === "start" || power.action === "reboot") && ct.managed ? " Atlas checks the apps once the container runs." : ""}
        </p>
      </div>
    );
  }
  const restore = decision(ct)?.restore;
  const notManaged = checks === "checked" && !ct.managed && !ct.self && !restore;
  // Before the first check nobody knows whether it's in cts.conf.
  const canSetUpSelf = ct.self && !ct.managed && atlas.overview?.dockerUpdatesEnabled && atlas.overview.lastCheck !== null;
  const idle = !isActive(ct.job);
  const problem = idle ? appProblem(ct) : null;
  const start = criticalOff(ct) && idle;
  const level = atlas.overview ? diskLevel(ct, atlas.overview.disk.thresholds) : null;
  const status = ctStatus(ct, checks);
  const actions = hasActions(ct) || start;
  // The text says to press Check now, and the panel covers the one on the page. It goes under the commands when there are any.
  const commands = (idle && status.text === "No containers seen") || (problem !== null && problem.names.length > 0);
  const checkNow = atlas.overview !== null && text.includes("Check now") && idle;
  const checkButton = atlas.overview && <CheckButton overview={atlas.overview} atlas={atlas} variant={checks === "unchecked" ? "default" : "secondary"} />;
  // A disk that's almost full is the first thing to read, unless the app is already broken.
  const diskFirst = level === "critical" && status.tone !== "bad";
  const diskLine = level && (
    <p className={cn("wrap-anywhere", level === "critical" ? "text-destructive" : "text-warning", diskFirst ? "mt-0.5" : "mt-2")}>
      {/* A blocked update already gives the free space. */}
      Its disk is {percent(ct.disk, ct.maxdisk)}% full{ct.disk !== null && ct.maxdisk && !text.includes("free inside") ? `, with ${bytes(ct.maxdisk - ct.disk)} left` : ""}.
      {/* A blocked update already says what to do. */}
      {!text.includes("make its disk larger") && " Free up space inside it, or make the disk larger in Proxmox."}
    </p>
  );
  return (
    <div>
      {diskFirst && (
        <div className="mb-3">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-destructive">
            <CircleX aria-hidden className="size-4 shrink-0" />
            Disk almost full
          </p>
          {diskLine}
        </div>
      )}
      <StatusPill status={status} className="text-sm font-semibold" />
      <p className="mt-0.5 wrap-anywhere text-muted-foreground">{text}</p>
      {restore && (
        <p className="mt-1 text-xs wrap-anywhere text-muted-foreground">
          {restore.kind === "vzdump" ? "Backup" : "Snapshot"} <span className="font-mono">{restore.name}</span>
          {restore.created !== null && ` from ${ago(restore.created * 1000, now)}`} is on disk.
        </p>
      )}
      {!diskFirst && diskLine}
      {actions && (
        <div className="mt-3 flex flex-wrap gap-2">
          {start && (
            <Button disabled={isPowering(atlas, ct.id)} onClick={() => onAction({ kind: "power", id: ct.id, action: "start" })}>
              Start
            </Button>
          )}
          <CtActions ct={ct} atlas={atlas} onAction={onAction} />
          {checkNow && !commands && checkButton}
        </div>
      )}
      {idle && status.text === "No containers seen" && (
        <div className="mt-3 text-sm">
          <p className="text-muted-foreground">To see what Docker has in it, run this on your Proxmox host:</p>
          <CopyBlock label="Command that lists its Docker containers" text={`pct exec ${ct.id} -- docker ps -a`} />
        </div>
      )}
      {idle && !problem && status.text === "App stopped" && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer rounded-xs text-muted-foreground hover:text-foreground max-split:py-3">
            {stoppedApps(ct).length === 1 ? "Command to see its logs" : "Commands to see their logs"}
          </summary>
          <p className="mt-2 text-muted-foreground">Run {stoppedApps(ct).length === 1 ? "this" : "these"} on your Proxmox host:</p>
          {stoppedApps(ct).map((name) => (
            <CopyBlock key={name} label={`Command that shows the logs of ${name}`} text={`pct exec ${ct.id} -- docker logs --tail 50 ${name}`} />
          ))}
        </details>
      )}
      {problem && problem.names.length > 0 && (
        <div className="mt-3 text-sm">
          <p className="text-muted-foreground">To see {problem.names.length === 1 ? "its" : "their"} logs, run this on your Proxmox host:</p>
          {problem.names.map((name) => (
            <CopyBlock key={name} label={`Command that shows the logs of ${name}`} text={`pct exec ${ct.id} -- docker logs --tail 50 ${name}`} />
          ))}
        </div>
      )}
      {checkNow && (commands || !actions) && <div className="mt-3">{checkButton}</div>}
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

/** What to add on the host so Atlas updates this container too. */
function AddToConf({ id, atlas }: { id: number; atlas: CtProps["atlas"] }) {
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer rounded-sm text-muted-foreground hover:text-foreground max-split:py-3">How to let Atlas update it</summary>
      <p className="mt-2 text-muted-foreground">
        If it runs a Docker Compose app, add these lines to <span className="font-mono text-xs">/etc/atlas/cts.conf</span> on the Proxmox host, with
        the folder of its compose file. Then press Check now.
      </p>
      <CopyBlock label="Lines for cts.conf" text={`[${id}]\nrecipe = compose\ndir = /path/to/app`} />
      {atlas.overview && (
        <div className="mt-3">
          <CheckButton overview={atlas.overview} atlas={atlas} variant="secondary" />
        </div>
      )}
    </details>
  );
}
