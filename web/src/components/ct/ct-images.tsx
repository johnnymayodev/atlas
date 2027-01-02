import type { ReactNode } from "react";
import { StatusPill } from "@/components/status-pill";
import type { CtView } from "@/lib/api";
import { shortDigest, shortImage } from "@/lib/format";
import { isActive, JOB_NAME, recheckPending, type Status } from "@/lib/status";
import { cn } from "@/lib/utils";

const IMAGE_STATUS: Record<string, Status> = {
  update: { tone: "warn", text: "Update available" },
  "up-to-date": { tone: "ok", text: "Up to date" },
  pinned: { tone: "idle", text: "Pinned" },
  unknown: { tone: "warn", text: "Couldn't check", alert: true },
};

/** Red is for what's broken. One that exited or is still starting may be fine. */
const BROKEN = ["restarting", "dead", "unhealthy"];

/** The CT's Docker containers, and whether their images are current. */
export function CtImages({ ct }: { ct: CtView }) {
  if (!ct.managed) return <Empty>No images to show. Atlas lists them after a check, for the containers it manages.</Empty>;
  // Atlas is looking again. Until then the list says which images there are, not how they are.
  const running = isActive(ct.job);
  const old = running || recheckPending(ct);
  const before = !running && ct.managed.checkedSinceBoot === false ? "it started" : `the ${ct.job ? JOB_NAME[ct.job.kind] : "last job"}`;
  const again = running ? "Atlas checks again when it ends." : "Atlas is checking again.";
  if (!ct.managed.images.length) {
    if (old) return <Empty>None seen before {before}. {again}</Empty>;
    return <Empty>None seen at the last check{ct.status === "running" ? "" : ", because this container isn't running"}.</Empty>;
  }
  return (
    <>
    {old && <Empty>From before {before}. {again}</Empty>}
    <ul className={cn("divide-y text-sm", old && "mt-2")}>
      {ct.managed.images.map((i) => (
        <li key={i.container} className="flex items-start gap-4 py-2.5 first:pt-0 last:pb-0">
          <div className="min-w-0 flex-1">
            <p className="font-medium wrap-anywhere">
              {i.container}
              {!old && (i.state !== "running" || (i.health && i.health !== "healthy")) && (
                <span className={cn("font-normal", BROKEN.includes(i.state !== "running" ? i.state : (i.health ?? "")) ? "text-destructive" : "text-warning")}>
                  {" "}
                  {i.state !== "running" ? i.state : i.health}
                </span>
              )}
            </p>
            <p className="font-mono text-xs/5 wrap-anywhere text-muted-foreground">{shortImage(i.image)}</p>
            {!old && i.status === "update" && i.remoteDigest && (
              <p className="font-mono text-xs/5 text-muted-foreground">
                {shortDigest(i.imageId)} → <span className="text-warning">{shortDigest(i.remoteDigest)}</span>
              </p>
            )}
            {!old && i.reason && <p className="text-xs/5 text-muted-foreground">{i.reason}</p>}
          </div>
          {!old && IMAGE_STATUS[i.status] && <StatusPill status={IMAGE_STATUS[i.status]!} />}
        </li>
      ))}
    </ul>
    </>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;
