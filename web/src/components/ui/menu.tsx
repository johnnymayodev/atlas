import { Menu as Primitive } from "@base-ui/react/menu";
import { cn } from "@/lib/utils";

const Menu = Primitive.Root;
const MenuTrigger = Primitive.Trigger;

function MenuContent({ children }: { children: React.ReactNode }) {
  return (
    <Primitive.Portal>
      <Primitive.Positioner align="end" sideOffset={4} className="z-50 outline-none">
        <Primitive.Popup data-slot="menu" className="min-w-40 rounded-md border border-input bg-card p-1 shadow-lg outline-none">
          {children}
        </Primitive.Popup>
      </Primitive.Positioner>
    </Primitive.Portal>
  );
}

function MenuItem({ className, ...props }: Primitive.Item.Props) {
  return (
    <Primitive.Item
      className={cn(
        "flex h-11 cursor-pointer items-center gap-2.5 rounded-sm px-2.5 text-sm outline-none select-none data-disabled:cursor-not-allowed data-disabled:opacity-50 data-highlighted:bg-muted split:h-8",
        className,
      )}
      {...props}
    />
  );
}

export { Menu, MenuContent, MenuItem, MenuTrigger };
