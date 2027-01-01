import { CtLink } from "@/components/route-link";
import { Notice } from "@/components/ui/notice";
import type { DiskLevel, Overview } from "@/lib/api";
import { diskAmount, diskName } from "@/lib/disk";

const LEVELS: { level: DiskLevel; tone: "bad" | "warn"; title: string }[] = [
  { level: "critical", tone: "bad", title: "Almost out of disk space" },
  { level: "warning", tone: "warn", title: "Disk space is getting low" },
];

/** Every disk that is getting full. One box per level, so a full host doesn't push the page away. */
export function DiskNotices({ overview: { disk, cts } }: { overview: Overview }) {
  return LEVELS.map(({ level, tone, title }) => {
    const found = disk.warnings.filter((w) => w.level === level);
    return (
      found.length > 0 && (
        <Notice key={level} tone={tone}>
          <p className="font-semibold">{title}</p>
          <ul className="mt-1 flex flex-col gap-0.5">
            {found.map((w) => {
              const ct = w.kind === "ct" ? cts.find((c) => c.id === w.id) : undefined;
              const { name, detail } = diskName(w);
              return (
                <li key={`${w.kind} ${w.id} ${w.mount}`}>
                  {ct ? <CtLink ct={ct} /> : <span className="font-semibold">{name}</span>}
                  {detail && ` ${detail}`}: {diskAmount(w)}
                </li>
              );
            })}
          </ul>
        </Notice>
      )
    );
  });
}
