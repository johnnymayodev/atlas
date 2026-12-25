import { CtCallout } from "@/components/ct/ct-callout";
import { CtFacts, CtRunning } from "@/components/ct/ct-facts";
import { CtHistory } from "@/components/ct/ct-history";
import { CtImages } from "@/components/ct/ct-images";
import { CtJob } from "@/components/ct/ct-job";
import { CtPower } from "@/components/ct/ct-power";
import { CtUsage } from "@/components/ct/ct-usage";
import type { CtProps } from "@/components/ct/types";
import { Section } from "@/components/parts";
import { RouteLink } from "@/components/route-link";
import { StatusPill } from "@/components/status-pill";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@/components/ui/tabs";
import { navigate } from "@/hooks/use-route";
import { CT_TABS, type CtTab, ctPath, pagePath } from "@/lib/route";
import { ctName, ctStatus, isActive } from "@/lib/status";
import { PageHeader, WithAside } from "./layout";

const TAB_LABEL: Record<CtTab, string> = { overview: "Overview", images: "Images", updates: "Updates", power: "Power" };

export function CtPage({ tab, now, ...props }: CtProps & { tab: CtTab; now: number }) {
  const { ct, atlas } = props;
  const job = <CtJob ct={ct} error={atlas.jobErrors[ct.id]} />;
  return (
    <>
      <nav aria-label="Breadcrumb" className="mb-1 flex gap-2 text-sm text-muted-foreground">
        <RouteLink
          to={pagePath("containers")}
          className="rounded-sm underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-split:-my-3 max-split:py-3"
        >
          Containers
        </RouteLink>
        <span aria-hidden>/</span>
        <span className="truncate">{ctName(ct)}</span>
      </nav>
      <PageHeader title={ctName(ct)} sub={<CtRunning ct={ct} />} action={<StatusPill status={ctStatus(ct)} />} />
      <Tabs value={tab} onValueChange={(next: CtTab) => navigate(ctPath(ct.id, next), { keepScroll: true })}>
        <TabsList className="mb-7">
          {CT_TABS.map((t) => (
            <TabsTab key={t} value={t}>
              {TAB_LABEL[t]}
            </TabsTab>
          ))}
        </TabsList>
        <TabsPanel value="overview">
          <WithAside
            aside={
              <Section title="Details">
                <CtFacts ct={ct} />
              </Section>
            }
          >
            <CtCallout {...props} now={now} />
            {isActive(ct.managed?.job) && job}
            <Section title="Usage">
              <CtUsage ct={ct} />
            </Section>
            <Section title="History">
              <CtHistory ct={ct} powering={atlas.power[ct.id] !== undefined} now={now} />
            </Section>
          </WithAside>
        </TabsPanel>
        <TabsPanel value="images">
          <CtImages ct={ct} />
        </TabsPanel>
        <TabsPanel value="updates" className="flex flex-col gap-8">
          <CtCallout {...props} now={now} />
          {ct.managed?.job ? job : <p className="text-sm text-muted-foreground">No update has run here yet.</p>}
        </TabsPanel>
        <TabsPanel value="power">
          <CtPower {...props} />
        </TabsPanel>
      </Tabs>
    </>
  );
}
