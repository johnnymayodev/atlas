// All server state for the signed-in app: the overview, running jobs, and
// power tasks. Components read from here and call these actions.
import { useCallback, useRef, useState } from "react";
import { api, type AptChoice, type AptMode, type CtStatus, type Overview, type PowerAction } from "@/lib/api";
import { isActive } from "@/lib/status";
import { usePoll } from "./use-poll";

const OVERVIEW_MS = 10_000;
const JOB_MS = 2_500;
const TASK_MS = 1_500;
/** The server re-checks a CT's images in the background after a job. */
const RECHECK_MS = 5_000;

export type PowerState = { action: PowerAction; upid: string | null; error: string | null };

/** The Atlas this page was loaded from. The page stays when Atlas updates itself, until it's reloaded. */
let pageVersion: string | null = null;

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export function useAtlas() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [checkingCtl, setCheckingCtl] = useState(false);
  const [ctlError, setCtlError] = useState<string | null>(null);
  const [checkingSetup, setCheckingSetup] = useState(false);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [jobErrors, setJobErrors] = useState<Record<number, string>>({});
  const [power, setPower] = useState<Record<number, PowerState>>({});
  const [powered, setPowered] = useState<Record<number, PowerAction>>({});
  const requests = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++requests.current;
    try {
      const next = await api.overview();
      if (mine !== requests.current) return; // a newer answer is on its way
      setOverview(next);
      setLoadError(null);
    } catch (err) {
      if (mine === requests.current) setLoadError(message(err));
    }
  }, []);

  usePoll("overview", OVERVIEW_MS, refresh);

  const check = async () => {
    setChecking(true);
    // An overview that was asked for before this is old news when it arrives.
    requests.current++;
    // Everything that reads the overview says so at once, not at the next poll.
    setOverview((o) => o && { ...o, checking: true });
    setCheckError(null);
    try {
      const next = await api.check();
      requests.current++;
      setOverview(next);
      setLoadError(null);
      setPowered({});
    } catch (err) {
      setCheckError(message(err));
      setOverview((o) => o && { ...o, checking: false });
    } finally {
      setChecking(false);
    }
  };

  const checkCtl = async () => {
    setCheckingCtl(true);
    setCtlError(null);
    try {
      await api.checkAtlasCtl();
      await refresh();
    } catch (err) {
      setCtlError(message(err));
    } finally {
      setCheckingCtl(false);
    }
  };

  const checkSetup = async () => {
    setCheckingSetup(true);
    setSetupError(null);
    try {
      const next = await api.checkSetup();
      requests.current++;
      setOverview(next);
      setLoadError(null);
    } catch (err) {
      setSetupError(message(err));
    } finally {
      setCheckingSetup(false);
    }
  };

  const applyJob = (status: CtStatus) =>
    setOverview(
      (o) =>
        o && {
          ...o,
          cts: o.cts.map((c) => (c.id === status.ct ? { ...c, job: status.job, restore: status.restore } : c)),
          vms: o.vms.map((v) => (v.id === status.ct ? { ...v, job: status.job } : v)),
        },
    );

  const running = [...(overview?.cts ?? []), ...(overview?.vms ?? [])].filter((c) => isActive(c.job)).map((c) => c.id);
  usePoll(running.length ? running.join() : null, JOB_MS, async () => {
    const done = await Promise.all(
      running.map(async (id) => {
        try {
          const status = await api.job(id);
          applyJob(status);
          setJobErrors(({ [id]: _, ...rest }) => rest);
          return !isActive(status.job);
        } catch (err) {
          setJobErrors((e) => ({ ...e, [id]: message(err) }));
          return false;
        }
      }),
    );
    if (done.some(Boolean)) {
      void refresh();
      setTimeout(refresh, RECHECK_MS);
    }
  });

  const tasks = Object.entries(power).filter(([, p]) => p.upid && !p.error);
  usePoll(tasks.length ? tasks.map(([, p]) => p.upid).join() : null, TASK_MS, async () => {
    for (const [key, p] of tasks) {
      const id = Number(key);
      const task = await api.task(p.upid ?? "");
      if (task.status !== "stopped") continue;
      // The new state first, so "Rebooted." never stands next to what was true before.
      await refresh();
      if (task.ok) {
        setPower(({ [id]: _, ...rest }) => rest);
        setPowered((s) => ({ ...s, [id]: p.action }));
      } else setPower((s) => ({ ...s, [id]: { ...p, error: task.exitstatus ?? "the task failed" } }));
    }
  });

  if (overview) pageVersion ??= overview.version;

  return {
    overview,
    /** Atlas has changed since this page was loaded. */
    outdated: overview !== null && overview.version !== pageVersion,
    loadError,
    checking,
    checkError,
    /** Asking the host which atlas-ctl it has, and why Atlas couldn't be asked to. */
    checkingCtl,
    ctlError,
    checkCtl,
    /** Looking at the setup again, and why Atlas couldn't be asked to. */
    checkingSetup,
    setupError,
    checkSetup,
    jobErrors,
    power,
    /** The last power action that went through, per CT, until the next one starts. */
    powered,
    refresh,
    check,
    dismissCheckError: () => setCheckError(null),
    dismissPowerError: (id: number) => setPower(({ [id]: _, ...rest }) => rest),
    // These throw, so the confirm dialog can show why it didn't work.
    update: async (id: number) => {
      await api.update(id);
      await refresh();
    },
    shrink: async (id: number, gib: number, confirmOutage: boolean) => {
      await api.shrink(id, gib, confirmOutage);
      await refresh();
    },
    apt: async (id: number, mode: AptMode, sudo: boolean) => {
      await api.apt(id, mode, sudo);
      await refresh();
    },
    /** Only throws when nothing was started. Otherwise the answer says what was. */
    aptMany: async (guests: AptChoice[]) => {
      const { results } = await api.aptMany(guests);
      await refresh();
      return results;
    },
    rollback: async (id: number) => {
      await api.rollback(id);
      await refresh();
    },
    keep: async (id: number) => {
      await api.finalize(id);
      await refresh();
    },
    setPowerState: async (id: number, action: PowerAction, confirmOutage: boolean) => {
      const { upid } = await api.power(id, action, confirmOutage);
      setPower((s) => ({ ...s, [id]: { action, upid, error: null } }));
      setPowered(({ [id]: _, ...rest }) => rest);
      await refresh();
    },
  };
}

export type Atlas = ReturnType<typeof useAtlas>;
