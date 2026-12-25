// What the UI says about a CT, and what it lets the user do.
import type { CtView, Job, PowerAction, RestorePoint } from "../../../server/src/api-types";
import { bytes } from "./format";

export type Tone = "ok" | "warn" | "bad" | "info" | "idle";
export type Status = { tone: Tone; text: string };

/** What a user can ask for. Always goes through the confirm dialog. */
export type ActionRequest =
  | { kind: "update" | "rollback" | "keep"; id: number }
  | { kind: "power"; id: number; action: PowerAction };

export const isActive = (job: Job | null | undefined) => job?.status === "queued" || job?.status === "running";

export const ctName = (ct: Pick<CtView, "id" | "name">) => ct.name || `CT ${ct.id}`;

/** Looks up names for the event list. A deleted CT keeps its ID. */
export const ctNames = (cts: CtView[]) => (id: number) => ctName(cts.find((c) => c.id === id) ?? { id, name: "" });

export function ctStatus(ct: CtView): Status {
  if (ct.self) return { tone: "idle", text: "This app" };
  const m = ct.managed;
  if (!m) return { tone: "idle", text: "Not managed" };
  if (isActive(m.job)) return { tone: "info", text: m.job?.kind === "rollback" ? "Rolling back" : "Updating" };
  if (m.restore) {
    if (m.job?.status === "healthy") return { tone: "info", text: "Keep or roll back" };
    if (m.job?.status === "rollback-failed") return { tone: "bad", text: "Rollback failed" };
    if (m.job?.status === "failed" || m.job?.status === "interrupted") return { tone: "bad", text: "Update failed" };
    return { tone: "info", text: "Restore point open" };
  }
  if (m.updates) {
    if (blockedReason(ct)) return { tone: "warn", text: "Update blocked" };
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

/** Offer "Update": something is new, no job runs, and no restore point is open. */
export function canOfferUpdate(ct: CtView): boolean {
  const m = ct.managed;
  return !!m && m.updates > 0 && !m.restore && !isActive(m.job);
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
  const m = ct.managed;
  if (!m?.restore || isActive(m.job)) return null;
  const { restore, job } = m;
  switch (job?.status) {
    case "healthy":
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
        text: job.status === "failed" ? "didn't update cleanly." : "had its update interrupted.",
        rollback: true,
        keepLabel: "Keep as it is",
      };
    default:
      return { restore, tone: "info", text: "has an open restore point.", rollback: true, keepLabel: "Keep as it is" };
  }
}

/**
 * One title and one sentence on the state of a CT, for the top of its page.
 * `lastCheck` is null until the first Check now.
 */
export function ctSummary(ct: CtView, lastCheck: number | null): { tone: Tone; title: string; text: string } {
  const m = ct.managed;
  // What the pill would say if this were any other CT, since Atlas's own can have an update too.
  const { tone, text: title } = ctStatus({ ...ct, self: false });
  if (isActive(m?.job)) return { tone, title, text: "Power is locked until this finishes." };
  const d = decision(ct);
  if (d) {
    const why = d.tone === "bad" && m?.job?.message ? ` ${sentence(m.job.message)}` : "";
    return { tone: d.tone, title, text: `${ctName(ct)} ${d.text}${why}` };
  }
  if (canOfferUpdate(ct)) {
    const restore = m?.restoreMethod === "vzdump" ? "a full backup" : m?.restoreMethod === "snapshot" ? "a snapshot" : "a restore point";
    return { tone, title, text: blockedReason(ct) ?? `Atlas takes ${restore} first, so you can roll back.` };
  }
  if (ct.self) {
    return { tone: "idle", title: "This app", text: "Atlas runs here, so it can't power off or update this container itself. Use the Proxmox UI." };
  }
  if (lastCheck === null && !m?.images.length) {
    return { tone: "idle", title: "Not checked yet", text: "Press Check now to see which containers Atlas manages." };
  }
  if (!m) {
    return { tone, title, text: "Atlas doesn't update this container, because it isn't in /etc/atlas/cts.conf. Status and power still work." };
  }
  if (!m.images.length) return { tone, title, text: "The last check found no Docker containers in it." };
  const unknown = m.images.filter((i) => i.status === "unknown").length;
  if (unknown) return { tone, title, text: `${unknown} of ${m.images.length} images couldn't be checked. The image list says why.` };
  return { tone, title, text: "No newer images were found at the last check." };
}

/** atlas-ctl's messages start in lower case and have no full stop. */
const sentence = (text: string) => `${text[0]?.toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;

/** What the Updates page lists: CTs with something to do, and CTs a registry didn't answer for. */
export function updateLists(cts: CtView[]) {
  const pending = cts.filter((c) => canOfferUpdate(c) || decision(c) || isActive(c.managed?.job));
  const unchecked = cts.filter((c) => !pending.includes(c) && c.managed?.images.some((i) => i.status === "unknown"));
  return { pending, unchecked };
}

/** Where a CT belongs in a list, in the order the groups are shown. */
export const CT_GROUPS = [
  { id: "attention", label: "Needs you" },
  { id: "updates", label: "Updates ready" },
  { id: "running", label: "Running" },
  { id: "off", label: "Off" },
  { id: "unknown", label: "State unknown" },
] as const;

export type CtGroup = (typeof CT_GROUPS)[number]["id"];

export function ctGroup(ct: CtView): CtGroup {
  const job = ct.managed?.job;
  // A running job stays in one group, although its restore point appears halfway.
  if (isActive(job)) return job?.kind === "rollback" ? "attention" : "updates";
  if (decision(ct)) return "attention";
  // One that is off on purpose doesn't need anyone, also when it has updates.
  if (ct.status !== null && ct.status !== "running") return "off";
  if (canOfferUpdate(ct)) return blockedReason(ct) ? "attention" : "updates";
  // Proxmox couldn't be read, so don't claim that it runs.
  return ct.status === null ? "unknown" : "running";
}

/** The groups that have CTs. The CTs keep the order they came in. */
export function groupCts(cts: CtView[]) {
  return CT_GROUPS.map((g) => ({ ...g, cts: cts.filter((c) => ctGroup(c) === g.id) })).filter((g) => g.cts.length > 0);
}
