import type { PageProps } from "@/components/page";
import { boxClass, History, PageHeader } from "@/components/parts";
import { PAGE_TITLE } from "@/lib/route";
import { cn } from "@/lib/utils";

export const ActivityPage = ({ overview, now }: PageProps) => (
  <>
    <PageHeader title={PAGE_TITLE.activity} sub="The latest events. A container's or VM's own list goes back further." />
    <div className={cn(boxClass, "p-4")}>
      <History events={overview.events} now={now} cts={overview.cts} vms={overview.vms} />
    </div>
  </>
);
