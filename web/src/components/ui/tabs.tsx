import { Tabs as Primitive } from "@base-ui/react/tabs";
import { cn } from "@/lib/utils";

const Tabs = Primitive.Root;

function TabsList({ className, ...props }: Primitive.List.Props) {
  return (
    <Primitive.List
      data-slot="tabs-list"
      className={cn(
        "flex w-full max-w-full overflow-x-auto rounded-full bg-fill p-1 [scrollbar-width:none] split:inline-flex split:w-auto",
        className,
      )}
      {...props}
    />
  );
}

function TabsTab({ className, ...props }: Primitive.Tab.Props) {
  return (
    <Primitive.Tab
      data-slot="tabs-tab"
      className={cn(
        "flex h-11 flex-auto items-center justify-center rounded-full px-3 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-active:bg-primary data-active:font-semibold data-active:text-primary-foreground split:h-9 split:px-5",
        className,
      )}
      {...props}
    />
  );
}

function TabsPanel({ className, ...props }: Primitive.Panel.Props) {
  return (
    <Primitive.Panel
      data-slot="tabs-panel"
      className={cn("outline-none focus-visible:ring-2 focus-visible:ring-ring", className)}
      {...props}
    />
  );
}

export { Tabs, TabsList, TabsPanel, TabsTab };
