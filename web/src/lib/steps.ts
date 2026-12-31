// Turns an atlas-ctl job log into the steps shown in the UI. Only lines that
// atlas-ctl itself writes ("[2026-12-21 10:00:00] …") count, not the output of
// docker or pct. The wording comes from job_update and job_rollback in
// host/atlas-ctl.
import type { Job } from "../../../server/src/api-types";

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

const ROLLBACK: [name: string, marker: RegExp][] = [
  ["Restore container", /^(rolling CT|restoring CT) /],
  ["Delete restore point", /^removed restore point /],
];

/** An update with auto_rollback that failed goes on with the steps of a rollback. */
const ROLLED_BACK = "Roll back";

const LINE = /^\[\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\] (.*)$/;

export function jobSteps(job: Pick<Job, "kind" | "status">, log: string): Step[] {
  const defs = job.kind === "rollback" ? ROLLBACK : UPDATE;
  let at = 0;
  let undoing = false;
  for (const line of log.split("\n")) {
    const text = LINE.exec(line)?.[1];
    if (text === undefined) continue;
    if (job.kind === "update" && ROLLBACK[0]![1].test(text)) undoing = true;
    defs.forEach(([, marker], i) => {
      if (i > at && marker.test(text)) at = i;
    });
  }
  if (undoing) {
    const state = job.status === "running" ? "running" : job.status === "rolled-back" ? "done" : "failed";
    return [...defs.map(([name], i) => ({ name, state: stateOf(i, at, "failed") })), { name: ROLLED_BACK, state }];
  }
  return defs.map(([name], i) => ({ name, state: stateOf(i, at, job.status) }));
}

function stateOf(i: number, at: number, status: string): StepState {
  if (status === "healthy" || status === "rolled-back") return "done";
  if (status === "up-to-date") return i <= at ? "done" : "skipped";
  if (i < at) return "done";
  if (status === "queued") return "waiting";
  if (status === "running") return i === at ? "running" : "waiting";
  return i === at ? "failed" : "skipped";
}
