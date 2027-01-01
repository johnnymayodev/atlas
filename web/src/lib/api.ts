import type {
  CtDetail,
  CtStatus,
  History,
  HistoryRange,
  JobStarted,
  Overview,
  PairingStart,
  PowerAction,
  TaskStatus,
} from "../../../server/src/api-types";
import { NO_DISK_REPORT } from "./disk";

export type * from "../../../server/src/api-types";

export class ApiError extends Error {
  constructor(
    message: string,
    /** 0 when Atlas didn't answer at all. */
    readonly status: number,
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
  const body = (await res.json().catch(() => null)) as { error?: string } | null;
  if (res.status === 401 && path !== "/api/login") onSignedOut();
  throw new ApiError(body?.error ?? `Atlas answered with an error (${res.status}).`, res.status);
}

const get = async <T>(path: string) => (await (await request(path)).json()) as T;

const post = async <T>(path: string, body?: unknown) =>
  (await (
    await request(path, {
      method: "POST",
      ...(body !== undefined && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
    })
  ).json()) as T;

export const api = {
  session: () => get<{ authenticated: boolean; passwordSet: boolean }>("/api/session"),
  setupPassword: (password: string) => post<{ ok: true }>("/api/setup-password", { password }),
  login: (password: string) => post<{ ok: true }>("/api/login", { password }),
  logout: () => post<{ ok: true }>("/api/logout"),
  /** With defaults for what an older Atlas leaves out. After a rollback, the page of the newer one is still open. */
  overview: async (): Promise<Overview> => ({
    vms: [],
    vmsError: null,
    disk: NO_DISK_REPORT,
    ...(await get<Omit<Overview, "vms" | "vmsError" | "disk"> & Partial<Overview>>("/api/overview")),
  }),
  check: () => post<Overview>("/api/check"),
  pairStart: () => post<PairingStart>("/api/pair/start"),
  pairManual: (hostKey: string) => post<{ ok: true }>("/api/pair/manual", { hostKey }),
  ct: (id: number) => get<CtDetail>(`/api/cts/${id}`),
  /** Null is the host. */
  history: (id: number | null, range: HistoryRange) =>
    get<History>(`/api/${id === null ? "host" : `cts/${id}`}/history?range=${range}`),
  job: (id: number) => get<CtStatus>(`/api/cts/${id}/job`),
  log: async (id: number) => (await request(`/api/cts/${id}/log`)).text(),
  update: (id: number) => post<JobStarted>(`/api/cts/${id}/update`),
  rollback: (id: number) => post<JobStarted>(`/api/cts/${id}/rollback`),
  finalize: (id: number) => post<{ ok: true }>(`/api/cts/${id}/finalize`),
  power: (id: number, action: PowerAction, confirmOutage: boolean) =>
    post<{ upid: string }>(`/api/cts/${id}/power`, { action, confirmOutage }),
  task: (upid: string) => get<TaskStatus>(`/api/tasks/${encodeURIComponent(upid)}`),
};
