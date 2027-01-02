// What the UI says about a CT, and what it lets the user do.
import type { CtView, DiskThresholds, Job, JobKind, PowerAction, RestorePoint, VmView } from "../../../server/src/api-types";
import { usageLevel } from "./disk";
import { bytes, percent } from "./format";

export type Tone = "ok" | "warn" | "bad" | "info" | "idle";
/** `blocked` is for something that's there but can't be done right now, `alert` for something to look at that isn't an update. */
export type Status = { tone: Tone; text: string; blocked?: boolean; alert?: boolean };

/** How far setup is: the host isn't paired, nothing was checked yet, or there was a check. */
export type Checks = "unpaired" | "unchecked" | "checked";

export const checksOf = (o: { dockerUpdatesEnabled: boolean; lastCheck: number | null }): Checks =>
  !o.dockerUpdatesEnabled ? "unpaired" : o.lastCheck === null ? "unchecked" : "checked";

const NOT_CHECKED: Record<Exclude<Checks, "checked">, string> = { unpaired: "Updates not set up", unchecked: "Not checked yet" };

/** What goes through the confirm dialog. */
export type ConfirmRequest =
  | { kind: "update" | "rollback" | "keep"; id: number }
  | { kind: "power"; id: number; action: PowerAction };

/** What a user can ask for. A shrink needs a size and apt needs options, so they have dialogs of their own. The `id` for apt can be a VM's. */
export type ActionRequest = ConfirmRequest | { kind: "shrink"; id: number } | { kind: "apt"; id: number } | { kind: "apt-many" };

export const isActive = (job: Job | null | undefined) => job?.status === "queued" || job?.status === "running";

export const ctName = (ct: Pick<CtView, "id" | "name">) => ct.name || `CT ${ct.id}`;

export const vmName = (vm: Pick<VmView, "id" | "name">) => vm.name || `VM ${vm.id}`;

/** Looks up names for the event list. A deleted CT keeps its ID. */
export const ctNames = (cts: CtView[]) => (id: number) => ctName(cts.find((c) => c.id === id) ?? { id, name: "" });

const DOING_JOB: Record<JobKind, string> = { update: "Updating", rollback: "Rolling back", shrink: "Shrinking disk", apt: "Updating packages" };
const JOB_FAILED: Record<JobKind, string> = { update: "Update failed", rollback: "Rollback failed", shrink: "Shrink failed", apt: "Package update failed" };
/** As it's called in a sentence. */
export const JOB_NAME: Record<JobKind, string> = { update: "update", rollback: "rollback", shrink: "shrink", apt: "package update" };


/** What a job that runs is doing. Null when none does. */
export const jobStatus = (job: Job | null): Status | null => (job && isActive(job) ? { tone: "info", text: DOING_JOB[job.kind] } : null);

/**
 * A job changed the apps after Atlas last looked at them, or the CT booted since. Atlas looks again by itself, so
 * until then what it saw before is out of date: the health from before a rollback or a reboot isn't the health now.
 */
export function recheckPending(ct: CtView): boolean {
  const { job, managed } = ct;
  if (isActive(job)) return false;
  if (managed?.checkedSinceBoot === false && ct.status === "running") return true;
  if (!job || job.finished === null || managed?.checkedAt == null) return false;
  // These changed nothing, so nothing is looked at again.
  if (job.status === "up-to-date" || job.status === "error" || job.status === "listed") return false;
  return job.finished * 1000 > managed.checkedAt;
}

// Also when Proxmox can't say whether the CT runs: what the last check saw still stands, and the words say "at the last check".
const dockerContainers = (ct: CtView) =>
  (ct.status === "running" || ct.status === null) && !recheckPending(ct) ? (ct.managed?.images ?? []) : [];

/** The user rolled the last update back, and the same images are still on offer. */
export const rolledBack = (ct: CtView) => !!ct.job && ct.job.kind !== "shrink" && ct.job.status === "rolled-back" && canOfferUpdate(ct);

