import { Meter as Primitive } from "@base-ui/react/meter";

/** A thin usage bar: neutral, amber from 70%, red from 85%. */
export function Meter({ value, label }: { value: number; label: string }) {
  const color = value >= 85 ? "bg-destructive" : value >= 70 ? "bg-warning" : "bg-foreground";
  return (
    <Primitive.Root value={value} aria-label={label}>
      <Primitive.Track className="h-2 overflow-hidden rounded-full bg-fill">
        <Primitive.Indicator className={`rounded-full ${color}`} />
      </Primitive.Track>
    </Primitive.Root>
  );
}
