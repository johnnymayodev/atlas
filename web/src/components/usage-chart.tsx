import { type PointerEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Segmented } from "@/components/ui/segmented";
import type { HistoryState } from "@/hooks/use-history";
import type { HistoryPoint, HistoryRange } from "@/lib/api";
import { axisTop, BYTE_TOPS, CPU_TOPS, nearest, paths, type Point, scale, withNow } from "@/lib/chart";
import { bytes } from "@/lib/format";
import { cn } from "@/lib/utils";

const RANGES = [
  { id: "hour", label: "Hour" },
  { id: "day", label: "Day" },
  { id: "week", label: "Week" },
] as const;
const RANGE_TEXT: Record<HistoryRange, string> = { hour: "last hour", day: "last 24 hours", week: "last 7 days" };

export const RangePicker = ({ range, onRange }: { range: HistoryRange; onRange: (r: HistoryRange) => void }) => (
  <Segmented label="Chart range" value={range} options={RANGES} onChange={onRange} />
);

type Metric = "cpu" | "mem";
const METRIC = {
  cpu: { title: "CPU", tops: CPU_TOPS, format: (v: number) => `${v > 0 && v < 0.0995 ? (v * 100).toFixed(1) : Math.round(v * 100)}%` },
  mem: { title: "Memory", tops: BYTE_TOPS, format: bytes },
};

const time = (at: number, range: HistoryRange) =>
  new Date(at).toLocaleString([], { ...(range === "week" && { weekday: "short" }), hour: "2-digit", minute: "2-digit" });

/** Under the chart. A week has the day only: with the time as well, the labels run into each other. */
const tick = (at: number, range: HistoryRange) =>
  range === "week" ? new Date(at).toLocaleDateString([], { weekday: "short", day: "numeric" }) : time(at, range);

const valuesOf = (points: HistoryPoint[], metric: Metric): Point[] => points.map((p) => ({ at: p.at, value: p[metric] }));

type ChartProps = {
  metric: Metric;
  history: HistoryState;
  range: HistoryRange;
  /** What the overview says right now, and when that was. */
  live: number | null;
  now: number;
  /** All there is: 1 for CPU, the limit in bytes for memory. */
  max: number | null;
  /** Sets the height. */
  className: string;
};

/** One line over time. Hovering or touching it shows the value at that time. */
export function UsageChart({ metric, history, range, live, now, max, className }: ChartProps) {
  const { title, tops, format } = METRIC[metric];
  if (!history.points || !history.points.some((p) => p[metric] !== null)) {
    return (
      <div className={cn("grid place-items-center text-center text-xs text-muted-foreground", className)}>
        {history.error ? `Couldn't load the history: ${history.error}` : history.points ? "Proxmox has no history for this time." : "Loading history…"}
      </div>
    );
  }
  const points = withNow(valuesOf(history.points, metric), { at: now, value: live });
  const highest = Math.max(...points.map((p) => p.value ?? 0));
  return (
    <Plot
      points={points}
      top={axisTop(points, max ?? Infinity, tops)}
      format={format}
      time={(at) => time(at, range)}
      tick={(at) => tick(at, range)}
      label={`${title}, ${RANGE_TEXT[range]}. ${live === null ? "" : `Now ${format(live)}, `}highest ${format(highest)}.`}
      className={className}
    />
  );
}

function Plot({ points, top, format, time, tick, label, className }: {
  points: Point[];
  top: number;
  format: (v: number) => string;
  time: (at: number) => string;
  /** The shorter time under the chart. */
  tick: (at: number) => string;
  label: string;
  className: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [over, setOver] = useState<Point | null>(null);

  // Drawn at its real size, so text and lines keep theirs.
  useLayoutEffect(() => {
    const el = ref.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const box = { left: 62, right: size.w - 6, top: 8, bottom: size.h - 22 };
  const s = scale(points, top, box);
  const { line, area } = paths(points, s);
  const first = points[0]!.at;
  const span = points.at(-1)!.at - first;
  const point = (e: PointerEvent) => setOver(nearest(points, s.at(e.clientX - ref.current!.getBoundingClientRect().left)));
  const x = over ? s.x(over.at) : 0;

  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      onPointerMove={point}
      onPointerDown={point}
      onPointerLeave={() => setOver(null)}
      className={cn("relative touch-pan-y", className)}
    >
      {size.w > 0 && (
        <svg width={size.w} height={size.h} className="absolute inset-0">
          {[0, 0.5, 1].map((f) => (
            <g key={f}>
              <line x1={box.left} x2={box.right} y1={s.y(f * top)} y2={s.y(f * top)} className="stroke-grid" />
              <text x={box.left - 8} y={s.y(f * top) + 4} textAnchor="end" className="fill-muted-foreground text-[12px]">
                {f ? format(f * top) : 0}
              </text>
            </g>
          ))}
          {/* Four times don't fit next to each other on a narrow chart. */}
          {(size.w < 340 ? [0, 1, 2] : [0, 1, 2, 3]).map((i, _, all) => {
            const last = all.length - 1;
            const at = first + (span * i) / last;
            return (
              <text key={i} x={s.x(at)} y={size.h - 4} textAnchor={i === 0 ? "start" : i === last ? "end" : "middle"} className="fill-muted-foreground text-[12px]">
                {i === last ? "Now" : tick(at)}
              </text>
            );
          })}
          <path d={area} className="fill-series/12" />
          <path d={line} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="stroke-series" />
          {over && (
            <>
              <line x1={x} x2={x} y1={box.top} y2={box.bottom} className="stroke-muted-foreground" />
              {over.value !== null && <circle cx={x} cy={s.y(over.value)} r={5} strokeWidth={2} className="fill-series stroke-card" />}
            </>
          )}
        </svg>
      )}
      {over && (
        <div
          className="pointer-events-none absolute top-0 rounded-sm border border-input bg-card px-2 py-1 text-xs whitespace-nowrap"
          style={x > size.w / 2 ? { right: size.w - x + 10 } : { left: x + 10 }}
        >
          <p className="font-semibold">{over.value === null ? "No data" : format(over.value)}</p>
          <p className="text-muted-foreground">{time(over.at)}</p>
        </div>
      )}
    </div>
  );
}

/** A small trend without axes. The number next to it says the value. */
export function Sparkline({ history, metric }: { history: HistoryState; metric: Metric }) {
  const points = valuesOf(history.points ?? [], metric);
  const top = Math.max(...points.map((p) => p.value ?? 0)) * 1.15 || 1;
  const { line, area } = paths(points, scale(points, top, { left: 0, right: 100, top: 0, bottom: 28 }));
  return (
    <svg aria-hidden viewBox="0 0 100 28" preserveAspectRatio="none" className="block h-7 w-full">
      <path d={area} className="fill-series/14" />
      <path d={line} fill="none" strokeWidth={1.5} strokeLinejoin="round" vectorEffect="non-scaling-stroke" className="stroke-series" />
    </svg>
  );
}

/** A chart's name and its value right now. */
export const ChartHead = ({ title, children }: { title: string; children: ReactNode }) => (
  <p className="mb-1.5 flex justify-between gap-2">
    <span className="text-muted-foreground">{title}</span>
    <span className="text-right">{children}</span>
  </p>
);
