import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { PageProps } from "@/components/page";
import type { Overview } from "@/lib/api";
import { ago } from "@/lib/format";
import { isStale } from "@/lib/status";

/** Looks for new images, or sets that up first. */
export function CheckButton({ overview, atlas, variant }: Pick<PageProps, "overview" | "atlas"> & { variant?: "default" | "secondary" }) {
  // The notice below the header has the button then.
  if (!overview.dockerUpdatesEnabled) return null;
  // After a recent check it's one option among others. It's the thing to press when there is none, or an old one.
  const fresh = overview.lastCheck !== null && !isStale(overview.lastCheck, Date.now());
  return (
    // It keeps the keyboard's focus while it's off, so the next Tab doesn't start at the top of the page.
    <>
      <Button variant={variant ?? (fresh ? "secondary" : "default")} disabled={atlas.checking || overview.checking} focusableWhenDisabled onClick={atlas.check}>
        {atlas.checking || overview.checking ? "Checking…" : "Check now"}
      </Button>
      {/* Next to the button, so it isn't read as part of its name. */}
      <span role="status" className="sr-only">
        {atlas.checking || overview.checking ? "Checking apps and updates…" : ""}
      </span>
    </>
  );
}

export function EnableNotice({ overview, onEnableUpdates, className }: { overview: Overview; onEnableUpdates: () => void; className?: string }) {
  // Proxmox comes first: without it there's no host to pair with, and its notice says what to fix.
  if (overview.dockerUpdatesEnabled || !overview.proxmoxSetUp || overview.proxmoxError) return null;
  return (
    <Notice tone="info" className={className} actions={<Button onClick={onEnableUpdates}>Enable updates</Button>}>
      Image checks and one-click updates aren't connected yet. Enable updates gives you one command to run on your Proxmox host.
    </Notice>
  );
}

/** When the last check was. Atlas checks by itself, but that can be off or fail, so an old one says that its results may be out of date. */
export function CheckedText({ overview: o, now }: { overview: Overview; now: number }) {
  if (!o.dockerUpdatesEnabled) return null;
  if (o.lastCheck === null) return o.checking ? "Checking apps and updates for the first time…" : "Apps and updates not checked yet";
  if (!isStale(o.lastCheck, now)) return `Apps and updates checked ${ago(o.lastCheck, now)}`;
  return (
    <span className="inline-flex items-center gap-1.5 font-medium text-warning">
      <TriangleAlert aria-hidden className="size-3.5 shrink-0" />
      Last checked {ago(o.lastCheck, now)}. App health and updates may have changed.
    </span>
  );
}
