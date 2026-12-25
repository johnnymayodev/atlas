import { Button } from "@/components/ui/button";
import type { ViewProps } from "@/components/view";

export function SignOut({ onSignOut, signOutError, className }: Pick<ViewProps, "onSignOut" | "signOutError"> & { className?: string }) {
  return (
    <div>
      <Button variant="ghost" className={className} onClick={onSignOut}>
        Sign out
      </Button>
      {signOutError && (
        <p role="alert" className="px-3 text-sm">
          {signOutError}
        </p>
      )}
    </div>
  );
}
