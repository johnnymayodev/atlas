import { Section, UsageBar } from "@/components/parts";
import { ChartHead, RangePicker, UsageChart } from "@/components/usage-chart";
import type { PageProps } from "@/components/page";
import { useHistory } from "@/hooks/use-history";
import type { CtView, DiskThresholds } from "@/lib/api";
import { bytes, percent } from "@/lib/format";

const amount = (used: number | null, total: number | null) => (used !== null && total ? `${bytes(used)} of ${bytes(total)}` : null);

/** CPU and memory over time, and how full the disk is. */
export function CtUsage({ ct, now, range, onRange, limits }: { ct: CtView; limits: DiskThresholds } & Pick<PageProps, "now" | "range" | "onRange">) {
  const history = useHistory(ct.id, range);
  const on = ct.status === "running";
  const cpu = on ? ct.cpu : null;
  const mem = on ? ct.mem : null;
  const chart = { history, range, now, className: "h-28" };
  return (
    <Section title="Usage" aside={<RangePicker range={range} onRange={onRange} />}>
      <div>
        <ChartHead title="CPU">{cpu === null ? "–" : `${Math.round(cpu * 100)}% of ${ct.cpus} core${ct.cpus === 1 ? "" : "s"}`}</ChartHead>
        <UsageChart {...chart} metric="cpu" live={cpu} max={1} />
      </div>
      <div>
        <ChartHead title="Memory">{amount(mem, ct.maxmem) ?? "–"}</ChartHead>
        <UsageChart {...chart} metric="mem" live={mem} max={ct.maxmem} />
      </div>
      <UsageBar
        label="Root disk"
        text={on ? amount(ct.disk, ct.maxdisk) : null}
        pct={on ? percent(ct.disk, ct.maxdisk) : null}
        limits={limits}
      />
    </Section>
  );
}
