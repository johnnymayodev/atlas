import type {
  AptChoice,
  AptMode,
  AptPlan,
  AptStart,
  AtlasCtlView,
  CtDetail,
  CtStatus,
  CtView,
  EventView,
  History,
  HistoryRange,
  JobStarted,
  Overview,
  PairingStart,
  PowerAction,
  ShrinkPlan,
  TaskStatus,
  VmView,
} from "../../../server/src/api-types";
import { NO_DISK_REPORT } from "./disk";

export type * from "../../../server/src/api-types";

/** What a history is of, as its path in the API. */
export type HistoryOf = "host" | `${"cts" | "vms"}/${number}`;

export class ApiError extends Error {
  constructor(
    message: string,
    /** 0 when Atlas didn't answer at all. */
    readonly status: number,
    /** What atlas-ctl's answer was, if the error comes from it. */
    readonly kind?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

let onSignedOut: () => void = () => {};

/** Called whenever the API says the session is gone. */
export function setSignedOutHandler(handler: () => void) {
  onSignedOut = handler;
}

/** Nothing answered at all, unlike an error that Atlas sent. */
export const NOT_ANSWERING = "Atlas isn't answering. Check that its container is running.";

async function request(path: string, init?: RequestInit): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(NOT_ANSWERING, 0);
  }
  if (res.ok) return res;
  const body = (await res.json().catch(() => null)) as { error?: string; kind?: string } | null;
  if (res.status === 401 && path !== "/api/login") onSignedOut();
  // Atlas's own errors are JSON. A bare 502 to 504 is a proxy in front of it, saying Atlas is away.
  if (!body?.error && res.status >= 502 && res.status <= 504) throw new ApiError(NOT_ANSWERING, 0);
  throw new ApiError(body?.error ?? `Atlas answered with an error (${res.status}).`, res.status, body?.kind);
}

const get = async <T>(path: string) => (await (await request(path)).json()) as T;

const post = async <T>(path: string, body?: unknown) =>
  (await (
    await request(path, {
      method: "POST",
      ...(body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    })
  ).json()) as T;

/** Atlas had a CT's job and restore point in `managed` before it could shrink disks. */
type OlderCt = Omit<CtView, "job" | "restore"> & Partial<Pick<CtView, "job" | "restore">>;
/** Atlas only had the disks of VMs before it listed them and could update their packages. */
type OlderVm = Omit<VmView, keyof typeof OLDER_VM> & Partial<VmView>;
type OlderOverview = Omit<Overview, "vms" | "vmsError" | "disk" | "atlasCtl" | "setup" | "proxmoxSetUp" | "checking" | "cts"> &
  Partial<Omit<Overview, "vms" | "cts">> & { cts: OlderCt[]; vms?: OlderVm[] };

const OLDER_VM = { cpu: null, cpus: null, mem: null, maxmem: null, uptime: null, job: null };
const NO_CTL: AtlasCtlView = { state: "checking", reason: null, checkedAt: null, pairedAt: null };

export function withJob(ct: OlderCt): CtView {
  const before = ct.managed as Partial<Pick<CtView, "job" | "restore">> | null;
  return { ...ct, job: ct.job ?? before?.job ?? null, restore: ct.restore ?? before?.restore ?? null };
}

export const api = {
  session: () => get<{ authenticated: boolean; passwordSet: boolean }>("/api/session"),
  setupPassword: (password: string) => post<{ ok: true }>("/api/setup-password", { password }),
  login: (password: string) => post<{ ok: true }>("/api/login", { password }),
  logout: () => post<{ ok: true }>("/api/logout"),
  /** With defaults for what an older Atlas leaves out. After a rollback, the page of the newer one is still open. */
  overview: async (): Promise<Overview> => {
    const o = await get<OlderOverview>("/api/overview");
    return { vmsError: null, disk: NO_DISK_REPORT, atlasCtl: NO_CTL, setup: [], proxmoxSetUp: true, checking: false, ...o, cts: o.cts.map(withJob), vms: (o.vms ?? []).map((vm) => ({ ...OLDER_VM, ...vm })) };
  },
  check: () => post<Overview>("/api/check"),
  checkSetup: () => post<Overview>("/api/setup/check"),
  checkAtlasCtl: () => post<AtlasCtlView>("/api/atlas-ctl/check"),
  pairStart: () => post<PairingStart>("/api/pair/start"),
  pairManual: (hostKey: string) => post<{ ok: true }>("/api/pair/manual", { hostKey }),
  ct: (id: number) => get<CtDetail>(`/api/cts/${id}`),
  /** The latest events of one CT or VM. */
  events: async (id: number) => (await get<{ events: EventView[] }>(`/api/events?limit=50&ct=${id}`)).events,
  history: (of: HistoryOf, range: HistoryRange) => get<History>(`/api/${of}/history?range=${range}`),
  /** Also for a VM, like the log. */
  job: (id: number) => get<CtStatus>(`/api/cts/${id}/job`),
  log: async (id: number) => (await request(`/api/cts/${id}/log`)).text(),
  update: (id: number) => post<JobStarted>(`/api/cts/${id}/update`),
  /** What a shrink could do. Takes a few seconds: atlas-ctl looks into the container. */
  shrinkPlan: (id: number) => get<ShrinkPlan>(`/api/cts/${id}/shrink`),
  shrink: (id: number, gib: number, confirmOutage: boolean) => post<JobStarted>(`/api/cts/${id}/shrink`, { gib, confirmOutage }),
  /** Whether sudo can be used there. Takes a few seconds: atlas-ctl looks into the container or VM. */
  aptPlan: (id: number) => get<AptPlan>(`/api/guests/${id}/apt`),
  /** Run apt in a container or a VM. */
  apt: (id: number, mode: AptMode, sudo: boolean) => post<JobStarted>(`/api/guests/${id}/apt`, { mode, sudo }),
  /** The same in several at once. Answers for each whether it started. */
  aptMany: (guests: AptChoice[]) => post<{ results: AptStart[] }>("/api/guests/apt", { guests }),
  rollback: (id: number) => post<JobStarted>(`/api/cts/${id}/rollback`),
  finalize: (id: number) => post<{ ok: true }>(`/api/cts/${id}/finalize`),
  power: (id: number, action: PowerAction, confirmOutage: boolean) =>
    post<{ upid: string }>(`/api/cts/${id}/power`, { action, confirmOutage }),
  task: (upid: string) => get<TaskStatus>(`/api/tasks/${encodeURIComponent(upid)}`),
};
