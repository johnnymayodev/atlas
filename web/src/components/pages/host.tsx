import type { PageProps } from "@/components/page";
import { Box, Facts, PageHeader } from "@/components/parts";
import { CtLink } from "@/components/route-link";
import { Meter } from "@/components/ui/meter";
import { RangePicker, UsageChart } from "@/components/usage-chart";
import { useHistory } from "@/hooks/use-history";
import type { CtView } from "@/lib/api";
import { ago, bytes, duration, percent } from "@/lib/format";
import { PAGE_TITLE } from "@/lib/route";

export function HostPage({ overview, now, range, onRange }: PageProps) {
  const { host, cts } = overview;
  const history = useHistory(null, range);
  const running = cts.filter((c) => c.status === "running");
  const chart = { history, range, now, className: "h-50" };
  return (
    <>
      <PageHeader title={PAGE_TITLE.host} action={<RangePicker range={range} onRange={onRange} />} />
      <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-6">
        <Box title="CPU" aside={host && `${Math.round(host.cpu * 100)}% of ${host.cpus} cores`} className="lg:col-span-3">
          <UsageChart {...chart} metric="cpu" live={host?.cpu ?? null} max={1} />
        </Box>
        <Box title="Memory" aside={host && `${bytes(host.memUsed)} of ${bytes(host.memTotal)}`} className="lg:col-span-3">
          <UsageChart {...chart} metric="mem" live={host?.memUsed ?? null} max={host?.memTotal ?? null} />
        </Box>
        <Ranking title="Memory by container" aside="In use" cts={running} value={(c) => c.mem} text={bytes} />
        <Ranking title="Disk by container" aside="How full" cts={running} value={(c) => percent(c.disk, c.maxdisk)} text={(v) => `${v}%`} max={100} />
        <Box title="Details" className="lg:col-span-2">
          <Facts
            items={[
              ["Uptime", host && duration(host.uptime)],
              ["Containers", host && `${running.length} of ${cts.length} running`],
              [host?.storage?.name ?? "Storage", host?.storage && `${bytes(host.storage.used)} of ${bytes(host.storage.total)}`],
              ["Processor", host?.cpuModel],
              ["Proxmox", host?.pveVersion],
              ["Atlas", overview.version],
              ["Docker updates", overview.dockerUpdatesEnabled ? "Enabled" : "Not enabled"],
              ["Last check", overview.lastCheck === null ? null : ago(overview.lastCheck, now)],
            ]}
          />
        </Box>
      </div>
    </>
  );
}

const TOP = 6;

/** The containers that use most. Bars are relative to the first, or to `max`, where they also show what's nearly full. */
function Ranking({ title, aside, cts, value, text, max }: {
  title: string;
  aside: string;
  cts: CtView[];
  value: (ct: CtView) => number | null;
  text: (v: number) => string;
  max?: number;
}) {
  const rows = cts
    .map((ct) => ({ ct, v: value(ct) ?? 0 }))
    .sort((a, b) => b.v - a.v)
    .slice(0, TOP);
  const most = max ?? (rows[0]?.v || 1);
  return (
    <Box title={title} aside={aside} className="lg:col-span-2">
      {rows.length ? (
        <ul className="flex flex-col">
          {rows.map(({ ct, v }) => (
            <li key={ct.id} className="grid min-h-7 grid-cols-[6rem_minmax(0,1fr)_4rem] items-center gap-2.5 max-split:min-h-11">
              <CtLink ct={ct} className="truncate font-normal" />
              <Meter value={(v / most) * 100} label={title} plain={max === undefined} />
              <span className="text-right text-xs">{text(v)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">No running containers to compare.</p>
      )}
    </Box>
  );
}
