import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { PageProps } from "@/components/page";
import type { Overview } from "@/lib/api";
import { ago } from "@/lib/format";

/** Looks for new images, or sets that up first. */
export function CheckButton({ overview, atlas, onEnableUpdates }: Pick<PageProps, "overview" | "atlas" | "onEnableUpdates">) {
  // The notice below the header has the button then.
  if (!overview.dockerUpdatesEnabled) return null;
  return (
    <Button disabled={atlas.checking} onClick={atlas.check}>
      {atlas.checking ? "Checking…" : "Check now"}
    </Button>
  );
}

export function EnableNotice({ overview, onEnableUpdates, className }: { overview: Overview; onEnableUpdates: () => void; className?: string }) {
  if (overview.dockerUpdatesEnabled) return null;
  return (
    <Notice tone="info" className={className} actions={<Button onClick={onEnableUpdates}>Enable updates</Button>}>
      Image checks and one-click updates aren't connected yet. Enable updates gives you one command to run on your Proxmox host.
    </Notice>
  );
}

export function checkedText(o: Overview, now: number) {
  if (!o.dockerUpdatesEnabled) return null;
  return o.lastCheck === null ? "Not checked for updates yet" : `Checked for updates ${ago(o.lastCheck, now)}`;
}
