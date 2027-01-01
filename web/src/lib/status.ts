// What the UI says about a CT, and what it lets the user do.
import type { CtView, DiskThresholds, Job, JobKind, PowerAction, RestorePoint } from "../../../server/src/api-types";
import { usageLevel } from "./disk";
import { bytes, percent } from "./format";

export type Tone = "ok" | "warn" | "bad" | "info" | "idle";
/** `blocked` is for something that's there but can't be done right now. */
export type Status = { tone: Tone; text: string; blocked?: boolean };

/** How far setup is: the host isn't paired, nothing was checked yet, or there was a check. */
export type Checks = "unpaired" | "unchecked" | "checked";

export const checksOf = (o: { dockerUpdatesEnabled: boolean; lastCheck: number | null }): Checks =>
  !o.dockerUpdatesEnabled ? "unpaired" : o.lastCheck === null ? "unchecked" : "checked";

const NOT_CHECKED: Record<Exclude<Checks, "checked">, string> = { unpaired: "Updates not set up", unchecked: "Not checked yet" };

/** What goes through the confirm dialog. */
export type ConfirmRequest =
  | { kind: "update" | "rollback" | "keep"; id: number }
  | { kind: "power"; id: number; action: PowerAction };

/** What a user can ask for. A shrink needs a size, so it has a dialog of its own. */
export type ActionRequest = ConfirmRequest | { kind: "shrink"; id: number };

export const isActive = (job: Job | null | undefined) => job?.status === "queued" || job?.status === "running";

export const ctName = (ct: Pick<CtView, "id" | "name">) => ct.name || `CT ${ct.id}`;

/** Looks up names for the event list. A deleted CT keeps its ID. */
export const ctNames = (cts: CtView[]) => (id: number) => ctName(cts.find((c) => c.id === id) ?? { id, name: "" });

const DOING_JOB: Record<JobKind, string> = { update: "Updating", rollback: "Rolling back", shrink: "Shrinking disk" };
const JOB_FAILED: Record<JobKind, string> = { update: "Update failed", rollback: "Rollback failed", shrink: "Shrink failed" };

/** The names of a running CT's Docker containers that say they're unhealthy. One that exited says nothing. */
export const unhealthy = (ct: CtView): string[] =>
  ct.status === "running"
    ? (ct.managed?.images ?? []).filter((i) => i.state === "running" && i.health === "unhealthy").map((i) => i.container)
    : [];

/** Until there was a check, nobody knows which CTs are in cts.conf, so none is called "Not managed". */
export function ctStatus(ct: CtView, checks: Checks = "checked"): Status {
  const { managed: m, job, restore } = ct;
  if (job && isActive(job)) return { tone: "info", text: DOING_JOB[job.kind] };
  if (restore) {
    if (job?.status === "healthy") return { tone: "info", text: "Keep or roll back" };
    if (job?.status === "rollback-failed") return { tone: "bad", text: "Rollback failed" };
    if (job?.status === "failed" || job?.status === "interrupted") return { tone: "bad", text: JOB_FAILED[job.kind] };
    return { tone: "info", text: "Restore point open" };
  }
  if (ct.self && !m) return { tone: "idle", text: "This app" };
  if (checks !== "checked" && !m?.images.length) return { tone: "idle", text: NOT_CHECKED[checks] };
  if (!m) return { tone: "idle", text: "Not managed" };
  if (unhealthy(ct).length) return { tone: "bad", text: "App unhealthy" };
  if (m.updates) {
    if (blockedReason(ct)) return { tone: "warn", text: "Update blocked", blocked: true };
    return { tone: "warn", text: m.updates === 1 ? "Update available" : `${m.updates} updates` };
  }
  if (!m.images.length) return { tone: "idle", text: "No containers seen" };
  const unknown = m.images.filter((i) => i.status === "unknown").length;
  if (unknown) return { tone: "idle", text: "Couldn't check" };
  return { tone: "ok", text: "Up to date" };
}

/** Why atlas-ctl's preflight would refuse an update, as far as Atlas can tell. */
export function blockedReason(ct: CtView): string | null {
  const m = ct.managed;
  if (!m) return null;
  if (ct.status !== null && ct.status !== "running") return `The container is ${ct.status}. Start it first.`;
  if (m.freeBytes !== null && m.minFreeGib !== null && m.freeBytes < m.minFreeGib * 1024 ** 3) {
    return `Only ${bytes(m.freeBytes)} free inside the container; an update needs ${m.minFreeGib} GiB.`;
  }
  return null;
}

/** Offer "Update": something is new, no job runs, and no restore point is open. It can still be blocked. */
export function canOfferUpdate(ct: CtView): boolean {
  return !!ct.managed && ct.managed.updates > 0 && !ct.restore && !isActive(ct.job);
}

/**
 * Offer "Shrink disk". It needs atlas-ctl, but not a section in cts.conf. Whether
 * the disk can get smaller is something only the plan says.
 */
