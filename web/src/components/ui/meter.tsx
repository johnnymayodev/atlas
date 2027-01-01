import { Meter as Primitive } from "@base-ui/react/meter";
import type { DiskThresholds } from "@/lib/api";
import { USAGE_LIMITS, usageLevel } from "@/lib/disk";

const FILL = { warning: "bg-warning-fill", critical: "bg-destructive-fill" };

/** A thin bar. Usage turns amber and then red at its limits; `plain` is for shares that can't be too high. */
export function Meter({ value, label, plain, limits = USAGE_LIMITS }: {
  value: number;
  label: string;
  plain?: boolean;
  limits?: DiskThresholds;
}) {
  const level = plain ? null : usageLevel(value, limits);
  const color = level ? FILL[level] : "bg-series";
  return (
    <Primitive.Root value={value} aria-label={label}>
      <Primitive.Track className="h-1.5 overflow-hidden rounded-full bg-track">
        <Primitive.Indicator className={`rounded-full ${color}`} />
      </Primitive.Track>
    </Primitive.Root>
  );
}
