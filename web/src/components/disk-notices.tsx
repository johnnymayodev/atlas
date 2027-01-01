import type { MouseEvent, ReactNode } from "react";
import { CtLink } from "@/components/route-link";
import { Notice } from "@/components/ui/notice";
import type { DiskLevel, DiskWarning, Overview } from "@/lib/api";
import { diskAmount, diskName, LEVEL_TEXT } from "@/lib/disk";
import { navigate } from "@/hooks/use-route";
import { pagePath } from "@/lib/route";

const LEVELS: { level: DiskLevel; title: string }[] = [
  { level: "critical", title: "Almost full" },
  { level: "warning", title: "Getting full" },
];

/** Every disk that is getting full: one box, with a line per level, so a full host doesn't push the page away. */
export function DiskNotices({ overview: { disk, cts }, brief }: {
  overview: Overview;
  /** On the Containers page: the rows, the Storage cell and the line on all containers already show the others. */
  brief?: boolean;
}) {
  const warnings = brief ? disk.warnings.filter((w) => w.kind === "vm" && w.level === "warning") : disk.warnings;
  if (!warnings.length) return null;
  return (
    <Notice tone={warnings.some((w) => w.level === "critical") ? "bad" : "warn"}>
      {LEVELS.map(({ level, title }) => {
        const found = warnings.filter((w) => w.level === level);
        return (
          found.length > 0 && (
            <p key={level}>
              <span className={`font-semibold ${LEVEL_TEXT[level]}`}>{title}:</span>{" "}
              {found.map((w, i) => (
                <span key={`${w.kind} ${w.id} ${w.mount}`} title={[diskName(w).detail, diskAmount(w)].filter(Boolean).join(": ")}>
                  {i > 0 && ", "}
                  <DiskLink warning={w} cts={cts} /> {w.percent}%
                </span>
              ))}
            </p>
          )
        );
      })}
    </Notice>
  );
}

/** A container opens its panel. VMs and the storage are on the Host page, with their sizes: the link goes to their box there. */
export function DiskLink({ warning: w, cts, children }: { warning: DiskWarning; cts: Overview["cts"]; children?: ReactNode }) {
  const ct = w.kind === "ct" ? cts.find((c) => c.id === w.id) : undefined;
  if (ct) return <CtLink ct={ct} className="underline max-split:inline-block max-split:py-2" />;
  const box = w.kind === "vm" ? "vm-disks" : "host-details";
  const follow = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    navigate(pagePath("host"));
    // Once the Host page is there. Also when it already was, where the link would do nothing otherwise.
    setTimeout(() => {
      const el = document.getElementById(box);
      el?.scrollIntoView({ block: "start" });
      el?.focus({ preventScroll: true });
    }, 50);
  };
  return (
    <a href={pagePath("host")} onClick={follow} className="rounded-xs font-semibold underline max-split:inline-block max-split:py-2">
      {children ?? [diskName(w).name, w.mount].filter(Boolean).join(" ")}
    </a>
  );
}
