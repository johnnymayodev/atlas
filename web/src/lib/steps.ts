// Turns an atlas-ctl job log into the steps shown in the UI. Only lines that
// atlas-ctl itself writes ("[2026-12-21 10:00:00] …") count, not the output of
// docker or pct. The wording comes from job_update, job_shrink, job_rollback
// and job_apt in host/atlas-ctl.
import type { Job, JobKind } from "../../../server/src/api-types";

export type StepState = "done" | "running" | "failed" | "waiting" | "skipped";
export type Step = { name: string; state: StepState };

const UPDATE: [name: string, marker: RegExp][] = [
  ["Preflight", /^update CT /],
  ["Restore point", /^(stopping the stack|taking snapshot|CT \d+ has bind mounts)/],
  ["Pull images", /^pulling images/],
  ["Recreate containers", /^recreating containers/],
  ["Health check", /^waiting up to /],
  ["Remove old images", /^removing dangling images/],
];

/** A CT that was off stays off, and only one in cts.conf gets a health check. */
const MAYBE = true;
const SHRINK: [name: string, marker: RegExp, maybe?: boolean][] = [
  ["Preflight", /^shrink CT /],
  ["Shut down", /^shutting down CT /, MAYBE],
  ["Back up", /^backing up CT /],
  ["Check backup", /^checking the backup/],
  ["Restore onto smaller disk", /^restoring CT \d+ onto /],
  ["Start", /^starting CT \d+$/, MAYBE],
  ["Health check", /^waiting up to /, MAYBE],
];

const ROLLBACK: [name: string, marker: RegExp][] = [
  ["Restore container", /^(rolling CT \d+ back|restoring CT \d+ from) /],
  ["Delete restore point", /^removed restore point /],
];

const APT: [name: string, marker: RegExp][] = [
  ["Preflight", /^apt (update|upgrade|update and upgrade) in \d+/],
  ["Update package lists", /^updating the package lists/],
  ["Upgrade packages", /^upgrading /],
];
/** The step that only an update or only an upgrade doesn't have, by the first line of its log. */
const NOT_ASKED: [step: string, marker: RegExp][] = [
  ["Upgrade packages", /^apt update in /],
  ["Update package lists", /^apt upgrade in /],
];

const STEPS: Record<JobKind, typeof SHRINK> = { update: UPDATE, shrink: SHRINK, rollback: ROLLBACK, apt: APT };

/** What a failed update with auto_rollback, or a failed shrink, goes on with. */
const ROLLED_BACK = "Roll back";

const LINE = /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\] (.*)$/;

export function jobSteps(job: Pick<Job, "kind" | "status">, log: string): Step[] {
  const first = log.split("\n", 1).map((l) => LINE.exec(l)?.[1] ?? "")[0]!;
  const without = job.kind === "apt" ? NOT_ASKED.find(([, marker]) => marker.test(first))?.[0] : undefined;
  const defs = STEPS[job.kind].filter(([name]) => name !== without);
  const seen = new Set<number>();
  let at = 0;
  let undoing = false;
  for (const line of log.split("\n")) {
    const text = LINE.exec(line)?.[1];
    if (text === undefined) continue;
    if (job.kind !== "rollback" && ROLLBACK[0]![1].test(text)) undoing = true;
    defs.forEach(([, marker], i) => {
      if (!marker.test(text)) return;
      seen.add(i);
      if (i > at) at = i;
    });
  }
  // Without its first line the log isn't all there, so a missing step says nothing.
  const left = (i: number) => defs[i]![2] === MAYBE && seen.has(0) && !seen.has(i);
  const step = (name: string, i: number, status: string) => {
    const state = stateOf(i, at, status);
    return { name, state: state === "done" && left(i) ? ("skipped" as const) : state };
  };
  if (undoing) {
    const state = job.status === "running" ? "running" : job.status === "rolled-back" ? "done" : "failed";
    return [...defs.map(([name], i) => step(name, i, "failed")), { name: ROLLED_BACK, state }];
  }
  return defs.map(([name], i) => step(name, i, job.status));
}

function stateOf(i: number, at: number, status: string): StepState {
  if (["healthy", "rolled-back", "listed", "upgraded"].includes(status)) return "done";
  if (status === "up-to-date") return i <= at ? "done" : "skipped";
  if (i < at) return "done";
  if (status === "queued") return "waiting";
  if (status === "running") return i === at ? "running" : "waiting";
  return i === at ? "failed" : "skipped";
}
