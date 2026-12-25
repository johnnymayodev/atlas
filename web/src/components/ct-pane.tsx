import { CtCallout } from "@/components/ct/ct-callout";
import { CtSubtitle } from "@/components/ct/ct-facts";
import { CtHistory } from "@/components/ct/ct-history";
import { CtImages } from "@/components/ct/ct-images";
import { CtJob } from "@/components/ct/ct-job";
import { CtPower } from "@/components/ct/ct-power";
import type { CtProps } from "@/components/ct/types";
import { CtUsage } from "@/components/ct/ct-usage";
import { StatusPill } from "@/components/status-pill";
import { ctName, ctStatus, isActive } from "@/lib/status";
import { Section } from "./parts";

export function CtPane({ ct, atlas, now, onAction }: CtProps & { now: number }) {
  const active = isActive(ct.managed?.job);
  const job = <CtJob ct={ct} error={atlas.jobErrors[ct.id]} />;
  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <h1 className="text-xl font-semibold wrap-anywhere">{ctName(ct)}</h1>
            <StatusPill status={ctStatus(ct)} />
          </div>
          <CtSubtitle ct={ct} />
        </div>
        <CtPower ct={ct} atlas={atlas} onAction={onAction} />
      </header>
      <CtCallout ct={ct} atlas={atlas} now={now} onAction={onAction} />
      {active && job}
      <Section title="Usage">
        <CtUsage ct={ct} />
      </Section>
      <Section title="Images">
        <CtImages ct={ct} />
      </Section>
      {!active && job}
      <Section title="History">
        <CtHistory ct={ct} powering={atlas.power[ct.id] !== undefined} now={now} />
      </Section>
    </div>
  );
}
