import type { ActionRequest } from "@/lib/status";
import type { Atlas } from "@/hooks/use-atlas";
import type { CtView } from "@/lib/api";

/** What the pieces of a container's panel and row need. */
export type CtProps = {
  ct: CtView;
  atlas: Atlas;
  /** Opens the confirm dialog. Nothing here changes a container by itself. */
  onAction: (a: ActionRequest) => void;
};
