import { Button } from "@/components/ui/button";
import { ArrowDown, ArrowUp, Search } from "lucide-react";
import { type MouseEvent, useState } from "react";
import { CtRowActions } from "@/components/ct/ct-actions";
import { CtIcon } from "@/components/ct-icon";
import type { PageProps } from "@/components/page";
import { boxClass } from "@/components/parts";
import { CtLink } from "@/components/route-link";
import { RunState, StatusPill } from "@/components/status-pill";
import { Input } from "@/components/ui/input";
import { Meter } from "@/components/ui/meter";
import { Segmented } from "@/components/ui/segmented";
import { navigate } from "@/hooks/use-route";
import type { CtView, DiskThresholds } from "@/lib/api";
import { CT_FILTERS, type CtFilter, matchesCt, nextSort, type Sort, type SortKey, sortByAttention, sortCts } from "@/lib/ct-list";
import { LEVEL_TEXT, USAGE_LIMITS, usageLevel } from "@/lib/disk";
import { duration, percent } from "@/lib/format";
import { ctPath } from "@/lib/route";
import { type Checks, ctStatus, isBroken } from "@/lib/status";
import { cn } from "@/lib/utils";

/** Columns that go away as the table gets narrower. The narrowest shows them under the name. */
const COLUMNS: { key: SortKey; label: string; className?: string }[] = [
  { key: "name", label: "Container", className: "pl-4" },
  { key: "status", label: "Status" },
  { key: "updates", label: "Apps and updates" },
  { key: "cpu", label: "CPU", className: "hidden @3xl:table-cell" },
  { key: "mem", label: "Memory", className: "hidden @3xl:table-cell" },
  { key: "disk", label: "Disk", className: "hidden @4xl:table-cell" },
  { key: "uptime", label: "Uptime", className: "hidden @5xl:table-cell" },
];
const WIDE_CELL = "hidden @2xl:table-cell";
const WIDER_CELL = "hidden @3xl:table-cell";

/** The edge of a row whose disk is getting full. */
const ROW_MARK = {
  warning: "shadow-[inset_3px_0_0_var(--warning-fill)]",
  critical: "shadow-[inset_3px_0_0_var(--destructive-fill)]",
};

type Props = Pick<PageProps, "atlas" | "onAction"> & {
  cts: CtView[];
  /** When a disk counts as low. */
  limits: DiskThresholds;
  /** Whether there was a check yet. */
  checks: Checks;
  /** The one with its panel open. */
  open?: number;
  filter: CtFilter;
  onFilter: (filter: CtFilter) => void;
};

