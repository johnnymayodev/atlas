// Proxmox VE API client: list CTs and VMs, read their status, power them on and off,
// and follow the task a power action starts. Authenticates with the
// privilege-separated token (its role allows audit and power only) and verifies
// the host's certificate against the cluster CA.
// See docs/proxmox-api.md.
import type { HistoryPoint, HistoryRange, PowerAction, TaskStatus, VmFilesystem } from "./api-types";

/** Which CTs get extra care, from ATLAS_SELF_CT and ATLAS_CRITICAL_CTS. */
export type PowerPolicy = {
  /** The CT Atlas itself runs in. Atlas never powers it off or reboots it. */
  selfCt: number | null;
  /** CTs whose stop, shutdown or reboot needs a second confirm. */
  criticalCts: readonly number[];
};

/** Why this CT needs a second confirm, or null when it doesn't. */
export function outageWarning(policy: PowerPolicy, vmid: number): string | null {
  return policy.criticalCts.includes(vmid)
    ? `CT ${vmid} is marked as critical. Other services may stop working while it's down.`
    : null;
}

export const POWER_ACTIONS = ["start", "shutdown", "stop", "reboot"] as const satisfies readonly PowerAction[];
export const HISTORY_RANGES = ["hour", "day", "week"] as const satisfies readonly HistoryRange[];
export type { PowerAction };

export type CtSummary = {
  vmid: number;
  name: string;
  /** `running` or `stopped` (Proxmox may report others, passed through). */
  status: string;
  cpus: number;
  /** CPU load, 0..1 of the cores the CT has (PVE divides by `cpus`). */
  cpu: number;
  mem: number;
  maxmem: number;
  swap: number;
  maxswap: number;
  disk: number;
  maxdisk: number;
  /** Seconds. 0 when stopped. */
  uptime: number;
};

export type VmSummary = {
  vmid: number;
  name: string;
  status: string;
  cpus: number;
  /** CPU load, 0..1 of the VM's cores. */
  cpu: number;
  /** What the VM took from the host, at most `maxmem`. It can include the guest's own file cache. */
  mem: number;
  maxmem: number;
  /** Size of the boot disk. Proxmox can't see how much of it is in use. */
  maxdisk: number;
  /** Seconds. 0 when stopped. */
  uptime: number;
};

export type { TaskStatus };

export type NodeStatus = {
  /** CPU load, 0..1 across all threads. */
  cpu: number;
  cpus: number;
  cpuModel: string;
  memUsed: number;
  memTotal: number;
  uptime: number;
  pveVersion: string;
};

export type StorageStatus = {
  storage: string;
  /** e.g. `lvmthin`, `zfspool` or `dir`. */
  type: string;
  used: number;
  total: number;
  avail: number;
  active: boolean;
};

export type ProxmoxOptions = {
  /** e.g. `https://192.0.2.10:8006`. Must be https. */
  baseUrl: string;
  /** Node name. When omitted or null, auto-detected from `GET /nodes`. */
  node?: string | null;
  /** `user@realm!tokenname` */
  tokenId: string;
  tokenSecret: string;
  /** Optional cluster CA PEM (`/etc/pve/pve-root-ca.pem`). When omitted, LAN self-signed certs are accepted. */
  ca?: string | null;
  power: PowerPolicy;
  /** Per request. Default 15 s. */
  timeoutMs?: number;
  fetch?: (input: string, init?: RequestInit & { tls?: { ca?: string; rejectUnauthorized?: boolean } }) => Promise<Response>;
};

/** The API answered with an error, or couldn't be reached. Never contains the token. */
export class ProxmoxError extends Error {
  constructor(
    message: string,
    /** HTTP status, or 0 when the request didn't complete. */
    readonly status: number,
    /** What's wrong with the setup, where the status doesn't say. */
    readonly problem: "unreachable" | "certificate" | "node" | null = null,
  ) {
    super(message);
    this.name = "ProxmoxError";
  }
}

