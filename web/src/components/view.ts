import type { Atlas } from "@/hooks/use-atlas";
import type { Overview } from "@/lib/api";
import type { Route } from "@/lib/route";
import type { ActionRequest } from "@/lib/status";

/** What the app hands to a view. A view shows data; App.tsx owns the dialogs. */
export type ViewProps = {
  route: Route;
  overview: Overview;
  atlas: Atlas;
  now: number;
  /** Opens the confirm dialog. */
  onAction: (a: ActionRequest) => void;
  onEnableUpdates: () => void;
  onSearch: () => void;
  onSignOut: () => void;
  signOutError: string | null;
};
