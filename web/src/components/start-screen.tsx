// What shows when there is no page to show: sign-in, loading, and no answer.
import type { ReactNode } from "react";
import { Glass } from "@/components/ui/glass";
import { Notice } from "@/components/ui/notice";

/** A glass card in the middle of the window, over a light of its own. */
export function StartScreen({ children }: { children: ReactNode }) {
  return (
    <main id="main" tabIndex={-1} className="isolate grid min-h-dvh place-items-center overflow-clip p-4 outline-none">
      <div className="relative w-full max-w-sm">
        {/* Centered on the card's corner, however tall the card is. */}
        <div aria-hidden className="start-light absolute top-4 left-8 -z-10 size-150 -translate-1/2" />
        <Glass variant="clear" lens className="rounded-2xl p-6">
          {children}
        </Glass>
      </div>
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