/** A power action Atlas refuses by policy before any request is made. */
export class PowerGuardError extends Error {
  constructor(
    message: string,
    readonly code: "self" | "confirm-required",
  ) {
    super(message);
    this.name = "PowerGuardError";
  }
}

const STORAGE_RE = /^[A-Za-z][A-Za-z0-9._-]{0,62}$/;
const VMID_RE = /^[1-9][0-9]{2,8}$/;
const NODE_RE = /^[A-Za-z0-9][A-Za-z0-9.-]{0,62}$/;
export const TOKEN_ID_RE = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+![A-Za-z0-9._-]+$/;
const TOKEN_SECRET_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UPID_RE = /^UPID:[A-Za-z0-9.-]+:[0-9A-F]{8}:[0-9A-F]{8,16}:[0-9A-F]{8}:[a-z0-9]+:[^:\s]*:[^:\s]+:$/;

function checkVmid(vmid: number): string {
  const s = String(vmid);
  if (!Number.isInteger(vmid) || !VMID_RE.test(s)) throw new Error(`bad CT id ${vmid}`);
  return s;
}

/**
 * Policy for power actions, checked before any request. `start` is always
 * allowed. Atlas never stops, shuts down or reboots its own CT (it would cut
 * itself off mid-request). Critical CTs need `confirmOutage`.
 */
export function checkPowerGuard(policy: PowerPolicy, vmid: number, action: PowerAction, confirmOutage = false): void {
  if (action === "start") return;
  if (vmid === policy.selfCt) {
    throw new PowerGuardError(`Atlas runs in CT ${vmid} and won't ${action} it. Use the Proxmox UI.`, "self");
  }
  checkOutage(policy, vmid, confirmOutage);
}

/** A shrink turns the CT off for minutes, and Atlas couldn't follow one of its own CT. */
export function checkShrinkGuard(policy: PowerPolicy, vmid: number, confirmOutage: boolean): void {
  if (vmid === policy.selfCt) throw new PowerGuardError(`Atlas runs in CT ${vmid} and can't shrink its own disk.`, "self");
  checkOutage(policy, vmid, confirmOutage);
}

function checkOutage(policy: PowerPolicy, vmid: number, confirmOutage: boolean): void {
  const warning = outageWarning(policy, vmid);
  if (warning && !confirmOutage) throw new PowerGuardError(warning, "confirm-required");
}

const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
const str = (v: unknown) => (typeof v === "string" ? v : "");

/** How far each range goes back, and the slot its rows are averaged into, in seconds. */
const HISTORY: Record<HistoryRange, { span: number; slot: number }> = {
  hour: { span: 3600, slot: 60 },
  day: { span: 86_400, slot: 300 },
  week: { span: 604_800, slot: 1800 },
};

/**
 * Proxmox's rrddata rows as evenly sized averages, oldest first. A day comes as
 * 1440 rows, more than a chart can show. Rows without a value stay as gaps, and
 * rows older than the range (kept from before a Proxmox 9 upgrade) are dropped.
 */
export function toHistory(rows: unknown[], range: HistoryRange, memField: "mem" | "memused"): HistoryPoint[] {
  const { span, slot } = HISTORY[range];
  const slots = new Map<number, { cpu: number[]; mem: number[] }>();
  for (const raw of rows) {
    const r = (raw ?? {}) as Record<string, unknown>;
    const time = Number(r.time);
    if (!Number.isFinite(time) || time <= 0) continue;
    const at = Math.floor(time / slot) * slot;
    const into = slots.get(at) ?? { cpu: [], mem: [] };
    slots.set(at, into);
    if (typeof r.cpu === "number" && Number.isFinite(r.cpu)) into.cpu.push(r.cpu);
    const mem = r[memField];
    if (typeof mem === "number" && Number.isFinite(mem)) into.mem.push(mem);
  }
  const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
  const times = [...slots.keys()].sort((a, b) => a - b);
  const from = (times.at(-1) ?? 0) - span;
  return times
    .filter((at) => at >= from)
    .map((at) => {
      const { cpu, mem } = slots.get(at)!;
      const bytes = mean(mem);
      return { at: at * 1000, cpu: mean(cpu), mem: bytes === null ? null : Math.round(bytes) };
    });
}

