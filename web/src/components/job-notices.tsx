import { HostBoxLink, RouteLink } from "@/components/route-link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { useDismissed } from "@/hooks/use-dismissed";
import type { CtView, VmView } from "@/lib/api";
import { ctPath } from "@/lib/route";
import { ctName, undoneJob, vmName } from "@/lib/status";
import { cn } from "@/lib/utils";

/**
 * A job that failed without leaving a restore point. The row looks as it did before then, so
 * this is the only sign of it outside the panel. It goes when it's dismissed, or after a day. The CT whose
 * panel is open shows the job itself. A VM has no panel: its job is on the Host page.
 */
export function JobNotices({ cts, vms, openId, now }: { cts: CtView[]; vms: VmView[]; openId?: number; now: number }) {
  const [dismissed, setDismissed] = useDismissed("atlas.dismissed-jobs");
  const guests = [...cts.map((ct) => ({ guest: ct, name: ctName(ct), vm: false })), ...vms.map((vm) => ({ guest: vm, name: vmName(vm), vm: true }))];
  // Only what can still show is worth remembering.
  const dismiss = (key: string) => setDismissed([...dismissed, key].filter((k) => guests.some(({ guest: g }) => `${g.id}:${g.job?.started}` === k)));
  return guests.map(({ guest, name, vm }) => {
    const text = undoneJob(guest, now, name);
    const key = `${guest.id}:${guest.job?.started}`;
    const review = { "aria-label": `Review ${name}`, className: cn(buttonVariants({ variant: "secondary" })), children: "Review" };
    return (
      text &&
      guest.id !== openId &&
      !dismissed.includes(key) && (
        <Notice
          key={key}
          tone="bad"
          role="alert"
          actions={
            <>
              {vm ? <HostBoxLink box="vm-disks" {...review} /> : <RouteLink to={ctPath(guest.id)} {...review} />}
              <Button variant="secondary" onClick={() => dismiss(key)}>
                Dismiss
              </Button>
            </>
          }
        >
          {text}
        </Notice>
      )
    );
  });
}
