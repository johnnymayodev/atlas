// SSH client for atlas-ctl on the Proxmox host. The key is forced to
// /usr/local/sbin/atlas-ctl, so the only thing sent is one verb, a CT or VM
// ID, for a shrink a size and for apt a mode; atlas-ctl validates them again. See docs/update-flow.md.
import { createHash } from "node:crypto";
import { Client, type ConnectConfig } from "ssh2";
import { APT_MODES, type AptMode, type AptPlan, type CtStatus, type Job, type JobKind, type JobStarted, type RestorePoint, type ShrinkPlan } from "./api-types";

export const VERBS = ["inventory", "version", "update", "shrink-plan", "shrink", "apt-plan", "apt", "status", "log", "rollback", "finalize"] as const;
export type Verb = (typeof VERBS)[number];

export type CtLine = {
  type: "ct";
  ct: number;
  recipe: string;
  state: string;
  free_bytes: number | null;
  /** Free GiB an update needs on the CT's `/`. */
  min_free_gib: number | null;
  /** The restore point an update would take: vzdump when the CT has a bind mount. */
  restore_method: "snapshot" | "vzdump" | null;
  /** The stack is stopped while the restore point is taken. */
  quiesce: boolean;
  restore: RestorePoint | null;
};

/** A CT that isn't in cts.conf, but has an open restore point from a shrink. */
export type OtherLine = { type: "other"; ct: number; state: string; restore: RestorePoint | null };

export type ContainerLine = {
  type: "container";
  ct: number;
  name: string;
  image: string;
  image_id: string;
  state: string;
  health: string | null;
  compose_project: string;
  compose_service: string;
  repo_digests: string[] | null;
};

export type { CtStatus, Job, JobStarted, RestorePoint, ShrinkPlan };

export type AtlasCtlOptions = {
  host: string;
  port?: number;
  username?: string;
  /** OpenSSH private key (`ssh-keygen -t ed25519 -N ""`). Secret. */
  privateKey: string | Buffer;
  /** `SHA256:…` as `ssh-keygen -lf` prints it. */
  hostKeyFingerprint: string;
  /** Whole command, connect included. Default 120 s (inventory visits every CT). */
  timeoutMs?: number;
  /** For tests: make the ssh2 client. */
  createClient?: () => Client;
};

/** atlas-ctl said no, or couldn't be reached. Messages never include the key. */
export class AtlasCtlError extends Error {
  constructor(
    message: string,
    /**
     * `refused` (exit 1: preflight, busy, no restore point), `usage` (exit 2),
     * `config` (exit 3), `transport` (SSH or output problem), `outdated` (it
     * doesn't know the verb yet).
     */
    readonly kind: "refused" | "usage" | "config" | "transport" | "outdated",
    /** Why the host didn't let Atlas in, when that's what went wrong. */
    readonly problem: "host-key" | "key-refused" | null = null,
  ) {
    super(message);
    this.name = "AtlasCtlError";
  }
}

const MAX_OUTPUT = 8 * 1024 * 1024;
/** sshd starts to drop logins when 10 are under way (MaxStartups), and apt can run in every guest at once. */
export const MAX_CONNECTIONS = 6;
const FINGERPRINT_RE = /^SHA256:[A-Za-z0-9+/]{43}$/;

export function fingerprintOf(rawKey: Buffer): string {
  return `SHA256:${createHash("sha256").update(rawKey).digest("base64").replace(/=+$/, "")}`;
}

function checkId(id: number): number {
  if (!Number.isInteger(id) || id < 100 || id > 999_999_999) throw new AtlasCtlError(`bad CT id ${id}`, "usage");
  return id;
}

/** Whole GiB, as atlas-ctl takes them. */
export const isGib = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 9999;

export const isAptMode = (v: unknown): v is AptMode => (APT_MODES as readonly unknown[]).includes(v);

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strOr = (v: unknown, d = "") => (typeof v === "string" ? v : d);

function parseRestore(v: unknown): RestorePoint | null {
  if (!isObj(v) || (v.kind !== "snapshot" && v.kind !== "vzdump") || typeof v.name !== "string") return null;
  return { kind: v.kind, name: v.name, created: numOrNull(v.created) };
}

const JOB_KINDS: readonly unknown[] = ["update", "rollback", "shrink", "apt"] satisfies JobKind[];
export const isJobKind = (v: unknown): v is JobKind => JOB_KINDS.includes(v);

function parseJob(v: unknown): Job | null {
  if (!isObj(v) || !isJobKind(v.kind)) return null;
  const res = v.resolution === "kept" || v.resolution === "rolled-back" ? v.resolution : null;
  return {
    kind: v.kind,
    status: strOr(v.status, "unknown"),
    started: numOrNull(v.started),
    finished: numOrNull(v.finished),
    message: strOr(v.message),
    resolution: res,
  };
}

function parseJson(text: string, what: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    throw new AtlasCtlError(`atlas-ctl ${what} printed something that is not JSON`, "transport");
  }
}

