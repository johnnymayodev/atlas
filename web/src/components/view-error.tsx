import { Component, type ReactNode } from "react";
import { StartError } from "@/components/start-screen";
import { Button } from "@/components/ui/button";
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
      <StartError
        actions={
          <>
            <Button variant="secondary" onClick={() => location.reload()}>
              Reload
            </Button>
            <Button onClick={() => setView("console")}>Open the console</Button>
          </>
        }
      >
        The map couldn't be shown. Atlas may be restarting or was just updated.
      </StartError>
    );
  }
}
