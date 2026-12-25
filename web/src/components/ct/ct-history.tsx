import { useEffect, useState } from "react";
import { History } from "@/components/parts";
import { Notice } from "@/components/ui/notice";
import { api, type CtView, type EventView } from "@/lib/api";

export function CtHistory({ ct, powering, now }: {
  ct: CtView;
  /** A power task runs or has just failed. */
  powering: boolean;
  now: number;
}) {
  const { list, error } = useEvents(ct, powering);
  if (error) return <Notice tone="warn">{error}</Notice>;
  return list && <History events={list} now={now} />;
}

/** The CT's events, reloaded when something happened to it. */
function useEvents(ct: CtView, powering: boolean) {
  const [state, setState] = useState<{ id: number; list: EventView[] | null; error: string | null }>({
    id: ct.id,
    list: null,
    error: null,
  });
  const job = ct.managed?.job;
  const changed = [job?.kind, job?.started, job?.status, job?.resolution, ct.managed?.restore?.name, powering].join();
  useEffect(() => {
    let stale = false;
    api.ct(ct.id).then(
      (d) => !stale && setState({ id: ct.id, list: d.events, error: null }),
      (err: Error) => !stale && setState({ id: ct.id, list: null, error: err.message }),
    );
    return () => {
      stale = true;
    };
  }, [ct.id, changed]);
  return state.id === ct.id ? state : { list: null, error: null };
}
