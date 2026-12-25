import { Cpu, X } from "lucide-react";
import type { ReactNode } from "react";
import { CheckButton, checkedText, EnableNotice } from "@/components/check-updates";
import { CtIcon } from "@/components/ct-icon";
import { CtCallout } from "@/components/ct/ct-callout";
import { CtFacts, CtRunning } from "@/components/ct/ct-facts";
import { CtHistory } from "@/components/ct/ct-history";
import { CtImages } from "@/components/ct/ct-images";
import { CtJob } from "@/components/ct/ct-job";
import { CtPower } from "@/components/ct/ct-power";
import { CtUsage } from "@/components/ct/ct-usage";
import { HostFacts, HostUsage } from "@/components/host-usage";
import { History, Section } from "@/components/parts";
import { PageLink } from "@/components/route-link";
import { SignOut } from "@/components/sign-out";
import { Button } from "@/components/ui/button";
import { Glass } from "@/components/ui/glass";
import { Notice } from "@/components/ui/notice";
import type { ViewProps } from "@/components/view";
import type { CtView } from "@/lib/api";
import { duration } from "@/lib/format";
import { PAGE_TITLE } from "@/lib/route";
import { ctName, ctNames } from "@/lib/status";

const RECENT = 5;

type PanelProps = ViewProps & { onClose: () => void };

/** Next to the map, or a sheet from below on phones. */
export function MapPanel(props: PanelProps) {
  const { route, overview } = props;
  if (route.page !== "ct") return <HostPanel {...props} />;
  const ct = overview.cts.find((c) => c.id === route.id);
  if (ct) return <CtPanel {...props} ct={ct} />;
  return (
    <Frame title={`CT ${route.id}`} onClose={props.onClose}>
      <Notice tone="idle">
        {overview.proxmoxError
          ? `Atlas can't tell whether there's a container with ID ${route.id} until it can read Proxmox.`
          : `There's no container with ID ${route.id}.`}
      </Notice>
    </Frame>
  );
}

function CtPanel({ ct, atlas, now, onAction, onClose }: PanelProps & { ct: CtView }) {
  const props = { ct, atlas, onAction };
  return (
    <Frame icon={<CtIcon ct={ct} className="size-6" />} title={ctName(ct)} sub={<CtRunning ct={ct} />} onClose={onClose}>
      <CtCallout {...props} now={now} />
      <CtJob ct={ct} error={atlas.jobErrors[ct.id]} />
      <Section title="Usage">
        <CtUsage ct={ct} />
      </Section>
      <Section title="Images">
        <CtImages ct={ct} />
      </Section>
      <Section title="Power">
        <CtPower {...props} />
      </Section>
      <Section title="Details">
        <CtFacts ct={ct} />
      </Section>
      <Section title="History">
        <CtHistory ct={ct} powering={atlas.power[ct.id] !== undefined} now={now} />
      </Section>
    </Frame>
  );
}

function HostPanel(props: PanelProps) {
  const { route, overview, now, onClose } = props;
  const name = ctNames(overview.cts);
  const icon = <Cpu aria-hidden className="size-6 shrink-0" />;
  if (route.page === "activity") {
    return (
      <Frame icon={icon} title={PAGE_TITLE.activity} sub={<PageLink page="host" keepScroll>Host</PageLink>} onClose={onClose}>
        <History events={overview.events} now={now} name={name} />
      </Frame>
    );
  }
  return (
    <Frame icon={icon} title={PAGE_TITLE.host} sub={overview.host && `Up ${duration(overview.host.uptime)}`} onClose={onClose}>
      <EnableNotice overview={overview} />
      <Section title="Usage">
        <HostUsage host={overview.host} />
      </Section>
      <Section title="Details">
        <HostFacts overview={overview} now={now} />
      </Section>
      <Section
        title="Recent activity"
        aside={
          overview.events.length > RECENT && (
            <PageLink page="activity" keepScroll>
              See all
            </PageLink>
          )
        }
      >
        <History events={overview.events.slice(0, RECENT)} now={now} name={name} />
      </Section>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CheckButton {...props} />
        <SignOut {...props} />
        {checkedText(overview, now) && <p className="w-full text-sm text-muted-foreground">{checkedText(overview, now)}</p>}
      </div>
    </Frame>
  );
}

function Frame({ icon, title, sub, onClose, children }: {
  icon?: ReactNode;
  title: string;
  sub?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Glass
      variant="thick"
      render={<aside aria-labelledby="panel-title" />}
      className="map-panel fixed inset-x-2 bottom-2 z-30 flex max-h-[86dvh] flex-col overflow-hidden rounded-2xl duration-200 motion-safe:transition-transform split:inset-y-5 split:right-5 split:left-auto split:max-h-none split:w-110 max-split:starting:translate-y-full split:starting:translate-x-[105%]"
    >
      <header className="flex items-center gap-3.5 px-5 pt-5 pb-4">
        {icon}
        <div className="min-w-0 flex-1">
          <h2 id="panel-title" tabIndex={-1} className="text-2xl/7 font-semibold wrap-anywhere outline-none">
            {title}
          </h2>
          {sub && <div className="text-sm text-muted-foreground">{sub}</div>}
        </div>
        <Button variant="secondary" size="icon" aria-label="Close panel" className="self-start" onClick={onClose}>
          <X aria-hidden className="size-5" />
        </Button>
      </header>
      <div className="@container flex min-h-0 flex-col gap-8 overflow-y-auto overscroll-contain px-5 pb-6 [&>*]:shrink-0">{children}</div>
    </Glass>
  );
}
