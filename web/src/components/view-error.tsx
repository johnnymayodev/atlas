import { Component, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { setView } from "@/hooks/use-view";

/** The map loads when it's opened, which can fail. Offers the console then. */
export class ViewError extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  override render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main id="main" tabIndex={-1} className="mx-auto flex min-h-dvh max-w-md flex-col justify-center p-4 outline-none">
        <Notice
          tone="bad"
          role="alert"
          actions={
            <>
              <Button size="sm" onClick={() => setView("console")}>
                Open the console
              </Button>
              <Button size="sm" variant="secondary" onClick={() => location.reload()}>
                Reload
              </Button>
            </>
          }
        >
          The map couldn't be shown. Atlas may be restarting or was just updated.
        </Notice>
      </main>
    );
  }
}
