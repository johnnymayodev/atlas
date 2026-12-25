import type { ReactNode } from "react";
import { CheckButton, checkedText, EnableNotice } from "@/components/check-updates";
import { HostFacts, HostUsage } from "@/components/host-usage";
import { History, Section } from "@/components/parts";
import { PageLink } from "@/components/route-link";
import type { ViewProps } from "@/components/view";
import { duration } from "@/lib/format";
import { PAGE_TITLE, type Page } from "@/lib/route";
import { ctNames, updateLists } from "@/lib/status";
import { CtGroups, CtRows } from "./ct-rows";
import { PageHeader, WithAside } from "./layout";

const RECENT = 5;

export function ConsolePage({ page, ...props }: ViewProps & { page: Page }) {
  return { containers: Containers, updates: Updates, activity: Activity, host: Host }[page](props);
}

function Containers(props: ViewProps) {
  const { overview, now, onAction } = props;
  return (
    <>
      <PageHeader title={PAGE_TITLE.containers} sub={checkedText(overview, now)} action={<CheckButton {...props} />} />
      <EnableNotice overview={overview} className="mb-8" />
      <WithAside
        aside={
          <>
            <Section title="Host">
              <HostUsage host={overview.host} />
            </Section>
            <Section title="Recent activity" aside={overview.events.length > RECENT && <PageLink page="activity">See all</PageLink>}>
              <History events={overview.events.slice(0, RECENT)} now={now} name={ctNames(overview.cts)} />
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
      <PageHeader title={PAGE_TITLE.updates} sub={checkedText(overview, now)} action={<CheckButton {...props} />} />
      <EnableNotice overview={overview} className="mb-8" />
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
      <History events={overview.events} now={now} name={ctNames(overview.cts)} />
    </>
  );
}

function Host({ overview, now }: ViewProps) {
  const { host } = overview;
  return (
    <>
      <PageHeader title={PAGE_TITLE.host} sub={host && `Up ${duration(host.uptime)}`} />
      <WithAside
        aside={
          <Section title="Details">
            <HostFacts overview={overview} now={now} />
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

const Empty = ({ children }: { children: ReactNode }) => <p className="text-muted-foreground">{children}</p>;
