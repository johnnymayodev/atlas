import { UsageBar } from "@/components/parts";
import { RouteLink } from "@/components/route-link";
import type { Overview, VmView } from "@/lib/api";
import { NO_USAGE } from "@/lib/disk";
import { bytes, percent } from "@/lib/format";
import { pagePath } from "@/lib/route";

/** How full each filesystem of a VM is, when its guest agent answers. Otherwise why that isn't known. */
export function VmDisks({ vm, overview: { disk, setup } }: { vm: VmView; overview: Overview }) {
  if (vm.usage === "live") {
    return vm.filesystems.map((fs) => {
      const pct = percent(fs.used, fs.total);
      return <UsageBar key={fs.mount} label={fs.mount} text={`${pct}%, ${bytes(fs.used)} of ${bytes(fs.total)}`} pct={pct} limits={disk.thresholds} />;
    });
  }
  const canFix = (vm.usage === "no-agent" || vm.usage === "no-permission") && setup.some((i) => i.id === "vm-disks" && i.state === "optional");
  return (
    <p className="text-muted-foreground">
      {NO_USAGE[vm.usage]}{" "}
      {canFix && (
        <RouteLink to={pagePath("settings")} className="rounded-xs underline max-split:inline-block max-split:py-2">
          How to set it up
        </RouteLink>
      )}
    </p>
  );
}
