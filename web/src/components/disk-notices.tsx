import { CtLink, RouteLink } from "@/components/route-link";
import { Notice } from "@/components/ui/notice";
import type { DiskLevel, DiskWarning, Overview } from "@/lib/api";
import { diskAmount, diskName, LEVEL_TEXT } from "@/lib/disk";
import { pagePath } from "@/lib/route";

const LEVELS: { level: DiskLevel; title: string }[] = [
  { level: "critical", title: "Almost full" },
  { level: "warning", title: "Getting full" },
];

/** Every disk that is getting full: one box, with a line per level, so a full host doesn't push the page away. */
export function DiskNotices({ overview: { disk, cts } }: { overview: Overview }) {
  if (!disk.warnings.length) return null;
  return (
    <Notice tone={disk.warnings.some((w) => w.level === "critical") ? "bad" : "warn"}>
      {LEVELS.map(({ level, title }) => {
        const found = disk.warnings.filter((w) => w.level === level);
        return (
          found.length > 0 && (
            <p key={level}>
              <span className={`font-semibold ${LEVEL_TEXT[level]}`}>{title}:</span>{" "}
              {found.map((w, i) => (
                <span key={`${w.kind} ${w.id} ${w.mount}`} title={[diskName(w).detail, diskAmount(w)].filter(Boolean).join(": ")}>
                  {i > 0 && ", "}
                  <Disk warning={w} cts={cts} /> {w.percent}%
                </span>
              ))}
            </p>
          )
        );
      })}
    </Notice>
  );
}

/** A container opens its panel. VMs and the storage are on the Host page, with their sizes. */
function Disk({ warning: w, cts }: { warning: DiskWarning; cts: Overview["cts"] }) {
  const ct = w.kind === "ct" ? cts.find((c) => c.id === w.id) : undefined;
  if (ct) return <CtLink ct={ct} className="underline" />;
  return (
    <RouteLink to={pagePath("host")} className="rounded-xs font-semibold underline">
      {[diskName(w).name, w.mount].filter(Boolean).join(" ")}
    </RouteLink>
  );
}
