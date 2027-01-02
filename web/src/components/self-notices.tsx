import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { Atlas } from "@/hooks/use-atlas";
import { NOT_ANSWERING, type Overview } from "@/lib/api";
import { JOB_NAME, selfJob } from "@/lib/status";

/** While Atlas updates itself: why it doesn't answer, and later that this page is from the old version. */
export function SelfNotices({ overview, atlas }: { overview: Overview; atlas: Atlas }) {
  const own = selfJob(overview.cts);
  // The job is asked for more often than the overview, so it notices first.
  const away = own !== null && (atlas.loadError === NOT_ANSWERING || atlas.jobErrors[own.id] === NOT_ANSWERING);
  return (
    <>
      {atlas.outdated && (
        <Notice tone="info" role="status" actions={<Button onClick={() => location.reload()}>Reload</Button>}>
          Atlas now runs {overview.version}. Reload the page to match it.
        </Notice>
      )}
      {away && (
        <Notice tone="info" role="status">
          Atlas is restarting for its {JOB_NAME[own.job.kind]}. This page reconnects by itself.
          {own.job.kind === "update" && (
            <>
              {" "}
              If it isn't back after 10 minutes, run <code className="font-mono">atlas-ctl rollback {own.id}</code> as root on the Proxmox host.
            </>
          )}
        </Notice>
      )}
    </>
  );
}
