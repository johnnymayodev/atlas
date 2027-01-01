import { useState } from "react";
import { RouteLink } from "@/components/route-link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { CtView } from "@/lib/api";
import { ctPath } from "@/lib/route";
import { ctName, undoneJob } from "@/lib/status";

const KEY = "atlas.dismissed-jobs";
const read = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as string[];
  } catch {
    return [];
  }
};

/**
 * An update or shrink that failed without leaving a restore point. The row looks as it did before then, so
 * this is the only sign of it outside the panel. It goes when it's dismissed, or after a day. The CT whose
 * panel is open shows the job itself.
 */
export function JobNotices({ cts, openId, now }: { cts: CtView[]; openId?: number; now: number }) {
  const [dismissed, setDismissed] = useState(read);
  const dismiss = (key: string) => {
    // Only what can still show is worth remembering.
    const next = [...dismissed, key].filter((k) => cts.some((c) => `${c.id}:${c.job?.started}` === k));
    setDismissed(next);
    try {
      localStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Private windows may refuse. It stays dismissed until the page is loaded again.
    }
  };
  return cts.map((ct) => {
    const text = undoneJob(ct, now);
    const key = `${ct.id}:${ct.job?.started}`;
    return (
      text &&
      ct.id !== openId &&
      !dismissed.includes(key) && (
        <Notice
          key={key}
          tone="bad"
          role="alert"
          actions={
            <>
              <RouteLink to={ctPath(ct.id)} aria-label={`Review ${ctName(ct)}`} className={buttonVariants({ variant: "secondary" })}>
                Review
              </RouteLink>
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