/** The names of a running CT's Docker containers that say they're unhealthy. */
export const unhealthy = (ct: CtView): string[] =>
  dockerContainers(ct).filter((i) => i.state === "running" && i.health === "unhealthy").map((i) => i.container);

/** The ones Docker keeps restarting, or gave up on. */
export const crashed = (ct: CtView): string[] =>
  dockerContainers(ct).filter((i) => i.state === "restarting" || i.state === "dead").map((i) => i.container);

/** The ones that aren't running for another reason. That's normal for a one-time setup container, so it's a warning at most. */
export const stoppedApps = (ct: CtView): string[] =>
  dockerContainers(ct).filter((i) => i.state !== "running" && i.state !== "restarting" && i.state !== "dead").map((i) => i.container);

/** What's wrong with the CT's apps, worst first, or null. */
export function appProblem(ct: CtView): { title: string; names: string[]; was: string } | null {
  const down = crashed(ct);
  if (down.length) {
    const dead = dockerContainers(ct).some((i) => i.state === "dead");
    return { title: "App not running", names: down, was: dead ? "not running" : "restarting" };
  }
  const sick = unhealthy(ct);
  if (sick.length) return { title: "App unhealthy", names: sick, was: "unhealthy" };
  // One that exited next to others that run may be a one-time job. When nothing runs, the app is down.
  const all = dockerContainers(ct);
  return all.length && all.every((i) => i.state !== "running") ? { title: "App not running", names: stoppedApps(ct), was: "stopped" } : null;
}

/** A CT marked as critical that's off. */
export const criticalOff = (ct: CtView) => ct.status === "stopped" && !!ct.outageWarning;

export const ROLLED_BACK = "This container was rolled back after its last update. If the image hasn't changed since, the same update may fail again.";

const CRITICAL_OFF: Status = { tone: "bad", text: "Critical and off" };

export const wasAt = (p: { names: string[]; was: string }) => `${p.names.join(", ")} ${p.names.length === 1 ? "was" : "were"} ${p.was} at the last check`;

/** Docker containers whose health check hadn't said anything yet at the last check. They may still fail. */
export const startingApps = (ct: CtView): string[] =>
  dockerContainers(ct).filter((i) => i.state === "running" && i.health === "starting").map((i) => i.container);

/** It runs, and it booted after Atlas last looked at its apps. What that look saw says nothing about them now. */
export const unseenSinceBoot = (ct: CtView) => ct.status === "running" && ct.managed?.checkedSinceBoot === false;

/** A managed CT runs, and the last look found no Docker containers in it. */
const nothingRuns = (ct: CtView) => ct.status === "running" && !!ct.managed && !ct.managed.images.length && !recheckPending(ct);

const stillStarting = (names: string[]) => `${names.join(", ")} ${names.length === 1 ? "was" : "were"} still starting at the last check`;

