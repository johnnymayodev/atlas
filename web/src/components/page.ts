import type { Atlas } from "@/hooks/use-atlas";
import type { HistoryRange, Overview } from "@/lib/api";
import type { ActionRequest } from "@/lib/status";

/** What the app hands to a page and to the container panel. They show data; App.tsx owns it and the dialogs. */
export type PageProps = {
  overview: Overview;
  atlas: Atlas;
  now: number;
  /** How far back the charts go. Shared, so the host and the containers show the same time. */
  range: HistoryRange;
  onRange: (range: HistoryRange) => void;
  /** Opens the confirm dialog. */
  onAction: (a: ActionRequest) => void;
  onEnableUpdates: () => void;
  /** Shows the command that updates atlas-ctl. */
  onUpdateCtl: () => void;
};

/** Where the keyboard goes on after opening something: the container panel, or the page itself. */
export const pageFocus = () => document.getElementById("panel-title") ?? document.getElementById("main");