/** A VM's `mem` can have QEMU's own overhead in it, and then be more than the VM has. As in `listVms`. */
function capMem(raw: unknown): unknown {
  const r = (raw ?? {}) as Record<string, unknown>;
  return typeof r.mem === "number" && typeof r.maxmem === "number" && r.maxmem > 0 ? { ...r, mem: Math.min(r.mem, r.maxmem) } : raw;
}

function toCt(raw: unknown): CtSummary | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const vmid = typeof r.vmid === "string" ? Number(r.vmid) : r.vmid;
  if (typeof vmid !== "number" || !Number.isInteger(vmid)) return null;
  return {
    vmid,
    name: str(r.name),
    status: str(r.status) || "unknown",
    cpus: num(r.cpus),
    cpu: num(r.cpu),
    mem: num(r.mem),
    maxmem: num(r.maxmem),
    swap: num(r.swap),
    maxswap: num(r.maxswap),
    disk: num(r.disk),
    maxdisk: num(r.maxdisk),
    uptime: num(r.uptime),
  };
}

/** Read-only images, which are always 100% full: CDs and Ubuntu's snaps. */
const IMAGE_FS = new Set(["iso9660", "udf", "cdfs", "squashfs", "erofs", "cramfs"]);

/** What `get-fsinfo` of a VM's guest agent says, the fullest filesystem first. */
export function toFilesystems(raw: unknown): VmFilesystem[] {
  const byDevice = new Map<string, VmFilesystem>();
  for (const item of Array.isArray(raw) ? raw : []) {
    const r = (item ?? {}) as Record<string, unknown>;
    const mount = str(r.mountpoint);
    const [used, total] = [num(r["used-bytes"]), num(r["total-bytes"])];
    // "System Reserved" is a Windows volume without a drive letter. Nobody can free space there.
    if (!mount || !total || mount === "System Reserved" || IMAGE_FS.has(str(r.type).toLowerCase())) continue;
    // Bind mounts and btrfs subvolumes repeat their device. The shortest path is the main one.
    const device = str(r.name) || mount;
    const seen = byDevice.get(device);
    if (!seen || mount.length < seen.mount.length) byDevice.set(device, { mount, used, total });
  }
  return [...byDevice.values()].sort((a, b) => b.used / b.total - a.used / a.total);
}