function parsePlan(v: unknown): ShrinkPlan {
  if (!isObj(v)) throw new AtlasCtlError("atlas-ctl shrink-plan sent no object", "transport");
  return {
    size: numOrNull(v.size_bytes),
    used: numOrNull(v.used_bytes),
    minGib: numOrNull(v.min_gib),
    maxGib: numOrNull(v.max_gib),
    storage: typeof v.storage === "string" ? v.storage : null,
    archive: {
      storage: strOr(v.archive_storage),
      free: numOrNull(v.archive_free_bytes),
      need: numOrNull(v.archive_need_bytes),
    },
    bindMounts: Array.isArray(v.bind_mounts) ? v.bind_mounts.filter((m): m is string => typeof m === "string") : [],
    blocked: typeof v.blocked === "string" ? v.blocked : null,
  };
}

export function parseInventory(stdout: string): { cts: CtLine[]; others: OtherLine[]; containers: ContainerLine[] } {
  const cts: CtLine[] = [];
  const others: OtherLine[] = [];
  const containers: ContainerLine[] = [];
  for (const line of stdout.split("\n")) {
    if (!line.trim()) continue;
    const v = parseJson(line, "inventory");
    if (!isObj(v) || typeof v.ct !== "number") continue;
    if (v.type === "ct") {
      cts.push({
        type: "ct",
        ct: v.ct,
        recipe: strOr(v.recipe),
        state: strOr(v.state, "unknown"),
        free_bytes: numOrNull(v.free_bytes),
        min_free_gib: numOrNull(v.min_free_gib),
        restore_method: v.restore_method === "snapshot" || v.restore_method === "vzdump" ? v.restore_method : null,
        quiesce: v.quiesce === true,
        restore: parseRestore(v.restore),
      });
    } else if (v.type === "other") {
      others.push({ type: "other", ct: v.ct, state: strOr(v.state, "unknown"), restore: parseRestore(v.restore) });
    } else if (v.type === "container" && typeof v.image === "string") {
      containers.push({
        type: "container",
        ct: v.ct,
        name: strOr(v.name).replace(/^\//, ""),
        image: v.image,
        image_id: strOr(v.image_id),
        state: strOr(v.state, "unknown"),
        health: typeof v.health === "string" ? v.health : null,
        compose_project: strOr(v.compose_project),
        compose_service: strOr(v.compose_service),
        repo_digests: Array.isArray(v.repo_digests)
          ? v.repo_digests.filter((d): d is string => typeof d === "string")
          : null,
      });
    }
  }
  return { cts, others, containers };
}

export function createAtlasCtl(options: AtlasCtlOptions) {
  if (!FINGERPRINT_RE.test(options.hostKeyFingerprint)) {
    throw new Error("host key fingerprint must look like SHA256:<43 base64 chars>");
  }
  const timeoutMs = options.timeoutMs ?? 120_000;
  const makeClient = options.createClient ?? (() => new Client());

  let connections = 0;
  const waiting: (() => void)[] = [];

  /** Run one atlas-ctl command, once there are few enough connections. Its timeout doesn't count the wait. */
  async function run(command: string) {
    if (connections < MAX_CONNECTIONS) connections++;
    else await new Promise<void>((resolve) => waiting.push(resolve));
    try {
      return await connect(command);
    } finally {
      // The next one takes over the place, so nothing can slip in between.
      const next = waiting.shift();
      if (next) next();
      else connections--;
    }
  }

  /** Over a fresh connection. */
  function connect(command: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
      const client = makeClient();
      let settled = false;
      let hostKeyRejected = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        client.end();
        fn();
      };
      const timer = setTimeout(
        () => finish(() => reject(new AtlasCtlError(`atlas-ctl did not finish within ${timeoutMs / 1000} s`, "transport"))),
        timeoutMs,
      );

      client.on("ready", () => {
        client.exec(command, (err, stream) => {
          if (err) return finish(() => reject(new AtlasCtlError(`ssh exec failed: ${err.message}`, "transport")));
          const out: Buffer[] = [];
          const errOut: Buffer[] = [];
          let size = 0;
          const take = (into: Buffer[]) => (d: Buffer) => {
            size += d.length;
            if (size > MAX_OUTPUT) {
              finish(() => reject(new AtlasCtlError("atlas-ctl printed more than 8 MiB", "transport")));
              return;
            }
            into.push(d);
          };
          stream.on("data", take(out));
          stream.stderr.on("data", take(errOut));
          stream.on("close", (code: number | null) =>
            finish(() =>
              resolve({
                code: typeof code === "number" ? code : null,
                stdout: Buffer.concat(out).toString("utf8"),
                stderr: Buffer.concat(errOut).toString("utf8"),
              }),
            ),
          );
        });
      });
      client.on("error", (err: Error & { level?: string }) => {
        const keyRefused = !hostKeyRejected && err.level === "client-authentication";
        const msg = hostKeyRejected
          ? `the host key of ${options.host} doesn't match the pinned ${options.hostKeyFingerprint}`
          : keyRefused
            ? `${options.host} refused Atlas's SSH key`
            : `cannot reach ${options.host} over SSH (${err.message})`;
        const problem = hostKeyRejected ? "host-key" : keyRefused ? "key-refused" : null;
        finish(() => reject(new AtlasCtlError(msg, "transport", problem)));
      });
      client.on("close", () =>
        finish(() => reject(new AtlasCtlError(`SSH connection to ${options.host} closed early`, "transport"))),
      );

      const config: ConnectConfig = {
        host: options.host,
        port: options.port ?? 22,
        username: options.username ?? "root",
        privateKey: options.privateKey,
        readyTimeout: Math.min(timeoutMs, 15_000),
        // ssh2 accepts any host key unless this is set. Never remove it.
        hostVerifier: (key: Buffer) => {
          const ok = fingerprintOf(key) === options.hostKeyFingerprint;
          if (!ok) hostKeyRejected = true;
          return ok;
        },
        // The forced command needs no agent, forwarding or keyboard input.
        tryKeyboard: false,
      };
      try {
        client.connect(config);
      } catch (err) {
        finish(() => reject(new AtlasCtlError(`bad SSH settings: ${(err as Error).message}`, "transport")));
      }
    });
  }

  /** Run a verb and turn a non-zero exit into an AtlasCtlError carrying atlas-ctl's own reason. */
  async function call(verb: Verb, id?: number, args: (number | AptMode | "sudo")[] = []): Promise<string> {
    const command = [verb, ...(id === undefined ? [] : [checkId(id)]), ...args].join(" ");
    const { code, stdout, stderr } = await run(command);
    if (code === 0) return stdout;
    const reason = stderr.trim().replace(/^atlas-ctl:\s*/, "") || `exit ${code}`;
    // Updating Atlas doesn't update atlas-ctl. The arguments are fine, so it's the verb it doesn't know.
    const cant = verb.startsWith("apt") ? "update packages" : verb.startsWith("shrink") ? "shrink disks" : null;
    if (code === 2 && reason.startsWith("usage:") && cant) {
      throw new AtlasCtlError(`The atlas-ctl on the Proxmox host is too old to ${cant}. Run Atlas's setup command there again to update it.`, "outdated");
    }
    const kind = code === 1 ? "refused" : code === 2 ? "usage" : code === 3 ? "config" : "transport";
    throw new AtlasCtlError(reason, kind);
  }

  async function started(verb: JobKind, id: number, args?: (number | AptMode | "sudo")[]): Promise<JobStarted> {
    const v = parseJson((await call(verb, id, args)).trim(), verb);
    if (!isObj(v) || typeof v.unit !== "string") throw new AtlasCtlError(`atlas-ctl ${verb} sent no job`, "transport");
    return { ct: id, job: verb, unit: v.unit };
  }

  return {
    async inventory() {
      return parseInventory(await call("inventory"));
    },
    /** Checksum of the installed script. Null when it's from before it could say. */
    async version(): Promise<string | null> {
      let out: string;
      try {
        out = await call("version");
      } catch (err) {
        if (err instanceof AtlasCtlError && err.kind === "usage") return null;
        throw err;
      }
      const v = parseJson(out.trim(), "version");
      if (!isObj(v) || typeof v.sha256 !== "string") throw new AtlasCtlError("atlas-ctl version sent no checksum", "transport");
      return v.sha256;
    },
    update: (id: number) => started("update", id),
    rollback: (id: number) => started("rollback", id),
    /** How small the CT's root disk can get, or why it can't. Changes nothing. */
    async shrinkPlan(id: number): Promise<ShrinkPlan> {
      return parsePlan(parseJson((await call("shrink-plan", id)).trim(), "shrink-plan"));
    },
    async shrink(id: number, gib: number) {
      if (!isGib(gib)) throw new AtlasCtlError(`bad size ${gib}`, "usage");
      return started("shrink", id, [gib]);
    },
    /** Whether apt in a CT or a VM can go through sudo. Refused when apt can't run there. Changes nothing. */
    async aptPlan(id: number): Promise<AptPlan> {
      const v = parseJson((await call("apt-plan", id)).trim(), "apt-plan");
      if (!isObj(v)) throw new AtlasCtlError("atlas-ctl apt-plan sent no object", "transport");
      return { sudo: v.sudo === true };
    },
    /** Run apt in a CT or a VM. atlas-ctl always does it as root; `sudo` puts sudo before it. */
    async apt(id: number, mode: AptMode, sudo: boolean) {
      if (!isAptMode(mode)) throw new AtlasCtlError(`bad apt mode ${mode}`, "usage");
      return started("apt", id, [mode, ...(sudo === true ? (["sudo"] as const) : [])]);
    },
    async status(id: number): Promise<CtStatus> {
      const v = parseJson((await call("status", id)).trim(), "status");
      if (!isObj(v)) throw new AtlasCtlError("atlas-ctl status sent no object", "transport");
      return { ct: id, job: parseJob(v.job), restore: parseRestore(v.restore) };
    },
    log: (id: number) => call("log", id),
    async finalize(id: number): Promise<void> {
      await call("finalize", id);
    },
  };
}

export type AtlasCtl = ReturnType<typeof createAtlasCtl>;