/** Until there was a check, nobody knows which CTs are in cts.conf, so none is called "Not managed". */
export function ctStatus(ct: CtView, checks: Checks = "checked"): Status {
  const { managed: m, job, restore } = ct;
  const running = jobStatus(job);
  if (running) return running;
  if (restore) {
    if (job?.status === "healthy") {
      // The health check passed back then. What the last check saw counts for more.
      const problem = appProblem(ct);
      if (problem) return { tone: "bad", text: problem.title };
      // Nothing to keep or roll back is as urgent as a critical CT that's off.
      if (criticalOff(ct)) return CRITICAL_OFF;
      // Not "keep" before Atlas has seen the app since it started.
      if (unseenSinceBoot(ct)) return { tone: "info", text: "Checking the app…" };
      if (startingApps(ct).length) return { tone: "info", text: "App starting" };
      if (nothingRuns(ct)) return { tone: "warn", text: "No containers seen", alert: true };
      return { tone: "info", text: "Keep or roll back" };
    }
    if (job?.status === "rollback-failed") return { tone: "bad", text: "Rollback failed" };
    if (job?.status === "failed" || job?.status === "interrupted") return { tone: "bad", text: JOB_FAILED[job.kind] };
    return criticalOff(ct) ? CRITICAL_OFF : { tone: "info", text: "Restore point open" };
  }
  if (criticalOff(ct)) return CRITICAL_OFF;
  if (ct.self && !m) return { tone: "idle", text: "This app" };
  if (checks !== "checked" && !m?.images.length) return { tone: "idle", text: NOT_CHECKED[checks] };
  if (!m) return { tone: "idle", text: "Not managed" };
  if (recheckPending(ct)) return { tone: "info", text: "Checking the app…" };
  const problem = appProblem(ct);
  if (problem) return { tone: "bad", text: problem.title };
  if (m.updates) {
    if (blockedReason(ct)) return { tone: "warn", text: "Update blocked", blocked: true };
    return { tone: "warn", text: m.updates === 1 ? "Update available" : `${m.updates} updates` };
  }
  // What the last check saw says nothing about apps in a CT that's off now.
  if (ct.status === "stopped") return { tone: "idle", text: "App is off" };
  // It's in cts.conf, so an app should run here. Docker may be down, or the app was taken down.
  if (!m.images.length) return { tone: "warn", text: "No containers seen", alert: true };
  const unknown = m.images.filter((i) => i.status === "unknown").length;
  // Not green before its health check has passed.
  if (startingApps(ct).length) return { tone: "info", text: "App starting" };
  if (unknown) return { tone: "warn", text: "Couldn't check", alert: true };
  if (stoppedApps(ct).length) return { tone: "warn", text: "App stopped", alert: true };
  return { tone: "ok", text: "Up to date" };
}

/** Why atlas-ctl's preflight would refuse an update, as far as Atlas can tell. */
export function blockedReason(ct: CtView): string | null {
  const m = ct.managed;
  if (!m) return null;
  if (ct.status !== null && ct.status !== "running") return `The container is ${ct.status}. Start it first.`;
  if (m.freeBytes !== null && m.minFreeGib !== null && m.freeBytes < m.minFreeGib * 1024 ** 3) {
    return `Only ${bytes(m.freeBytes)} free inside the container; an update needs ${m.minFreeGib} GiB. Free up space or make its disk larger in Proxmox, then press Check now.`;
  }
  return null;
}

/**
 * Offer "Update": something is new, no job runs, and no restore point is open. It can still be blocked. Not while
 * Atlas is looking at the apps again: nobody knows then what a restore point would contain.
 */
export function canOfferUpdate(ct: CtView): boolean {
  return !!ct.managed && ct.managed.updates > 0 && !ct.restore && !isActive(ct.job) && !recheckPending(ct);
}

/**
 * Offer "Shrink disk". It needs atlas-ctl, but not a section in cts.conf. Whether
 * the disk can get smaller is something only the plan says.
 */
export function canOfferShrink(ct: CtView, dockerUpdatesEnabled: boolean): boolean {
  return dockerUpdatesEnabled && !ct.self && ct.status !== null && !ct.restore && !isActive(ct.job);
}

/** Offer "Update packages", in a CT or a VM. Whether apt is in it is something only the host can say. */
export function canOfferApt(guest: { status: string | null; job: Job | null; restore?: RestorePoint | null }, dockerUpdatesEnabled: boolean): boolean {
  return dockerUpdatesEnabled && guest.status === "running" && !guest.restore && !isActive(guest.job);
}

export const POWER_LABEL: Record<PowerAction, string> = {
  start: "Start",
  reboot: "Reboot",
  shutdown: "Shut down",
  stop: "Force stop",
};

/** The power actions that make sense in a CT's state. They're locked while a job runs. */
export function powerActions(ct: CtView): PowerAction[] {
  if (ct.self || ct.status === null) return [];
  return ct.status === "running" ? ["reboot", "shutdown", "stop"] : ["start"];
}

/** `text` follows the CT's name. `next` is what the user can do about it. */
export type Decision = {
  restore: RestorePoint;
  tone: Tone;
  text: string;
  next?: string;
  rollback: boolean;
  keepLabel: string;
  /** Nobody knows yet how the app is, so neither button is the obvious one. */
  wait?: boolean;
};

