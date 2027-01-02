import { X } from "lucide-react";
import { type ReactNode, type Ref, useEffect, useRef } from "react";
import { CtIcon } from "@/components/ct-icon";
import { CtCallout } from "@/components/ct/ct-callout";
import { CtFacts, CtRunning } from "@/components/ct/ct-facts";
import { CtHistory } from "@/components/ct/ct-history";
import { CtImages } from "@/components/ct/ct-images";
import { CtJob } from "@/components/ct/ct-job";
import { CtPower } from "@/components/ct/ct-power";
import { CtUsage } from "@/components/ct/ct-usage";
import type { PageProps } from "@/components/page";
import { Section } from "@/components/parts";
import { SelfNotices } from "@/components/self-notices";
import { Button } from "@/components/ui/button";
import { isDialogOpen } from "@/components/ui/dialog";
import { canOfferApt, canOfferShrink, ctName, isActive } from "@/lib/status";

/** One container, over the page it was opened from. On phones it covers the page. */
export function CtPanel({ id, onClose, notice, ...props }: PageProps & { id: number; onClose: () => void; notice?: ReactNode }) {
  const { overview, atlas, now, onAction, onEnableUpdates } = props;
  const ct = overview.cts.find((c) => c.id === id);

  const body = useRef<HTMLDivElement>(null);
  const working = !!ct?.job && isActive(ct.job);

  useEffect(() => document.getElementById("panel-title")?.focus({ preventScroll: true }), [id]);

  // A job's progress is at the top, and "Shrink disk" and "Update packages" are further down.
  useEffect(() => {
    if (working) body.current?.scrollTo({ top: 0 });
  }, [id, working]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape first closes what is open on top, or leaves a field.
      if (e.key !== "Escape" || e.defaultPrevented || isDialogOpen() || document.querySelector("[role=menu]") || e.target instanceof HTMLInputElement) return;
      onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!ct) {
    return (
      <Frame title={`CT ${id}`} onClose={onClose}>
        <p className="text-muted-foreground">
          {overview.proxmoxError
            ? `Atlas can't tell whether there's a container with ID ${id} until it can read Proxmox.`
            : `There's no container with ID ${id}.`}
        </p>
      </Frame>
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
    <Frame key={id} icon={<CtIcon ct={ct} />} title={ctName(ct)} sub={<CtRunning ct={ct} />} bodyRef={body} onClose={onClose}>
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
        <Section title="System packages">
          <p className="text-sm text-muted-foreground">
            {ct.status !== "running"
              ? "Start the container to update its packages."
              : ct.restore
                ? "Keep or roll back first. Then you can update its packages."
                : "Gets new package lists and upgrades what's installed, with apt. For Debian, Ubuntu and the like."}
          </p>
          <div>
            <Button variant="secondary" disabled={powering || !canOfferApt(ct, true)} onClick={() => onAction({ kind: "apt", id })}>
              Update packages
            </Button>
          </div>
        </Section>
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
    </Frame>
  );
}

function Frame({ icon, title, sub, bodyRef, onClose, children }: {
  icon?: ReactNode;
  title: string;
  sub?: ReactNode;
  bodyRef?: Ref<HTMLDivElement>;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <aside
      data-slot="ct-panel"
      aria-labelledby="panel-title"
      className="fixed inset-y-0 right-0 z-30 flex w-full flex-col border-input bg-card split:w-110 split:border-l split:shadow-[-12px_0_32px_#0002]"
    >
      <header className="flex items-center gap-3 border-b px-5 py-3.5">
        {icon && <span className="grid size-9 shrink-0 place-items-center rounded-md bg-track text-muted-foreground">{icon}</span>}
        <div className="min-w-0 flex-1">
          <h2 id="panel-title" tabIndex={-1} className="text-lg/6 font-semibold wrap-anywhere outline-none">
            {title}
          </h2>
          {sub}
        </div>
        <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
          <X aria-hidden className="size-4.5" />
        </Button>
      </header>
      <div ref={bodyRef} className="min-h-0 flex-1 divide-y overflow-y-auto overscroll-contain *:px-5 *:py-4">
        {children}
      </div>
    </aside>
  );
}
