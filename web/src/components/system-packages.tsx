import { Section } from "@/components/parts";
import { Button } from "@/components/ui/button";

/** "Update packages" in the panel of a container or a VM. */
export function SystemPackages({ blocked, disabled, onUpdate }: {
  /** What has to happen first. */
  blocked: string | null;
  disabled: boolean;
  onUpdate: () => void;
}) {
  return (
    <Section title="System packages">
      <p className="text-sm text-muted-foreground">
        {blocked ?? "Gets new package lists and upgrades what's installed, with apt. For Debian, Ubuntu and the like."}
      </p>
      <div>
        <Button variant="secondary" disabled={disabled} onClick={onUpdate}>
          Update packages
        </Button>
      </div>
    </Section>
  );
}
