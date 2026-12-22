// SSH client for atlas-ctl on the Proxmox host. The key is forced to
// /usr/local/sbin/atlas-ctl, so the only thing sent is one verb and a CT ID;
// atlas-ctl validates both again. See docs/update-flow.md.
import { createHash } from "node:crypto";
import { Client, type ConnectConfig } from "ssh2";
import type { CtStatus, Job, JobStarted, RestorePoint } from "./api-types";

export const VERBS = ["inventory", "update", "status", "log", "rollback", "finalize"] as const;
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

export type { CtStatus, Job, JobStarted, RestorePoint };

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
     * `config` (exit 3), `transport` (SSH or output problem).
     */
    readonly kind: "refused" | "usage" | "config" | "transport",
  ) {
    super(message);
    this.name = "AtlasCtlError";
  }
}

const MAX_OUTPUT = 8 * 1024 * 1024;
const FINGERPRINT_RE = /^SHA256:[A-Za-z0-9+/]{43}$/;

export function fingerprintOf(rawKey: Buffer): string {
  return `SHA256:${createHash("sha256").update(rawKey).digest("base64").replace(/=+$/, "")}`;
}

function checkId(id: number): number {
  if (!Number.isInteger(id) || id < 100 || id > 999_999_999) throw new AtlasCtlError(`bad CT id ${id}`, "usage");
  return id;
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const numOrNull = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const strOr = (v: unknown, d = "") => (typeof v === "string" ? v : d);

function parseRestore(v: unknown): RestorePoint | null {
  if (!isObj(v) || (v.kind !== "snapshot" && v.kind !== "vzdump") || typeof v.name !== "string") return null;
  return { kind: v.kind, name: v.name, created: numOrNull(v.created) };
}

function parseJob(v: unknown): Job | null {
  if (!isObj(v) || (v.kind !== "update" && v.kind !== "rollback")) return null;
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

export function parseInventory(stdout: string): { cts: CtLine[]; containers: ContainerLine[] } {
  const cts: CtLine[] = [];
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
  return { cts, containers };
}

export function createAtlasCtl(options: AtlasCtlOptions) {
  if (!FINGERPRINT_RE.test(options.hostKeyFingerprint)) {
    throw new Error("host key fingerprint must look like SHA256:<43 base64 chars>");
  }
  const timeoutMs = options.timeoutMs ?? 120_000;
  const makeClient = options.createClient ?? (() => new Client());

  /** Run one atlas-ctl command over a fresh connection. */
  function run(command: string): Promise<{ code: number | null; stdout: string; stderr: string }> {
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
        const msg = hostKeyRejected
          ? `the host key of ${options.host} doesn't match the pinned ${options.hostKeyFingerprint}`
          : err.level === "client-authentication"
            ? `${options.host} refused Atlas's SSH key`
            : `cannot reach ${options.host} over SSH (${err.message})`;
        finish(() => reject(new AtlasCtlError(msg, "transport")));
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
  async function call(verb: Verb, id?: number): Promise<string> {
    const command = id === undefined ? verb : `${verb} ${checkId(id)}`;
    const { code, stdout, stderr } = await run(command);
    if (code === 0) return stdout;
    const reason = stderr.trim().replace(/^atlas-ctl:\s*/, "") || `exit ${code}`;
    const kind = code === 1 ? "refused" : code === 2 ? "usage" : code === 3 ? "config" : "transport";
    throw new AtlasCtlError(reason, kind);
  }

  async function started(verb: "update" | "rollback", id: number): Promise<JobStarted> {
    const v = parseJson((await call(verb, id)).trim(), verb);
    if (!isObj(v) || typeof v.unit !== "string") throw new AtlasCtlError(`atlas-ctl ${verb} sent no job`, "transport");
    return { ct: id, job: verb, unit: v.unit };
  }

  return {
    async inventory() {
      return parseInventory(await call("inventory"));
    },
    update: (id: number) => started("update", id),
    rollback: (id: number) => started("rollback", id),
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
