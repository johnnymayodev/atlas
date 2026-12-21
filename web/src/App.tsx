import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type Health = "checking" | "ok" | "down";

/** Placeholder shell. The real split-view UI is Part 6 of the plan. */
export function App() {
  const [health, setHealth] = useState<Health>("checking");

  const check = async () => {
    setHealth("checking");
    try {
      const res = await fetch("/api/health");
      setHealth(res.ok ? "ok" : "down");
    } catch {
      setHealth("down");
    }
  };

  useEffect(() => {
    void check();
  }, []);

  return (
    <main className="mx-auto flex max-w-xl flex-col gap-4 p-6">
      <h1 className="text-2xl font-bold">Atlas</h1>
      <div className="flex items-center gap-3 rounded-lg border bg-card p-4">
        <span
          className={
            health === "ok" ? "size-2 rounded-full bg-success" : health === "down" ? "size-2 rounded-full bg-destructive" : "size-2 rounded-full bg-muted-foreground"
          }
        />
        <span className="flex-1 text-sm">
          API {health === "ok" ? "is up" : health === "down" ? "is not answering" : "check in progress"}
        </span>
        <Button variant="outline" size="sm" onClick={check} disabled={health === "checking"}>
          Check again
        </Button>
      </div>
    </main>
  );
}
