import { Autocomplete } from "@base-ui/react/autocomplete";
import { Check, CircleArrowUp, type LucideIcon, Search, Undo2, X } from "lucide-react";
import { type ComponentProps, useEffect, useRef, useState } from "react";
import { PAGE_ICON } from "@/components/console/nav";
import { CtIcon } from "@/components/ct-icon";
import { POWER_ICON } from "@/components/ct/ct-power";
import { StatusPill } from "@/components/status-pill";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle, isDialogOpen } from "@/components/ui/dialog";
import { pageFocus } from "@/components/view";
import { VIEW_ICON } from "@/components/view-switch";
import type { Atlas } from "@/hooks/use-atlas";
import { navigate } from "@/hooks/use-route";
import { setView, useView } from "@/hooks/use-view";
import type { CtView } from "@/lib/api";
import { type Command, type CommandGroup, findCommands } from "@/lib/commands";
import { type ActionRequest, ctStatus } from "@/lib/status";
import { cn } from "@/lib/utils";

const isMac = /mac|iphone|ipad/i.test(navigator.platform);
const SEARCH_KEYS = isMac ? "⌘ K" : "Ctrl K";

type Props = {
  cts: CtView[];
  atlas: Atlas;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Opens the confirm dialog. */
  onAction: (a: ActionRequest) => void;
};

/** Goes to a container or a page, or asks to run an action. Ctrl K or Cmd K opens it. */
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
    else if (command.type === "view") setView(command.view);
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

function Results({ cts, atlas, onPick }: Pick<Props, "cts" | "atlas"> & { onPick: (c: Command) => void }) {
  const [query, setQuery] = useState("");
  const view = useView();
  const powering = new Set(Object.entries(atlas.power).flatMap(([id, p]) => (p.error ? [] : [Number(id)])));
  const groups = findCommands(cts, powering, query, view);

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
      <div className="flex items-center gap-3 border-b border-fill-strong pr-2 pl-5">
        <Search aria-hidden className="size-5 shrink-0" />
        <Autocomplete.Input
          aria-label="Search containers, pages and actions"
          placeholder="Go to a container or run an action"
          enterKeyHint="go"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className="h-15 min-w-0 flex-1 bg-transparent text-lg outline-none placeholder:text-muted-foreground"
        />
        <DialogClose render={<Button variant="ghost" size="icon" aria-label="Close search" />}>
          <X aria-hidden className="size-5" />
        </DialogClose>
      </div>
      <Autocomplete.Empty>
        <p className="px-5 py-6 text-muted-foreground">Nothing matches. Try a name, an ID or an image.</p>
      </Autocomplete.Empty>
      <Autocomplete.List className="max-h-[50dvh] scroll-py-2 overflow-y-auto overscroll-contain p-2 outline-none data-empty:hidden split:max-h-105">
        {(group: CommandGroup) => (
          <Autocomplete.Group key={group.label} items={group.items} className="pb-2 last:pb-0">
            <Autocomplete.GroupLabel className="px-3 py-2 text-sm text-muted-foreground">{group.label}</Autocomplete.GroupLabel>
            <Autocomplete.Collection>
              {(command: Command) => (
                <Autocomplete.Item
                  key={command.id}
                  value={command}
                  onClick={() => onPick(command)}
                  className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md px-3 py-1.5 outline-none select-none data-highlighted:bg-fill"
                >
                  <Row command={command} />
                </Autocomplete.Item>
              )}
            </Autocomplete.Collection>
          </Autocomplete.Group>
        )}
      </Autocomplete.List>
    </Autocomplete.Root>
  );
}

const ACTION_ICON: Record<Exclude<ActionRequest["kind"], "power">, LucideIcon> = { update: CircleArrowUp, rollback: Undo2, keep: Check };

function Row({ command: c }: { command: Command }) {
  if (c.type === "ct") {
    return (
      <>
        <CtIcon ct={c.ct} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{c.label}</span>
          <span className="block truncate text-sm text-muted-foreground tabular-nums">{c.detail}</span>
        </span>
        <StatusPill status={ctStatus(c.ct)} />
      </>
    );
  }
  const Icon = c.type === "page" ? PAGE_ICON[c.page] : c.type === "view" ? VIEW_ICON[c.view] : c.action.kind === "power" ? POWER_ICON[c.action.action] : ACTION_ICON[c.action.kind];
  return (
    <>
      <Icon aria-hidden className="size-5 shrink-0" />
      <span className="min-w-0 truncate font-medium">{c.label}</span>
    </>
  );
}

/** Looks like a search field, but opens quick search. */
export function SearchButton({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      aria-keyshortcuts="Control+K Meta+K"
      className={cn(
        "flex h-11 items-center gap-3 rounded-full bg-fill px-3.5 text-muted-foreground outline-none hover:bg-fill-strong focus-visible:ring-2 focus-visible:ring-foreground",
        className,
      )}
      {...props}
    >
      <Search aria-hidden className="size-5 shrink-0" />
      Quick search
      <kbd aria-hidden className="ml-auto font-sans text-sm">
        {SEARCH_KEYS}
      </kbd>
    </button>
  );
}
