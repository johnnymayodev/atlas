import { useState } from "react";
import { api, type HistoryOf, type HistoryPoint, type HistoryRange } from "@/lib/api";
import { usePoll } from "./use-poll";

/** As often as Atlas has a new point for each range, but at least every 5 minutes. */
const EVERY_MS: Record<HistoryRange, number> = { hour: 60_000, day: 300_000, week: 300_000 };

export type HistoryState = { points: HistoryPoint[] | null; error: string | null };
const NOTHING: HistoryState = { points: null, error: null };

/** Past CPU and memory use of a CT, a VM or the host. */
export function useHistory(of: HistoryOf, range: HistoryRange): HistoryState {
  const key = `${of}-${range}`;
  const [state, setState] = useState<HistoryState & { key: string }>({ key, ...NOTHING });
  usePoll(key, EVERY_MS[range], async () => {
    try {
      const { points } = await api.history(of, range);
      setState({ key, points, error: null });
    } catch (err) {
      // Keeps an older line, as long as it's of the same thing.
      setState((s) => ({ key, points: s.key === key ? s.points : null, error: (err as Error).message }));
    }
  });
  // Never the last guest's line under the name of this one.
  return state.key === key ? state : NOTHING;
}
