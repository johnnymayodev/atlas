import { Meter as Primitive } from "@base-ui/react/meter";

/** A thin bar. Usage turns amber from 80% and red from 90%; `plain` is for shares that can't be too high. */
export function Meter({ value, label, plain }: { value: number; label: string; plain?: boolean }) {
  const color = plain || value < 80 ? "bg-series" : value < 90 ? "bg-warning-fill" : "bg-destructive-fill";
  return (
    <Primitive.Root value={value} aria-label={label}>
      <Primitive.Track className="h-1.5 overflow-hidden rounded-full bg-track">
        <Primitive.Indicator className={`rounded-full ${color}`} />
      </Primitive.Track>
    </Primitive.Root>
  );
}
