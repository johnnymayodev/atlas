import type { ReactNode } from "react";
import { CtLink, HostBoxLink, RouteLink } from "@/components/route-link";
import { Notice } from "@/components/ui/notice";
import type { DiskLevel, DiskWarning, Overview } from "@/lib/api";
import { diskAmount, diskName, LEVEL_TEXT } from "@/lib/disk";
import { vmPath } from "@/lib/route";

const LEVELS: { level: DiskLevel; title: string }[] = [
  { level: "critical", title: "Almost full" },
  { level: "warning", title: "Getting full" },
];

/** Every disk that is getting full: one box, with a line per level, so a full host doesn't push the page away. */
export function DiskNotices({ overview: { disk, cts }, brief }: {
  overview: Overview;
  /** On the Guests page: the rows, the Storage cell and the line on all containers already show the others. */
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

/** A container or a VM opens its panel. The storage is on the Host page: the link goes to its box there. */
export function DiskLink({ warning: w, cts, children }: { warning: DiskWarning; cts: Overview["cts"]; children?: ReactNode }) {
  const ct = w.kind === "ct" ? cts.find((c) => c.id === w.id) : undefined;
  if (ct) return <CtLink ct={ct} className="underline max-split:inline-block max-split:py-2" />;
  const link = {
    className: "rounded-xs font-semibold underline max-split:inline-block max-split:py-2",
    children: children ?? [diskName(w).name, w.mount].filter(Boolean).join(" "),
  };
  return w.kind === "vm" && w.id !== null ? <RouteLink to={vmPath(w.id)} {...link} /> : <HostBoxLink box="host-details" {...link} />;
}