export function CtTable({ cts, limits, checks, open, filter, onFilter, atlas, onAction }: Props) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<Sort>(null);
  const has = CT_FILTERS.find((f) => f.id === filter)!.has;
  // What needs attention comes worst first, unless a column was picked.
  const shown = cts.filter((c) => has(c, limits) && matchesCt(c, query));
  const rows = !sort && filter === "attention" ? sortByAttention(shown, limits) : sortCts(shown, sort);

  // The whole row opens the container. The name is the link, for the keyboard and new tabs.
  const openRow = (e: MouseEvent, id: number) => {
    if ((e.target as Element).closest("a, button, [role=menu]") || !e.currentTarget.contains(e.target as Node)) return;
    if (!getSelection()?.isCollapsed) return; // copying an address
    navigate(ctPath(id));
  };

  return (
    <section aria-label="Containers" className={cn(boxClass, "@container overflow-hidden")}>
      <div id="ct-filters" className="flex scroll-mt-4 flex-wrap items-center gap-3 p-3">
        <label className="relative w-full @2xl:max-w-65 @2xl:min-w-40 @2xl:flex-1">
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name, ID, address or image"
            aria-label="Search containers"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="pl-8.5"
          />
        </label>
        <Segmented
          label="Filter"
          value={filter}
          options={CT_FILTERS.map((f) => {
            const n = cts.filter((c) => f.has(c, limits)).length;
            // The long one has a short name on phones, so four fit with two-digit counts.
            return { id: f.id, label: f.short ? <><span className="max-split:hidden">{f.label}</span><span className="split:hidden">{f.short}</span> {n}</> : `${f.label} ${n}` };
          })}
          onChange={onFilter}
          className="max-split:w-full max-split:*:flex-auto max-split:*:px-1"
        />
        <p role="status" className="ml-auto text-xs text-muted-foreground max-split:sr-only">
          {rows.length} of {cts.length}
        </p>
      </div>

      {rows.length === 0 ? (
        filter === "attention" && !query.trim() ? (
          <p className="flex flex-wrap items-center gap-3 border-t p-4 text-muted-foreground">
            No containers need attention.
            <Button variant="secondary" onClick={() => onFilter("all")}>
              Show all
            </Button>
          </p>
        ) : (
          <p className="border-t p-4 text-muted-foreground">No containers match. Clear the search or pick another filter.</p>
        )
      ) : (
        <table data-slot="ct-list" className="w-full">
          <thead className="hidden border-y bg-muted text-left text-xs text-muted-foreground @2xl:table-header-group">
            <tr>
              {COLUMNS.map((c) => (
                <th
                  key={c.key}
                  scope="col"
                  aria-sort={sort?.key === c.key ? (sort.desc ? "descending" : "ascending") : undefined}
                  className={cn("px-2.5 font-medium whitespace-nowrap", c.className)}
                >
                  <button
                    type="button"
                    onClick={() => setSort(nextSort(sort, c.key))}
                    className={cn("flex h-8.5 items-center gap-1 hover:text-foreground", sort?.key === c.key && "font-semibold text-foreground")}
                  >
                    {c.label}
                    {sort?.key === c.key && (sort.desc ? <ArrowDown aria-hidden className="size-3" /> : <ArrowUp aria-hidden className="size-3" />)}
                  </button>
                </th>
              ))}
              <th scope="col">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y @max-2xl:border-t">
            {rows.map((ct) => {
              const power = atlas.power[ct.id];
              const on = ct.status === "running";
              const disk = on ? percent(ct.disk, ct.maxdisk) : null;
              const low = usageLevel(disk, limits);
              // The edge is red for anything broken, not only a full disk.
              const mark = isBroken(ct) ? "critical" : low;
              const state = <RunState ct={ct} doing={power && !power.error ? power.action : null} />;
              const updates = <StatusPill status={ctStatus(ct, checks)} />;
              return (
                <tr
                  key={ct.id}
                  onClick={(e) => openRow(e, ct.id)}
                  className={cn("h-11.5 cursor-pointer hover:bg-muted", ct.id === open && "bg-selected hover:bg-selected")}
                >
                  <td className={cn("py-1.5 pr-2.5 pl-4", mark && ROW_MARK[mark])}>
                    <div className="flex items-center gap-2.5">
                      <CtIcon ct={ct} className="size-4 text-muted-foreground" />
                      <div className="min-w-0">
                        <p className="flex items-baseline gap-2">
                          <CtLink ct={ct} className="wrap-anywhere" />
                          <span className="text-xs text-muted-foreground">{ct.id}</span>
                        </p>
                        <p className="flex flex-wrap gap-x-3 @2xl:hidden">
                          {state}
                          {updates}
                        </p>
                        {low && <p className={cn("font-semibold @4xl:hidden", LEVEL_TEXT[low])}>Disk {disk}% full</p>}
                      </div>
                    </div>
                  </td>
                  <td className={cn("px-2.5", WIDE_CELL)}>{state}</td>
                  <td className={cn("px-2.5", WIDE_CELL)}>{updates}</td>
                  <td className={cn("px-2.5", WIDER_CELL)}>{on && ct.cpu !== null ? `${Math.round(ct.cpu * 100)}%` : <None />}</td>
                  <td className={cn("px-2.5", WIDER_CELL)}>
                    <Use label="Memory" pct={on ? percent(ct.mem, ct.maxmem) : null} limits={USAGE_LIMITS} />
                  </td>
                  <td className="hidden px-2.5 @4xl:table-cell">
                    <Use label="Disk" pct={disk} limits={limits} />
                  </td>
                  <td className="hidden px-2.5 whitespace-nowrap @5xl:table-cell">{on && ct.uptime !== null ? duration(ct.uptime) : <None />}</td>
                  <td className="w-px pr-3 pl-1">
                    <CtRowActions ct={ct} atlas={atlas} onAction={onAction} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

const None = () => <span className="text-muted-foreground">–</span>;

/** With `limits`, the number is marked too when it's too high. */
function Use({ label, pct, limits }: { label: string; pct: number | null; limits?: DiskThresholds }) {
  if (pct === null) return <None />;
  const level = limits ? usageLevel(pct, limits) : null;
  return (
    <div className="grid min-w-23 grid-cols-[minmax(2.5rem,1fr)_2rem] items-center gap-2">
      <Meter value={pct} label={label} limits={limits} />
      <span className={cn("text-right text-xs", level && ["font-semibold", LEVEL_TEXT[level]])}>{pct}%</span>
    </div>
  );
}