export function canOfferShrink(ct: CtView, dockerUpdatesEnabled: boolean): boolean {
  return dockerUpdatesEnabled && !ct.self && ct.status !== null && !ct.restore && !isActive(ct.job);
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

export type Decision = { restore: RestorePoint; tone: Tone; text: string; rollback: boolean; keepLabel: string };

/** An open restore point the user has to decide about. */
export function decision(ct: CtView): Decision | null {
  const { restore, job } = ct;
  if (!restore || isActive(job)) return null;
  const shrink = job?.kind === "shrink";
  switch (job?.status) {
    case "healthy":
      if (shrink) {
        // atlas-ctl leaves a CT off that was off before.
        const text = ct.status === "stopped" ? "has a smaller disk. Start it to see if it works." : "has a smaller disk and runs.";
        return { restore, tone: "info", text, rollback: true, keepLabel: "Keep smaller disk" };
      }
      return { restore, tone: "info", text: "was updated and is healthy.", rollback: true, keepLabel: "Keep update" };
    case "rolled-back":
      return {
        restore,
        tone: "warn",
        text: "was rolled back, but its restore point couldn't be deleted.",
        rollback: false,
        keepLabel: "Delete restore point",
      };
    case "rollback-failed":
      return { restore, tone: "bad", text: "couldn't be rolled back.", rollback: true, keepLabel: "Keep as it is" };
    case "failed":
    case "interrupted":
      return {
        restore,
        tone: "bad",
        text:
          job.status === "interrupted"
            ? `had its ${job.kind} interrupted.`
            : shrink
              ? "didn't come back cleanly on the smaller disk."
              : "didn't update cleanly.",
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
  if (isActive(ct.job)) return { tone, title, text: "Power is locked until this finishes." };
  const d = decision(ct);
  if (d) {
    const why = d.tone === "bad" && ct.job?.message ? ` ${sentence(ct.job.message)}` : "";
    return { tone: d.tone, title, text: `${ctName(ct)} ${d.text}${why}` };
  }
  const sick = unhealthy(ct);
  if (sick.length && m) {
    const blocked = blockedReason(ct);
    const more = !canOfferUpdate(ct) ? "" : blocked ? ` A newer image is available, but its update is blocked. ${blocked}` : " A newer image is available.";
    return {
      tone,
      title,
      text: `${sick.join(", ")} ${sick.length === 1 ? "was" : "were"} unhealthy at the last check. Look at the app's logs, or reboot the container, then press Check now.${more}`,
    };
  }
  if (canOfferUpdate(ct)) {
    const restore = m?.restoreMethod === "vzdump" ? "a full backup" : m?.restoreMethod === "snapshot" ? "a snapshot" : "a restore point";
    return { tone, title, text: blockedReason(ct) ?? `Atlas takes ${restore} first, so you can roll back.${ct.self ? " It restarts during the update." : ""}` };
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
  if (!m.images.length) return { tone, title, text: "The last check found no Docker containers in it." };
  const unknown = m.images.filter((i) => i.status === "unknown").length;
  if (unknown) return { tone, title, text: `${unknown} of ${m.images.length} images couldn't be checked. The image list says why.` };
  return { tone, title, text: "No newer images were found at the last check." };
}

const DAY_MS = 24 * 3600_000;

/**
 * What to say about a job that failed and left nothing to decide: it stopped before any change, or it was
 * undone. Null for any other job, and for one that ended more than a day before `now`.
 */
export function undoneJob(ct: CtView, now: number): string | null {
  const { job } = ct;
  if (!job || job.kind === "rollback" || ct.restore || job.finished === null || now - job.finished * 1000 > DAY_MS) return null;
  const what = `${job.kind === "shrink" ? "Shrink" : "Update"} of ${ctName(ct)}`;
  const why = job.message ? ` ${sentence(job.message)}` : "";
  if (job.status === "rolled-back") return `${what} failed and was rolled back.${why}`;
  if (job.status === "error") return `${what} stopped before any change.${why}`;
  return null;
}

/** atlas-ctl's messages start in lower case and have no full stop. */
export const sentence = (text: string) => (text ? `${text[0]!.toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}` : "");

/**
 * What someone should look at: an update or a decision, an app that's unhealthy, or a disk that's almost full.
 * Not a job that runs, which needs nobody.
 */
export const needsAttention = (ct: CtView, limits: DiskThresholds) =>
  canOfferUpdate(ct) ||
  decision(ct) !== null ||
  unhealthy(ct).length > 0 ||
  (ct.status === "running" && usageLevel(percent(ct.disk, ct.maxdisk), limits) === "critical");

/** Something to decide or update, or a job that runs. The Updates page and the number in the menu. */
export const needsAction = (ct: CtView) => canOfferUpdate(ct) || decision(ct) !== null || isActive(ct.job);

/** What the Updates page lists: CTs with something to do, and CTs a registry didn't answer for. */
export function updateLists(cts: CtView[]) {
  // What failed comes first, then what runs or waits for a decision, then the updates. Each in ID order.
  const rank = (ct: CtView) => {
    const { tone } = ctStatus(ct);
    return tone === "bad" ? 0 : tone === "info" ? 1 : 2;
  };
  const pending = cts.filter(needsAction).sort((a, b) => rank(a) - rank(b));
  const unchecked = cts.filter((c) => !pending.includes(c) && c.managed?.images.some((i) => i.status === "unknown"));
  return { pending, unchecked };
}

/** The job that restarts Atlas itself, if one runs. The API goes away for a while then. */
export const selfJob = (cts: CtView[]): { id: number; job: Job } | null => {
  const ct = cts.find((c) => c.self);
  return ct?.job && isActive(ct.job) ? { id: ct.id, job: ct.job } : null;
};
