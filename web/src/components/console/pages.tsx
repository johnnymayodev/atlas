import type { ReactNode } from "react";
import { HostUsage } from "@/components/host-usage";
import { Facts, History, Section } from "@/components/parts";
import { RouteLink } from "@/components/route-link";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { ViewProps } from "@/components/view";
import type { Overview } from "@/lib/api";
import { ago, duration } from "@/lib/format";
import { type Page, pagePath } from "@/lib/route";
import { ctName, updateLists } from "@/lib/status";
import { CtGroups, CtRows } from "./ct-rows";
import { PageHeader, WithAside } from "./layout";

const RECENT = 5;

export const PAGE_TITLE: Record<Page, string> = { containers: "Containers", updates: "Updates", activity: "Activity", host: "Host" };

export function ConsolePage({ page, ...props }: ViewProps & { page: Page }) {
  return { containers: Containers, updates: Updates, activity: Activity, host: Host }[page](props);
}

function Containers(props: ViewProps) {
  const { overview, now, onAction } = props;
  return (
    <>
      <PageHeader title={PAGE_TITLE.containers} sub={checked(overview, now)} action={<CheckButton {...props} />} />
      <EnableNotice overview={overview} />
      <WithAside
        aside={
          <>
            <Section title="Host">
              <HostUsage host={overview.host} />
            </Section>
            <Section title="Recent activity" aside={overview.events.length > RECENT && <TextLink page="activity">See all</TextLink>}>
              <History events={overview.events.slice(0, RECENT)} now={now} name={nameIn(overview)} />
            </Section>
          </>
        }
      >
        {overview.cts.length ? (
          <CtGroups cts={overview.cts} onAction={onAction} />
        ) : (
          <Empty>
            {overview.proxmoxError ? "Atlas can't list the containers until it can read Proxmox." : "This host has no containers yet. New ones show up here."}
          </Empty>
        )}
      </WithAside>
    </>
  );
}

function Updates(props: ViewProps) {
  const { overview, now, onAction } = props;
  const { pending, unchecked } = updateLists(overview.cts);
  return (
    <>
      <PageHeader title={PAGE_TITLE.updates} sub={checked(overview, now)} action={<CheckButton {...props} />} />
      <EnableNotice overview={overview} />
      <div className="flex flex-col gap-8">
        {pending.length > 0 && <CtGroups cts={pending} onAction={onAction} />}
        {!pending.length && overview.dockerUpdatesEnabled && (
          <Empty>{overview.lastCheck === null ? "Press Check now to look for new images." : "The last check found no newer images."}</Empty>
        )}
        {unchecked.length > 0 && (
          <Section title="Couldn't check" aside={unchecked.length}>
            <CtRows cts={unchecked} onAction={onAction} />
          </Section>
        )}
      </div>
    </>
  );
}

function Activity({ overview, now }: ViewProps) {
  return (
    <>
      <PageHeader title={PAGE_TITLE.activity} sub="The latest checks, updates and power actions. A container's page goes back further." />
      <History events={overview.events} now={now} name={nameIn(overview)} />
    </>
  );
}

function Host({ overview, now }: ViewProps) {
  const { host, cts } = overview;
  const running = cts.filter((c) => c.status === "running").length;
  return (
    <>
      <PageHeader title={PAGE_TITLE.host} sub={host && `Up ${duration(host.uptime)}`} />
      <WithAside
        aside={
          <Section title="Details">
            <Facts
              items={[
                ["Containers", host && `${running} of ${cts.length} running`],
                ["Processor", host && host.cpuModel],
                ["Proxmox", host && host.pveVersion],
                ["Docker updates", overview.dockerUpdatesEnabled ? "Enabled" : "Not enabled"],
                ["Last check", overview.lastCheck === null ? null : ago(overview.lastCheck, now)],
              ]}
            />
          </Section>
        }
      >
        <Section title="Usage">
          <HostUsage host={host} />
        </Section>
      </WithAside>
    </>
  );
}

function CheckButton({ overview, atlas, onEnableUpdates }: ViewProps) {
  if (!overview.dockerUpdatesEnabled) return <Button onClick={onEnableUpdates}>Enable updates</Button>;
  return (
    <Button disabled={atlas.checking} onClick={atlas.check}>
      {atlas.checking ? "Checking…" : "Check now"}
    </Button>
  );
}

function EnableNotice({ overview }: { overview: Overview }) {
  if (overview.dockerUpdatesEnabled) return null;
  return (
    <Notice tone="info" className="mb-8">
      Image checks and one-click updates aren't connected yet. Enable updates gives you one command to run on your Proxmox host.
    </Notice>
  );
}

function checked(o: Overview, now: number) {
  if (!o.dockerUpdatesEnabled) return null;
  return o.lastCheck === null ? "Not checked for updates yet" : `Checked for updates ${ago(o.lastCheck, now)}`;
}

const nameIn = (o: Overview) => (id: number) => ctName(o.cts.find((c) => c.id === id) ?? { id, name: "" });

const Empty = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground">{children}</p>;

const TextLink = ({ page, children }: { page: Page; children: ReactNode }) => (
  <RouteLink
    to={pagePath(page)}
    className="rounded-sm text-sm underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-split:-my-3 max-split:py-3"
  >
    {children}
  </RouteLink>
);
