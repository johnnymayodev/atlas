import { useEffect, useRef } from "react";

/**
 * Run `fn` now and then `everyMs` after each run ends, so slow answers never
 * pile up. Pauses while the tab is hidden and runs at once when it's back.
 * `key` restarts it; a null key stops it.
 */
export function usePoll(key: string | null, everyMs: number, fn: () => Promise<unknown>) {
  const latest = useRef(fn);
  useEffect(() => {
    latest.current = fn;
  });
  useEffect(() => {
    if (key === null) return;
    let stopped = false;
    let busy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      if (stopped || busy || document.hidden) return;
      busy = true;
      clearTimeout(timer);
      try {
        await latest.current();
      } catch {
        // Each caller shows its own errors.
      }
      busy = false;
      if (!stopped) timer = setTimeout(run, everyMs);
    };
    void run();
    document.addEventListener("visibilitychange", run);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", run);
    };
  }, [key, everyMs]);
}
