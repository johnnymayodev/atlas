import { Autocomplete } from "@base-ui/react/autocomplete";
import { Check, CircleArrowUp, type LucideIcon, Monitor, Search, Undo2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { PAGE_ICON } from "@/components/nav";
import { CtIcon } from "@/components/ct-icon";
import { POWER_ICON } from "@/components/ct/ct-power";
import { StatusPill } from "@/components/status-pill";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle, isDialogOpen } from "@/components/ui/dialog";
import { pageFocus } from "@/components/page";
import type { Atlas } from "@/hooks/use-atlas";
import { navigate } from "@/hooks/use-route";
import type { CtView, VmView } from "@/lib/api";
import { type Command, type CommandGroup, findCommands } from "@/lib/commands";
import { cn } from "@/lib/utils";
import { type Checks, checksOf, type ConfirmRequest, ctStatus } from "@/lib/status";

const isMac = /mac|iphone|ipad/i.test(navigator.platform);
export const SEARCH_KEYS = isMac ? "⌘ K" : "Ctrl K";

type Props = {
  cts: CtView[];
  vms: VmView[];
  atlas: Atlas;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens the confirm dialog. */
  onAction: (a: ConfirmRequest) => void;
};

/** Goes to a container, a VM or a page, or asks to run an action. Ctrl K or Cmd K opens it. */
export function QuickSearch({ open, onOpenChange, onAction, ...props }: Props) {
  const picked = useRef<Command["type"] | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "k") return;
      e.preventDefault(); // some browsers use it for their address bar
      // Never on top of another dialog, such as a confirm.
      if (!open && isDialogOpen()) return;
      picked.current = null;
      onOpenChange(!open);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onOpenChange]);

  const pick = (command: Command) => {
    picked.current = command.type;
    onOpenChange(false);
    if (command.type === "action") onAction(command.action);
    else navigate(command.path);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        picked.current = null;
        onOpenChange(next);
      }}
    >
      <DialogContent
        // To the new page, to the confirm dialog, or back to where it was.
        finalFocus={() => (picked.current === "action" ? false : picked.current ? pageFocus() : true)}
        className="inset-x-3.5 top-3.5 mx-auto max-w-155 split:top-[12dvh]"
      >
        <DialogTitle className="sr-only">Quick search</DialogTitle>
        <Results {...props} onPick={pick} />
      </DialogContent>
    </Dialog>
  );
}

function Results({ cts, vms, atlas, onPick }: Pick<Props, "cts" | "vms" | "atlas"> & { onPick: (c: Command) => void }) {
  const [query, setQuery] = useState("");
  const powering = new Set(Object.entries(atlas.power).flatMap(([id, p]) => (p.error ? [] : [Number(id)])));
  const groups = findCommands(cts, vms, powering, query);

  return (
    <Autocomplete.Root
      inline
      open
      mode="none" // findCommands filters
      autoHighlight="always"
      keepHighlight
      items={groups}
      itemToStringValue={(c: Command) => c.label}
      value={query}
      onValueChange={(value, { reason }) => reason !== "item-press" && setQuery(value)}
    >
      <div className="flex items-center gap-3 border-b pr-2 pl-4">
        <Search aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />
        <Autocomplete.Input
          aria-label="Search containers, VMs, pages and actions"
          placeholder="Go to a container or VM, or run an action"
          enterKeyHint="go"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="h-13 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
        />
        <DialogClose render={<Button variant="ghost" size="icon" aria-label="Close search" />}>
          <X aria-hidden className="size-5" />
        </DialogClose>
      </div>
      <Autocomplete.Empty>
        <p className="px-4 py-5 text-muted-foreground">Nothing matches. Try a name, an ID or an image.</p>
      </Autocomplete.Empty>
      <Autocomplete.List className="max-h-[50dvh] scroll-py-2 overflow-y-auto overscroll-contain p-2 outline-none data-empty:hidden split:max-h-105">
        {(group: CommandGroup) => (
          <Autocomplete.Group key={group.label} items={group.items} className="pb-2 last:pb-0">
            <Autocomplete.GroupLabel className="px-3 py-1.5 text-xs text-muted-foreground">{group.label}</Autocomplete.GroupLabel>
            <Autocomplete.Collection>
              {(command: Command) => (
                <Autocomplete.Item
                  key={command.id}
                  value={command}
                  onClick={() => onPick(command)}
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md px-3 py-1.5 outline-none select-none data-highlighted:bg-muted"
                >
                  <Row command={command} checks={atlas.overview ? checksOf(atlas.overview) : "checked"} />
                </Autocomplete.Item>
              )}
            </Autocomplete.Collection>
          </Autocomplete.Group>
        )}
      </Autocomplete.List>
    </Autocomplete.Root>
  );
}

const ACTION_ICON: Record<Exclude<ConfirmRequest["kind"], "power">, LucideIcon> = { update: CircleArrowUp, rollback: Undo2, keep: Check };

function Row({ command: c, checks }: { command: Command; checks: Checks }) {
  if (c.type === "ct" || c.type === "vm") {
    return (
      <>
        {c.type === "ct" ? <CtIcon ct={c.ct} className="size-4.5 text-muted-foreground" /> : <Monitor aria-hidden className="size-4.5 shrink-0 text-muted-foreground" />}
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{c.label}</span>
          <span className="block truncate text-xs text-muted-foreground">{c.detail}</span>
        </span>
        {c.type === "ct" && <StatusPill status={ctStatus(c.ct, checks)} />}
      </>
    );
  }
  const Icon = c.type === "page" ? PAGE_ICON[c.page] : c.action.kind === "power" ? POWER_ICON[c.action.action] : ACTION_ICON[c.action.kind];
  // Force stop is red here as it is everywhere else.
  const risky = c.type === "action" && c.action.kind === "power" && c.action.action === "stop";
  return (
    <>
      <Icon aria-hidden className={cn("size-4.5 shrink-0", risky ? "text-destructive" : "text-muted-foreground")} />
      <span className={cn("min-w-0 truncate font-medium", risky && "text-destructive")}>{c.label}</span>
    </>
  );
}
