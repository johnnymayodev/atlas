import type { ReactNode } from "react";
import { StatusPill } from "@/components/status-pill";
import type { CtView } from "@/lib/api";
import { shortDigest, shortImage } from "@/lib/format";
import type { Status } from "@/lib/status";
import { cn } from "@/lib/utils";

const IMAGE_STATUS: Record<string, Status> = {
  update: { tone: "warn", text: "Update" },
  "up-to-date": { tone: "ok", text: "Up to date" },
  pinned: { tone: "idle", text: "Pinned" },
  unknown: { tone: "warn", text: "Couldn't check", alert: true },
};

/** Red is for what's broken. One that exited or is still starting may be fine. */
const BROKEN = ["restarting", "dead", "unhealthy"];

/** The CT's Docker containers, and whether their images are current. */
export function CtImages({ ct }: { ct: CtView }) {
  if (!ct.managed) return <Empty>No images to show. Atlas lists them after a check, for the containers it manages.</Empty>;
  if (!ct.managed.images.length) {
    return <Empty>None seen at the last check{ct.status === "running" ? "" : ", because this container isn't running"}.</Empty>;
  }
  return (
    <ul className="divide-y text-sm">
      {ct.managed.images.map((i) => (
        <li key={i.container} className="flex items-start gap-4 py-2.5 first:pt-0 last:pb-0">
          <div className="min-w-0 flex-1">
            <p className="font-medium wrap-anywhere">
              {i.container}
              {(i.state !== "running" || (i.health && i.health !== "healthy")) && (
                <span className={cn("font-normal", BROKEN.includes(i.state !== "running" ? i.state : (i.health ?? "")) ? "text-destructive" : "text-warning")}>
                  {" "}
                  {i.state !== "running" ? i.state : i.health}
                </span>
              )}
            </p>
            <p className="font-mono text-xs/5 wrap-anywhere text-muted-foreground">{shortImage(i.image)}</p>
            {i.status === "update" && i.remoteDigest && (
              <p className="font-mono text-xs/5 text-muted-foreground">
                {shortDigest(i.imageId)} → <span className="text-warning">{shortDigest(i.remoteDigest)}</span>
              </p>
            )}
            {i.reason && <p className="text-xs/5 text-muted-foreground">{i.reason}</p>}
          </div>
          {IMAGE_STATUS[i.status] && <StatusPill status={IMAGE_STATUS[i.status]!} />}
        </li>
      ))}
    </ul>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;
