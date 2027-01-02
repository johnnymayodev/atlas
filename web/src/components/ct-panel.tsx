import type { ReactNode } from "react";
import { CtIcon } from "@/components/ct-icon";
import { CtCallout } from "@/components/ct/ct-callout";
import { CtFacts, CtRunning } from "@/components/ct/ct-facts";
import { CtHistory } from "@/components/ct/ct-history";
import { CtImages } from "@/components/ct/ct-images";
import { CtJob } from "@/components/ct/ct-job";
import { CtPower } from "@/components/ct/ct-power";
import { CtUsage } from "@/components/ct/ct-usage";
import type { PageProps } from "@/components/page";
import { Panel } from "@/components/panel";
import { Section } from "@/components/parts";
import { SelfNotices } from "@/components/self-notices";
import { SystemPackages } from "@/components/system-packages";
import { canOfferApt, canOfferShrink, ctName, isActive } from "@/lib/status";

/** One container, over the page it was opened from. */
export function CtPanel({ id, onClose, notice, ...props }: PageProps & { id: number; onClose: () => void; notice?: ReactNode }) {
  const { overview, atlas, now, onAction, onEnableUpdates } = props;
  const ct = overview.cts.find((c) => c.id === id);

  if (!ct) {
    return (
      <Panel key={id} title={`CT ${id}`} onClose={onClose}>
        <p className="text-muted-foreground">
          {overview.proxmoxError
            ? `Atlas can't tell whether there's a container with ID ${id} until it can read Proxmox.`
            : `There's no container with ID ${id}.`}
        </p>
      </Panel>
    );
  }
  const power = atlas.power[id];
  const powering = power !== undefined && !power.error;
  const images = (
    <Section title="Images">
      <CtImages ct={ct} />
    </Section>
  );
  return (
    <Panel key={id} icon={<CtIcon ct={ct} />} title={ctName(ct)} sub={<CtRunning ct={ct} />} working={isActive(ct.job)} onClose={onClose}>
      {ct.self && (
        <div className="flex flex-col gap-3 empty:hidden">
          <SelfNotices overview={overview} atlas={atlas} />
        </div>
      )}
      {notice && <div className="*:mb-0">{notice}</div>}
      <CtCallout ct={ct} atlas={atlas} now={now} onAction={onAction} onEnableUpdates={onEnableUpdates} />
      {ct.job && <CtJob ct={ct} error={atlas.jobErrors[id]} />}
      <Section title="Power">
        <CtPower ct={ct} atlas={atlas} onAction={onAction} />
      </Section>
      {/* What Atlas manages is here for its apps, so they come before the charts. */}
      {ct.managed && images}
      {overview.dockerUpdatesEnabled && ct.status !== null && (
        <SystemPackages
          blocked={
            ct.status !== "running"
              ? "Start the container to update its packages."
              : ct.restore
                ? "Keep or roll back first. Then you can update its packages."
                : null
          }
          disabled={powering || !canOfferApt(ct, true)}
          onUpdate={() => onAction({ kind: "apt", id })}
        />
      )}
      <CtUsage
        ct={ct}
        now={now}
        range={props.range}
        onRange={props.onRange}
        limits={overview.disk.thresholds}
        onShrink={canOfferShrink(ct, overview.dockerUpdatesEnabled) && !powering ? () => onAction({ kind: "shrink", id }) : undefined}
      />
      {!ct.managed && images}
      <Section title="Details">
        <CtFacts ct={ct} />
      </Section>
      <Section title="Activity">
        <CtHistory ct={ct} powering={powering} now={now} />
      </Section>
    </Panel>
  );
}
