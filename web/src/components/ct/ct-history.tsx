import { useEffect, useState } from "react";
import { History } from "@/components/parts";
import { Notice } from "@/components/ui/notice";
import { api, type CtView, type EventView, type Job, type VmView } from "@/lib/api";

const jobKey = (job: Job | null) => [job?.kind, job?.started, job?.status, job?.resolution].join();
const ctEvents = (id: number) => api.ct(id).then((d) => d.events);

export function CtHistory({ ct, powering, now }: {
  ct: CtView;
  /** A power task runs or has just failed. */
  powering: boolean;
  now: number;
}) {
  return <GuestHistory id={ct.id} load={ctEvents} changed={[jobKey(ct.job), ct.restore?.name, powering].join()} now={now} />;
}

export const VmHistory = ({ vm, now }: { vm: VmView; now: number }) => (
  <GuestHistory id={vm.id} load={api.events} changed={jobKey(vm.job)} now={now} empty="Nothing yet. Package updates show up here." />
);

type Source = {
  id: number;
  load: (id: number) => Promise<EventView[]>;
  /** Another value when something happened to the guest, to load them again. */
  changed: string;
};

function GuestHistory({ now, empty, ...source }: Source & { now: number; empty?: string }) {
  const { list, error } = useEvents(source);
  if (error) return <Notice tone="warn">{error}</Notice>;
  return list && <History events={list} now={now} empty={empty} />;
}

function useEvents({ id, load, changed }: Source) {
  const [state, setState] = useState<{ id: number; list: EventView[] | null; error: string | null }>({ id, list: null, error: null });
  useEffect(() => {
    let stale = false;
    load(id).then(
      (list) => !stale && setState({ id, list, error: null }),
      (err: Error) => !stale && setState({ id, list: null, error: err.message }),
    );
    return () => {
      stale = true;
    };
  }, [id, load, changed]);
  return state.id === id ? state : { list: null, error: null };
}