const FIX_OR_ROLL_BACK = "Roll back to return to the restore point, or keep it as it is and fix it yourself.";

/** An open restore point the user has to decide about. */
export function decision(ct: CtView): Decision | null {
  const { restore, job } = ct;
  if (!restore || isActive(job)) return null;
  const shrink = job?.kind === "shrink";
  switch (job?.status) {
    case "healthy": {
      const problem = appProblem(ct);
      const what = shrink ? "smaller disk" : "update";
      if (criticalOff(ct)) {
        return {
          restore,
          tone: "bad",
          text: "is marked as critical, and it's off.",
          next: `Start it and try the app, then keep the ${what} or roll back.`,
          rollback: true,
          keepLabel: shrink ? "Keep smaller disk" : "Keep update",
        };
      }
      if (shrink && problem) {
        return {
          restore,
          tone: "bad",
          text: `has a smaller disk, but ${wasAt(problem)}.`,
          next: "Roll back, or look at the app's logs first.",
          rollback: true,
          keepLabel: "Keep smaller disk",
        };
      }
      // It restarted since, or its health check hadn't answered. Keeping deletes the only way back, so that waits.
      const starting = startingApps(ct);
      if (!problem && (unseenSinceBoot(ct) || starting.length)) {
        const done = shrink ? "has a smaller disk" : "was updated";
        return {
          restore,
          tone: "info",
          text: unseenSinceBoot(ct) ? `${done} and has started again since. Atlas is checking how its app is now.` : `${done}, and ${stillStarting(starting)}.`,
          next: `Wait for that and try the app before you keep the ${what}. Keeping it deletes the restore point. ${
            unseenSinceBoot(ct) ? "If this stays for more than a few minutes, press Check now." : "Press Check now to see how it is."
          }`,
          rollback: true,
          keepLabel: shrink ? "Keep smaller disk" : "Keep update",
          wait: true,
        };
      }
      if (!problem && nothingRuns(ct)) {
        return {
          restore,
          tone: "warn",
          text: `${shrink ? "has a smaller disk" : "was updated"}, but the last check found no Docker containers in it.`,
          next: `Its app is probably down. Roll back, or start the app and press Check now before you keep the ${what}.`,
          rollback: true,
          keepLabel: shrink ? "Keep smaller disk" : "Keep update",
          wait: true,
        };
      }
      if (shrink) {
        // atlas-ctl leaves a CT off that was off before.
        const off = ct.status === "stopped";
        return {
          restore,
          tone: "info",
          text: off ? "has a smaller disk, and it's off." : "has a smaller disk and runs.",
          next: `${off ? "Start it and try the app" : "Try the app"}, then keep the smaller disk or roll back. Keeping it deletes the backup.`,
          rollback: true,
          keepLabel: "Keep smaller disk",
        };
      }
      if (problem) {
        return {
          restore,
          tone: "bad",
          text: `passed its health check after the update, but ${wasAt(problem)}.`,
          next: "Roll back, or look at the app's logs first.",
          rollback: true,
          keepLabel: "Keep update",
        };
      }
      const exited = stoppedApps(ct);
      return {
        restore,
        tone: "info",
        text: "was updated and passed its health check.",
        next: `${exited.length ? `${exited.join(", ")} had stopped at the last check. That's fine if it only runs once. ` : ""}${
          ct.status === "stopped" ? "Start it and try the app" : "Try the app"
        }, then keep the update or roll back. Keeping it deletes the restore point.`,
        rollback: true,
        keepLabel: "Keep update",
      };
    }
    case "rolled-back":
      return {
        restore,
        tone: "warn",
        text: "was rolled back, but its restore point couldn't be deleted.",
        rollback: false,
        keepLabel: "Delete restore point",
      };
    case "rollback-failed":
      return {
        restore,
        tone: "bad",
        text: "couldn't be rolled back.",
        next: "Press Roll back to try again. Keep the restore point until the app works: it may be the only copy.",
        rollback: true,
        // Not "Keep as it is": the restore point may be all that's left of the container.
        keepLabel: "Delete restore point",
      };
    case "failed":
    case "interrupted":
      return {
        restore,
        tone: "bad",
        text:
          job.status === "interrupted"
            ? `had its ${JOB_NAME[job.kind]} interrupted.`
            : shrink
              ? "didn't come back cleanly on the smaller disk."
              : "didn't update cleanly.",
        next: FIX_OR_ROLL_BACK,
        rollback: true,
        keepLabel: "Keep as it is",
      };
    default:
      return { restore, tone: "info", text: "has an open restore point.", rollback: true, keepLabel: "Keep as it is" };
  }
}

/**
 * One title and one sentence on the state of a CT, for its panel and the Updates page.
 */
export function ctSummary(ct: CtView, checks: Checks): { tone: Tone; title: string; text: string } {
  const m = ct.managed;
  const { tone, text: title } = ctStatus(ct, checks);
  if (isActive(ct.job)) {
    const what = ct.job!.kind;
    // A shrink and a rollback from a backup restore the whole container, and it's off all that time.
    const down =
      what === "shrink"
        ? "The container is off while it's backed up and restored. That takes minutes, and longer for a full disk."
        : what === "rollback" && ct.restore?.kind === "vzdump"
          ? "The container stays down while the backup is restored, which can take minutes."
          : what === "apt"
            ? "Services may restart when their packages are upgraded."
            : "The app may be down for a moment.";
    return {
      tone,
      title,
      text: `You can close this page. The ${JOB_NAME[what]} keeps running on your Proxmox host. ${
        ct.self ? `Atlas ${what === "apt" ? "may restart" : "restarts"} during it, and this page reconnects by itself.` : down
      }`,
    };
  }
  const d = decision(ct);
  if (d) {
    const why = d.tone === "bad" && ct.job?.status !== "healthy" && ct.job?.message ? ` ${jobWhy(ct.job.message)}` : "";
    return { tone: d.tone, title, text: `${ctName(ct)} ${d.text}${why}${d.next ? ` ${d.next}` : ""}` };
  }
  if (criticalOff(ct)) {
    return { tone, title, text: `${ctName(ct)} is marked as critical, and it's off. Start it, or other services may not work.` };
  }
  if (recheckPending(ct) && m) {
    return {
      tone,
      title,
      text: `${
        m.checkedSinceBoot === false ? "It started after the last check" : ct.job?.kind === "rollback" ? "Rolled back" : "The job is done"
      }. Atlas is checking how the app is now. If this stays for more than a few minutes, press Check now.${
        m.updates > 0 && !ct.restore ? " The update found earlier is offered again after that." : ""
      }`,
    };
  }
  const problem = appProblem(ct);
  if (problem && m) {
    const blocked = blockedReason(ct);
    const more = !canOfferUpdate(ct) ? "" : blocked ? ` A newer image is available, but its update is blocked. ${blocked}` : " A newer image is available.";
    return {
      tone,
      title,
      text: `${wasAt(problem)}. Look at the app's logs, or reboot the container, then press Check now.${more}`,
    };
  }
  if (canOfferUpdate(ct)) {
    const restore = m?.restoreMethod === "vzdump" ? "a full backup" : m?.restoreMethod === "snapshot" ? "a snapshot" : "a restore point";
    const off = stoppedApps(ct);
    const unknown = m?.images.filter((i) => i.status === "unknown").length ?? 0;
    const starting = startingApps(ct);
    const also = `${starting.length ? ` ${stillStarting(starting)}.` : ""}${off.length ? ` ${off.join(", ")} had stopped at the last check.` : ""}${
      unknown ? ` ${unknown} image${unknown === 1 ? "" : "s"} couldn't be checked.` : ""
    }`;
    return {
      tone,
      title,
      text: `${blockedReason(ct) ?? `Atlas takes ${restore} first, so you can roll back.${ct.self ? " It restarts during the update." : ""}`}${also}${
        rolledBack(ct) ? ` ${ROLLED_BACK}` : ""
      }`,
    };
  }
  if (ct.self && !m) {
    return { tone, title, text: "Atlas runs here. It can update itself once this container is in /etc/atlas/cts.conf on the Proxmox host." };
  }
  if (checks !== "checked" && !m?.images.length) {
    const text =
      checks === "unpaired"
        ? "Press Enable updates to connect Atlas to your Proxmox host."
        : "Press Check now to see which containers Atlas manages.";
    return { tone, title, text };
  }
  if (!m) {
    return { tone, title, text: "Atlas doesn't update this container, because it isn't in /etc/atlas/cts.conf. Status and power still work." };
  }
  if (ct.status === "stopped") return { tone, title, text: `${ctName(ct)} is off, so its apps are off too. Start it to bring them back.` };
  if (!m.images.length) {
    return {
      tone,
      title,
      text: "The last check found no Docker containers in it, so its app is probably down. See if Docker runs and the app is started, then press Check now.",
    };
  }
  const starting = startingApps(ct);
  if (starting.length) return { tone, title, text: `${stillStarting(starting)}, so nobody knows yet whether it's healthy. Press Check now to see how it is.` };
  const unknown = m.images.filter((i) => i.status === "unknown").length;
  if (unknown) return { tone, title, text: `${unknown} of ${m.images.length} images couldn't be checked. The image list says why. Press Check now to try again.` };
  const off = stoppedApps(ct);
  if (off.length) {
    return {
      tone,
      title,
      text: `${off.join(", ")} had stopped at the last check, while the others ran. That's fine if it only runs once. If not, look at its logs. No newer images were found.`,
    };
  }
  const n = m.images.length;
  const ran = `Its Docker container${n === 1 ? " was" : "s were all"} running`;
  // A pinned image is never compared with its registry.
  const pinned = m.images.filter((i) => i.status === "pinned").length;
  if (pinned === n) return { tone, title, text: `${ran} at the last check. ${n === 1 ? "Its image is" : "Its images are"} pinned, so Atlas doesn't look for newer ones.` };
  return {
    tone,
    title,
    text: `${ran}, and no newer images were found at the last check.${
      pinned ? ` ${pinned} pinned image${pinned === 1 ? " isn't" : "s aren't"} checked for updates.` : ""
    }`,
  };
}

const DAY_MS = 24 * 3600_000;
/** A day, and an hour for the daily check to come round: it's looked for every 15 minutes, and takes a while. */
const STALE_MS = DAY_MS + 3600_000;

/** A check this old says little about how the apps are now. */
export const isStale = (lastCheck: number, now: number) => now - lastCheck > STALE_MS;

/**
 * What to say about a job that failed and left nothing to decide: it stopped before any change, or it was
 * undone. Null for any other job, and for one that ended more than a day before `now`.
 */
export function undoneJob(ct: Pick<CtView, "id" | "name" | "job"> & Partial<Pick<CtView, "restore">>, now: number, name = ctName(ct)): string | null {
  const { job } = ct;
  if (!job || job.kind === "rollback" || ct.restore || job.finished === null || now - job.finished * 1000 > DAY_MS) return null;
  const why = job.message ? ` ${jobWhy(job.message)}` : "";
  // Nothing undoes a package upgrade, so one that failed halfway needs someone to look at it.
  if (job.kind === "apt") {
    if (job.status === "error") return `Package update of ${name} stopped.${why}`;
    return job.status === "failed" || job.status === "interrupted" ? `Package update of ${name} ${job.status === "failed" ? "failed" : "was interrupted"}.${why} Its log says more.` : null;
  }
  const what = `${job.kind === "shrink" ? "Shrink" : "Update"} of ${name}`;
  if (job.status === "rolled-back") return `${what} failed and was rolled back.${why}`;
  if (job.status === "error") return `${what} stopped before any change.${why}`;
  return null;
}

/** atlas-ctl's messages start in lower case and have no full stop. */
export const sentence = (text: string) => (text ? `${text[0]!.toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}` : "");

/** What atlas-ctl says went wrong, without what the step list and the restore point line already say. */
export const withoutKept = (message: string) => message.replace(/;\s*restore point kept(?:,\s*prune skipped)?\.?$/, "");
export const jobWhy = (message: string) => sentence(withoutKept(message));

/**
 * What someone should look at: an update or a decision, an app that's unhealthy or not running, a critical CT
 * that's off, or a disk that's almost full. Not a job that runs, which needs nobody.
 */
export const needsAttention = (ct: CtView, limits: DiskThresholds) =>
  diskAlmostFull(ct, limits) ||
  // While a job runs, what the last check saw is about the app from before it.
  (!isActive(ct.job) && (canOfferUpdate(ct) || decision(ct) !== null || appProblem(ct) !== null || criticalOff(ct) || noContainersSeen(ct)));

/** A managed CT that runs, where the last check found no Docker containers. Its app is probably down. */
export const noContainersSeen = (ct: CtView) => !isActive(ct.job) && ctStatus(ct).text === "No containers seen";

/** Atlas is looking at its apps again, or their health check hadn't answered. Nobody knows yet whether they're fine. */
export const stillChecking = (ct: CtView) =>
  !isActive(ct.job) && (ct.restore ? decision(ct)?.wait === true : recheckPending(ct) || startingApps(ct).length > 0);

/** An update that was found before Atlas started looking at the app again. It's offered again after that look. */
export const updateOnHold = (ct: CtView) => !!ct.managed && ct.managed.updates > 0 && !ct.restore && recheckPending(ct);

/** How full the root disk of a running CT is, when that's worth a warning. */
export const diskLevel = (ct: CtView, limits: DiskThresholds) => (ct.status === "running" ? usageLevel(percent(ct.disk, ct.maxdisk), limits) : null);

export const diskAlmostFull = (ct: CtView, limits: DiskThresholds) => diskLevel(ct, limits) === "critical";

/** Apps that are amber without needing anyone: an image nobody could check, or one container that exited. */
export const hasNote = (ct: CtView) => !isActive(ct.job) && ctStatus(ct).alert === true && ctStatus(ct).tone === "warn";

/**
 * How soon a CT that needs attention needs it: what's broken, then an almost full disk, then a decision or a
 * job, then an update.
 */
export function attentionRank(ct: CtView, limits: DiskThresholds): number {
  if (isBroken(ct)) return 0;
  if (diskAlmostFull(ct, limits)) return 1;
  const { tone } = ctStatus(ct);
  return tone === "info" ? 2 : tone === "warn" ? 3 : 4;
}

/** A problem, as opposed to something to review when there's time. */
export const isProblem = (ct: CtView, limits: DiskThresholds) => attentionRank(ct, limits) < 2;

/** Something is broken, and not just waiting: what the red line above every page names. */
export const isBroken = (ct: CtView) => !isActive(ct.job) && ctStatus(ct).tone === "bad";

/** Something to decide or update, or a job that runs. The Updates page and the number in the menu. */
export const needsAction = (ct: CtView) => canOfferUpdate(ct) || updateOnHold(ct) || decision(ct) !== null || isActive(ct.job);

/** What the Updates page lists: CTs with something to do, and CTs a registry didn't answer for. */
export function updateLists(cts: CtView[]) {
  // What failed comes first, then what runs or waits for a decision, then the updates. Each in ID order.
  const rank = (ct: CtView) => {
    const { tone } = ctStatus(ct);
    return tone === "bad" ? 0 : tone === "info" ? 1 : 2;
  };
  const pending = cts.filter(needsAction).sort((a, b) => rank(a) - rank(b));
  const unchecked = cts.filter((c) => !pending.includes(c) && !recheckPending(c) && c.managed?.images.some((i) => i.status === "unknown"));
  return { pending, unchecked };
}

/** The job that restarts Atlas itself, if one runs. The API goes away for a while then. */
export const selfJob = (cts: CtView[]): { id: number; job: Job } | null => {
  const ct = cts.find((c) => c.self);
  return ct?.job && isActive(ct.job) ? { id: ct.id, job: ct.job } : null;
};
