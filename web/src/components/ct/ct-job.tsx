import { Check, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Section } from "@/components/parts";
import { Notice } from "@/components/ui/notice";
import { useNow } from "@/hooks/use-now";
import { usePoll } from "@/hooks/use-poll";
import { api, NOT_ANSWERING, type Job, type JobKind } from "@/lib/api";
import { duration } from "@/lib/format";
import { isActive, jobWhy, sentence } from "@/lib/status";
import { jobSteps, type StepState } from "@/lib/steps";
import { cn } from "@/lib/utils";

const RESULT: Record<string, string> = {
  queued: "Starting",
  running: "Running",
  healthy: "Healthy",
  "up-to-date": "No new images",
  error: "Stopped before any change",
  failed: "Failed",
  "rolled-back": "Rolled back",
  "rollback-failed": "Rollback failed",
  interrupted: "Interrupted",
};

const APT_RESULT: Record<string, string> = { listed: "Done", upgraded: "Done", "up-to-date": "Nothing to upgrade", error: "Stopped" };

const FAILED = ["failed", "error", "interrupted", "rollback-failed"];

const KIND: Record<JobKind, string> = { update: "Update", rollback: "Rollback", shrink: "Shrink", apt: "Package update" };

const STEP_TEXT: Record<StepState, string> = {
  done: "Done",
  running: "Running",
  failed: "Failed",
  waiting: "Waiting",
  skipped: "Skipped",
};

/** The running job of a container or a VM, or else the last one: its steps and log. Nothing if there never was one. */
export function CtJob({ ct, error }: { ct: { id: number; self?: boolean; job: Job | null }; error?: string }) {
  const { job } = ct;
  // A new job starts without the log, the steps and the scroll position of the one before it.
  return job ? <JobPanel key={`${ct.id}-${job.kind}-${job.started}`} id={ct.id} self={ct.self === true} job={job} error={isActive(job) ? error : undefined} /> : null;
}

function JobPanel({ id, self, job, error }: { id: number; self: boolean; job: Job; error?: string }) {
  const active = isActive(job);
  // Atlas's own job restarts Atlas. SelfNotices says so, so that isn't a problem to report here.
  const problem = (e?: string | null) => (self && active && e === NOT_ANSWERING ? null : e);
  const [log, setLog] = useState("");
  const [logError, setLogError] = useState<string | null>(null);
  const now = useNow(active ? 1000 : null);

  const load = async () => {
    try {
      setLog(await api.log(id));
      setLogError(null);
    } catch (err) {
      setLogError((err as Error).message);
    }
  };
  usePoll(active ? `log-${id}-${job.started}` : null, 2500, load);
  // Once more when it ends, for the last lines.
  useEffect(() => {
    if (!active) void load();
  }, [id, active, job.started, job.resolution]);

  const end = active ? now / 1000 : job.finished;
  const took = job.started !== null && end !== null ? duration(end - job.started) : null;
  // The update or shrink failed and atlas-ctl undid it, or tried to.
  const undone = job.kind !== "rollback" && (job.status === "rolled-back" || job.status === "rollback-failed");
  const kind = KIND[job.kind];
  const apt = job.kind === "apt";
  const result = (apt && APT_RESULT[job.status]) || (job.kind === "shrink" && job.status === "healthy" ? "Done" : (RESULT[job.status] ?? job.status));
  const steps = jobSteps(job, log);
  const at = steps.find((s) => s.state === "running")?.name;

  return (
    <Section
      title={active ? `${kind} in progress` : `Last ${kind.toLowerCase()}`}
      aside={
        <span className="tabular-nums">
          {result}
          {took && `, ${took}`}
          {job.resolution === "kept" && ", kept"}
        </span>
      }
    >
      {/* For screen readers: where the job is, and how it ended. */}
      <p role="status" className="sr-only">
        {kind}: {active ? (at ?? RESULT[job.status]) : result}
      </p>
      {problem(error) && <Notice tone="warn">Can't read the job's progress right now: {error} The job keeps running on the host.</Notice>}
      {(job.status === "error" || undone || (apt && FAILED.includes(job.status))) && job.message && <Notice tone="bad">{jobWhy(job.message)}</Notice>}
      {/* How many packages, and whether a reboot is needed. Nothing else says so. */}
      {apt &&
        !active &&
        !FAILED.includes(job.status) &&
        job.message &&
        (job.message.includes(";") ? <Notice tone="warn">{sentence(job.message)}</Notice> : <p className="text-sm text-muted-foreground">{sentence(job.message)}</p>)}
      <ol className="flex flex-col gap-2 text-sm">
        {steps.map((s) => (
          <li key={s.name} className="flex items-center gap-2.5">
            <span
              aria-hidden
              className={cn(
                "grid size-4 shrink-0 place-items-center rounded-full border-2 text-card",
                s.state === "done" && "border-success bg-success",
                s.state === "running" && "border-5 border-info",
                s.state === "failed" && "border-destructive bg-destructive",
              )}
            >
              {s.state === "done" && <Check className="size-2.5" strokeWidth={4} />}
              {s.state === "failed" && <X className="size-2.5" strokeWidth={4} />}
            </span>
            <span className={cn("flex-1", s.state === "running" && "font-medium", (s.state === "waiting" || s.state === "skipped") && "text-muted-foreground")}>
              {s.name}
            </span>
            <span className={cn("text-xs text-muted-foreground", s.state === "failed" && "text-destructive")}>{STEP_TEXT[s.state]}</span>
          </li>
        ))}
      </ol>
      {/* Open while it runs, and after a failure: that's when someone has to decide what to do. */}
      <details open={active || undone || FAILED.includes(job.status) || undefined} className="group">
        <summary className="cursor-pointer rounded-sm text-sm max-split:py-3 text-muted-foreground hover:text-foreground">
          Log
        </summary>
        {problem(logError) ? <Notice tone="warn" className="mt-2">{logError}</Notice> : <LogView text={log} />}
      </details>
    </Section>
  );
}

/** Follows the end of the log unless the user has scrolled up. */
function LogView({ text }: { text: string }) {
  const ref = useRef<HTMLPreElement>(null);
  const follow = useRef(true);
  useEffect(() => {
    if (ref.current && follow.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [text]);
  return (
    <pre
      ref={ref}
      tabIndex={0}
      aria-label="Job log"
      onScroll={(e) => {
        const el = e.currentTarget;
        follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
      className="mt-2 max-h-80 overflow-auto rounded-md border bg-background p-3 font-mono text-xs/5 wrap-anywhere whitespace-pre-wrap focus-visible:-outline-offset-2"
    >
      {text || "The log is empty."}
    </pre>
  );
}
