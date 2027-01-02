import { Section, UsageBar } from "@/components/parts";
import { ChartHead, RangePicker, UsageChart } from "@/components/usage-chart";
import { Button } from "@/components/ui/button";
import type { PageProps } from "@/components/page";
import { useHistory } from "@/hooks/use-history";
import type { CtView, DiskThresholds, HistoryOf } from "@/lib/api";
import { bytes, percent } from "@/lib/format";
import { diskLevel } from "@/lib/status";

const amount = (used: number | null, total: number | null) => (used !== null && total ? `${bytes(used, true)} of ${bytes(total, true)}` : null);

/** CPU and memory of a container or a VM over time. */
export function GuestCharts({ of, guest, now, range }: {
  of: HistoryOf;
  guest: Pick<CtView, "status" | "cpu" | "cpus" | "mem" | "maxmem">;
} & Pick<PageProps, "now" | "range">) {
  const history = useHistory(of, range);
  const on = guest.status === "running";
  const cpu = on ? guest.cpu : null;
  const mem = on ? guest.mem : null;
  const chart = { history, range, now, className: "h-28" };
  return (
    <>
      <div>
        <ChartHead title="CPU">{cpu === null ? "–" : `${Math.round(cpu * 100)}% of ${guest.cpus} core${guest.cpus === 1 ? "" : "s"}`}</ChartHead>
        <UsageChart {...chart} metric="cpu" live={cpu} max={1} />
      </div>
      <div>
        <ChartHead title="Memory">{amount(mem, guest.maxmem) ?? "–"}</ChartHead>
        <UsageChart {...chart} metric="mem" live={mem} max={guest.maxmem} />
      </div>
    </>
  );
}

/** CPU and memory over time, and how full the disk is. `onShrink` offers to make it smaller. */
export function CtUsage({ ct, now, range, onRange, limits, onShrink }: {
  ct: CtView;
  limits: DiskThresholds;
  onShrink?: () => void;
} & Pick<PageProps, "now" | "range" | "onRange">) {
  const on = ct.status === "running";
  return (
    <Section title="Usage" aside={<RangePicker range={range} onRange={onRange} />}>
      <GuestCharts of={`cts/${ct.id}`} guest={ct} now={now} range={range} />
      <UsageBar
        label="Root disk"
        text={on ? amount(ct.disk, ct.maxdisk) : null}
        pct={on ? percent(ct.disk, ct.maxdisk) : null}
        limits={limits}
      />
      {/* A disk that's getting full needs more room, not less. */}
      {onShrink && diskLevel(ct, limits) === null && (
        <Button variant="secondary" className="self-start" onClick={onShrink}>
          Shrink disk
        </Button>
      )}
    </Section>
  );
}
