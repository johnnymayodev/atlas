// The numbers behind a usage chart. No DOM here, so it can be tested.

export type Point = { at: number; value: number | null };

const MiB = 1024 ** 2;
/** Round tops for an axis, so its labels read well. */
export const CPU_TOPS = [0.02, 0.04, 0.1, 0.2, 0.4, 0.6, 0.8, 1];
export const BYTE_TOPS = Array.from({ length: 21 }, (_, i) => 2 ** i * MiB).flatMap((v) => [v, v * 1.5]).filter((v) => v !== 1.5 * MiB);

/** The top of the axis: the first round value with some air above the peak, but never more than there is. */
export function axisTop(points: Point[], max: number, tops: number[]): number {
  const peak = Math.max(0, ...points.map((p) => p.value ?? 0));
  const top = tops.find((t) => t >= peak * 1.15) ?? tops.at(-1)!;
  return Math.max(Math.min(top, max), peak) || 1;
}

/** Adds the value shown next to the chart as its last point, since history lags behind it. */
export function withNow(points: Point[], now: Point): Point[] {
  const last = points.at(-1);
  return now.value === null || (last && last.at >= now.at) ? points : [...points, now];
}

/** Stretches with values. A gap stays a gap, because a line across it would be made up. */
export function runs(points: Point[]): { at: number; value: number }[][] {
  const out: { at: number; value: number }[][] = [];
  let open = false;
  for (const { at, value } of points) {
    if (value === null) {
      open = false;
      continue;
    }
    if (!open) out.push([]);
    open = true;
    out.at(-1)!.push({ at, value });
  }
  return out;
}

export type Box = { left: number; right: number; top: number; bottom: number };

/** Places a time and a value inside `box`, in pixels. */
export function scale(points: Point[], top: number, box: Box) {
  const from = points[0]?.at ?? 0;
  const span = (points.at(-1)?.at ?? 0) - from || 1;
  return {
    x: (at: number) => box.left + ((at - from) / span) * (box.right - box.left),
    y: (value: number) => box.bottom - (value / top) * (box.bottom - box.top),
    /** The time at a place on the chart. */
    at: (x: number) => from + ((x - box.left) / (box.right - box.left)) * span,
  };
}

/** SVG paths for the line, and for the area below it. */
export function paths(points: Point[], s: Pick<ReturnType<typeof scale>, "x" | "y">): { line: string; area: string } {
  const n = (v: number) => Math.round(v * 10) / 10;
  const lines = runs(points).map((run) => {
    const line = run.map((p, i) => `${i ? "L" : "M"}${n(s.x(p.at))} ${n(s.y(p.value))}`).join("");
    // A lone point has no length, but a round line end still draws it as a dot.
    return { line: run.length > 1 ? line : `${line}h0`, from: n(s.x(run[0]!.at)), to: n(s.x(run.at(-1)!.at)) };
  });
  const floor = n(s.y(0));
  return {
    line: lines.map((l) => l.line).join(""),
    area: lines.map((l) => `${l.line}L${l.to} ${floor}L${l.from} ${floor}Z`).join(""),
  };
}

/** The point closest to a time. */
export function nearest(points: Point[], at: number): Point | null {
  let best: Point | null = null;
  for (const p of points) if (!best || Math.abs(p.at - at) < Math.abs(best.at - at)) best = p;
  return best;
}