export function createProxmoxClient(options: ProxmoxOptions) {
  const base = new URL(options.baseUrl);
  if (base.protocol !== "https:") throw new Error("Proxmox URL must be https");
  if (options.node != null && !NODE_RE.test(options.node)) throw new Error("bad Proxmox node name");
  if (!TOKEN_ID_RE.test(options.tokenId)) throw new Error("bad Proxmox token id (want user@realm!name)");
  // The secret is never echoed, not even in this error.
  if (!TOKEN_SECRET_RE.test(options.tokenSecret)) throw new Error("bad Proxmox token secret (want a UUID)");
  if (options.ca != null && !options.ca.includes("-----BEGIN CERTIFICATE-----")) {
    throw new Error("Proxmox CA must be a PEM certificate");
  }

  const origin = base.origin;
  let resolvedNode: string | null = options.node ?? null;
  let nodePromise: Promise<string> | null = null;
  const auth = `PVEAPIToken=${options.tokenId}=${options.tokenSecret}`;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const fetchFn = options.fetch ?? ((input, init) => fetch(input, init));

  async function call(method: "GET" | "POST", path: string, form?: Record<string, string>): Promise<unknown> {
    const init: RequestInit & { tls: { ca?: string; rejectUnauthorized?: boolean } } = {
      method,
      headers: { Authorization: auth, Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      // Verify against the cluster CA when provided; otherwise accept
      // Proxmox's default self-signed cert on the LAN.
      tls: options.ca ? { ca: options.ca } : { rejectUnauthorized: false },
    };
    if (form) {
      init.body = new URLSearchParams(form);
    }
    let res: Response;
    try {
      res = await fetchFn(`${origin}/api2/json${path}`, init);
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new ProxmoxError(`Proxmox did not answer within ${timeoutMs / 1000} s`, 0, "unreachable");
      }
      const detail = err instanceof Error && /cert|tls|ssl|altname/i.test(err.message) ? ` (${err.message})` : "";
      throw new ProxmoxError(`cannot reach Proxmox at ${base.host}${detail}`, 0, detail && options.ca ? "certificate" : "unreachable");
    }

    let body: unknown = null;
    const text = await res.text();
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        if (res.ok) throw new ProxmoxError("Proxmox sent a response that is not JSON", res.status);
      }
    }
    if (!res.ok) {
      // pveproxy puts the reason in the status line; some errors also add
      // `message` or per-parameter `errors` to the body.
      const b = (body ?? {}) as { message?: unknown; errors?: unknown };
      const parts = [res.statusText, typeof b.message === "string" ? b.message.trim() : ""];
      if (b.errors && typeof b.errors === "object") {
        for (const [k, v] of Object.entries(b.errors)) parts.push(`${k}: ${String(v).trim()}`);
      }
      const reason = [...new Set(parts.filter(Boolean))].join("; ") || "request failed";
      const prefix = res.status === 401 ? "Proxmox rejected the API token" : `Proxmox HTTP ${res.status}`;
      throw new ProxmoxError(`${prefix}: ${reason}`, res.status);
    }
    if (!body || typeof body !== "object" || !("data" in body)) {
      throw new ProxmoxError("Proxmox sent a response without data", res.status);
    }
    return (body as { data: unknown }).data;
  }

  /** Resolve the Proxmox node name, auto-detecting when ATLAS_PVE_NODE isn't set. */
  async function resolveNode(): Promise<string> {
    if (resolvedNode) return resolvedNode;
    if (!nodePromise) {
      nodePromise = (async () => {
        const data = await call("GET", "/nodes");
        if (!Array.isArray(data)) throw new ProxmoxError("Proxmox node list is not an array", 200);
        const names = data
          .map((item) => (item && typeof item === "object" ? (item as Record<string, unknown>).node : null))
          .filter((n): n is string => typeof n === "string" && NODE_RE.test(n));
        if (names.length === 0) {
          throw new ProxmoxError("Proxmox returned no nodes; check token permissions or set ATLAS_PVE_NODE", 0, "node");
        }
        if (names.length > 1) {
          throw new ProxmoxError(`Proxmox has multiple nodes (${names.join(", ")}); set ATLAS_PVE_NODE`, 0, "node");
        }
        resolvedNode = names[0]!;
        return resolvedNode;
      })().catch((err) => {
        nodePromise = null;
        throw err;
      });
    }
    return nodePromise;
  }

  /** Every LXC on the node, sorted by ID. */
  async function listCts(): Promise<CtSummary[]> {
    const node = await resolveNode();
    const data = await call("GET", `/nodes/${node}/lxc`);
    if (!Array.isArray(data)) throw new ProxmoxError("Proxmox CT list is not an array", 200);
    return data
      .map(toCt)
      .filter((c): c is CtSummary => c !== null)
      .sort((a, b) => a.vmid - b.vmid);
  }

  /** Every QEMU VM on the node, sorted by ID (VM.Audit). Templates never run, so they're left out. */
  async function listVms(): Promise<VmSummary[]> {
    const node = await resolveNode();
    const data = await call("GET", `/nodes/${node}/qemu`);
    if (!Array.isArray(data)) throw new ProxmoxError("Proxmox VM list is not an array", 200);
    return data
      .filter((raw) => (raw as Record<string, unknown> | null)?.template !== 1)
      .map(toCt)
      .filter((v): v is CtSummary => v !== null)
      .map(({ vmid, name, status, cpus, cpu, mem, maxmem, maxdisk, uptime }) => ({
        vmid, name, status, cpus, cpu, maxmem, maxdisk, uptime,
        // With QEMU's own overhead counted in, it can be more than the VM has.
        mem: maxmem ? Math.min(mem, maxmem) : mem,
      }))
      .sort((a, b) => a.vmid - b.vmid);
  }

  /**
   * Filesystem usage inside a running VM, from its guest agent. Needs
   * VM.GuestAgent.Audit, which is read-only: a ProxmoxError with status 403
   * means the token doesn't have it, any other that the agent didn't answer.
   */
  async function vmFilesystems(vmid: number): Promise<VmFilesystem[]> {
    const id = checkVmid(vmid);
    const node = await resolveNode();
    const data = await call("GET", `/nodes/${node}/qemu/${id}/agent/get-fsinfo`);
    const result = ((data ?? {}) as Record<string, unknown>).result;
    // An agent that doesn't know the command answers with an object that holds its error.
    if (!Array.isArray(result)) throw new ProxmoxError(`The guest agent of VM ${vmid} sent no filesystems`, 200);
    return toFilesystems(result);
  }

  async function ctStatus(vmid: number): Promise<CtSummary> {
    const id = checkVmid(vmid);
    const node = await resolveNode();
    const data = await call("GET", `/nodes/${node}/lxc/${id}/status/current`);
    const ct = toCt(data);
    if (!ct) throw new ProxmoxError(`Proxmox sent no status for CT ${vmid}`, 200);
    return ct;
  }

  /**
   * Start a power action. Returns the task ID (UPID) to follow with
   * `waitForTask`. Throws PowerGuardError before any request when policy
   * refuses it (see checkPowerGuard).
   */
  async function power(vmid: number, action: PowerAction, opts: { confirmOutage?: boolean } = {}): Promise<string> {
    if (!POWER_ACTIONS.includes(action)) throw new Error(`bad power action ${String(action)}`);
    const id = checkVmid(vmid);
    checkPowerGuard(options.power, vmid, action, opts.confirmOutage === true);
    const node = await resolveNode();
    const data = await call("POST", `/nodes/${node}/lxc/${id}/status/${action}`, {});
    if (typeof data !== "string" || !UPID_RE.test(data)) {
      throw new ProxmoxError(`Proxmox sent no task ID for ${action} CT ${vmid}`, 200);
    }
    return data;
  }

  async function taskStatus(upid: string): Promise<TaskStatus> {
    if (!UPID_RE.test(upid)) throw new Error("bad task ID");
    const node = await resolveNode();
    const data = await call("GET", `/nodes/${node}/tasks/${encodeURIComponent(upid)}/status`);
    const r = (data ?? {}) as Record<string, unknown>;
    const status = str(r.status) || "unknown";
    const exitstatus = typeof r.exitstatus === "string" ? r.exitstatus : null;
    return { upid, type: str(r.type), status, exitstatus, ok: status === "stopped" && exitstatus === "OK" };
  }

  /**
   * Poll a task until it stops or `timeoutMs` passes (default 120 s; a CT
   * shutdown waits up to 60 s by default before Proxmox gives up). Returns the
   * last status; check `ok`. Throws ProxmoxError on timeout.
   */
  async function waitForTask(
    upid: string,
    opts: { timeoutMs?: number; intervalMs?: number; sleep?: (ms: number) => Promise<void> } = {},
  ): Promise<TaskStatus> {
    const timeout = opts.timeoutMs ?? 120_000;
    const interval = opts.intervalMs ?? 1_000;
    const sleep = opts.sleep ?? ((ms: number) => Bun.sleep(ms));
    let waited = 0;
    for (;;) {
      const t = await taskStatus(upid);
      if (t.status !== "running") return t;
      if (waited >= timeout) throw new ProxmoxError(`task still running after ${timeout / 1000} s`, 0);
      await sleep(interval);
      waited += interval;
    }
  }

  /** Host CPU, memory and uptime (Sys.Audit). */
  async function nodeStatus(): Promise<NodeStatus> {
    const node = await resolveNode();
    const r = ((await call("GET", `/nodes/${node}/status`)) ?? {}) as Record<string, unknown>;
    const cpuinfo = (r.cpuinfo ?? {}) as Record<string, unknown>;
    const memory = (r.memory ?? {}) as Record<string, unknown>;
    return {
      cpu: num(r.cpu),
      cpus: num(cpuinfo.cpus),
      cpuModel: str(cpuinfo.model),
      memUsed: num(memory.used),
      memTotal: num(memory.total),
      uptime: num(r.uptime),
      pveVersion: str(r.pveversion),
    };
  }

  /** Usage of one storage, e.g. `local-lvm` (Datastore.Audit). */
  async function storageStatus(storage: string): Promise<StorageStatus> {
    if (!STORAGE_RE.test(storage)) throw new Error("bad storage name");
    const node = await resolveNode();
    const r = ((await call("GET", `/nodes/${node}/storage/${storage}/status`)) ?? {}) as Record<string, unknown>;
    return { storage, type: str(r.type), used: num(r.used), total: num(r.total), avail: num(r.avail), active: r.active === 1 };
  }

  /** The storages of the node (Datastore.Audit), and whether guests' disks can be on them. */
  async function storages(): Promise<{ name: string; guests: boolean }[]> {
    const node = await resolveNode();
    const data = await call("GET", `/nodes/${node}/storage`);
    if (!Array.isArray(data)) throw new ProxmoxError("Proxmox storage list is not an array", 200);
    return data
      .map((raw) => (raw ?? {}) as Record<string, unknown>)
      .map((r) => ({ name: str(r.storage), guests: str(r.content).split(",").includes("rootdir") }))
      .filter((s) => STORAGE_RE.test(s.name));
  }

  /**
   * Every privilege the token has on at least one path. Any token may ask for its own. For a
   * privilege-separated one, Proxmox leaves out what its user doesn't have.
   */
  async function privileges(): Promise<Set<string>> {
    const data = await call("GET", "/access/permissions");
    if (!data || typeof data !== "object") throw new ProxmoxError("Proxmox sent no permissions", 200);
    return new Set(Object.values(data).flatMap((privs) => (privs && typeof privs === "object" ? Object.keys(privs) : [])));
  }

  /** Past CPU and memory use of a CT or, with `qemu`, a VM (VM.Audit), or of the host for null (Sys.Audit). */
  async function history(vmid: number | null, range: HistoryRange, kind: "lxc" | "qemu" = "lxc"): Promise<HistoryPoint[]> {
    if (!HISTORY_RANGES.includes(range)) throw new Error(`bad history range ${String(range)}`);
    const of = vmid === null ? "" : `/${kind}/${checkVmid(vmid)}`;
    const node = await resolveNode();
    const data = await call("GET", `/nodes/${node}${of}/rrddata?timeframe=${range}&cf=AVERAGE`);
    if (!Array.isArray(data)) throw new ProxmoxError("Proxmox history is not an array", 200);
    return toHistory(kind === "qemu" ? data.map(capMem) : data, range, vmid === null ? "memused" : "mem");
  }

  /** The CT's IPv4 address from its `net0` config, or null (DHCP, or none). */
  async function ctIp(vmid: number): Promise<string | null> {
    const id = checkVmid(vmid);
    const node = await resolveNode();
    const r = ((await call("GET", `/nodes/${node}/lxc/${id}/config`)) ?? {}) as Record<string, unknown>;
    const m = str(r.net0).match(/(?:^|,)ip=(\d{1,3}(?:\.\d{1,3}){3})(?:\/\d+)?(?:,|$)/);
    return m?.[1] ?? null;
  }

  return { listCts, listVms, vmFilesystems, ctStatus, power, taskStatus, waitForTask, nodeStatus, storageStatus, storages, privileges, history, ctIp };
}

export type ProxmoxClient = ReturnType<typeof createProxmoxClient>;
