// What shows when there is no page to show: sign-in, loading, and no answer.
import type { ReactNode } from "react";
import { Notice } from "@/components/ui/notice";

/** A card in the middle of the window. */
export function StartScreen({ children }: { children: ReactNode }) {
  return (
    <main id="main" tabIndex={-1} className="grid min-h-dvh place-items-center p-4 outline-none">
      <div className="w-full max-w-sm rounded-lg border bg-card p-6">{children}</div>
    </main>
  );
}

/** Something went wrong, and `actions` are the way out. */
export function StartError({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <StartScreen>
      <Notice tone="bad" role="alert">
        {children}
      </Notice>
      {actions && <div className="mt-4 flex flex-wrap gap-2 *:flex-1">{actions}</div>}
    </StartScreen>
  );
}

/** Plain text without the card, because it's often gone in a blink. */
export function StartLoading({ children }: { children: ReactNode }) {
  return <main className="grid min-h-dvh place-items-center p-4 text-sm text-muted-foreground">{children}</main>;
}
