// The JSON the API speaks. Types only, no imports, so the web app can use the
// same ones (web/src/lib/api.ts). See docs/api.md.

export type CheckStatus = "up-to-date" | "update" | "pinned" | "unknown";
export type PowerAction = "start" | "shutdown" | "stop" | "reboot";

export type RestorePoint = { kind: "snapshot" | "vzdump"; name: string; created: number | null };

export type Job = {
  kind: "update" | "rollback";
  /** See the job statuses in docs/update-flow.md. */
  status: string;
  /** Unix seconds. */
  started: number | null;
  finished: number | null;
  message: string;
  resolution: "kept" | "rolled-back" | null;
};

export type CtStatus = { ct: number; job: Job | null; restore: RestorePoint | null };
export type JobStarted = { ct: number; job: "update" | "rollback"; unit: string };

export type TaskStatus = {
  upid: string;
  type: string;
  /** `running` or `stopped`. */
  status: string;
  /** Set once stopped: `OK`, or the error Proxmox recorded. */
  exitstatus: string | null;
  /** True when stopped with `OK`. */
  ok: boolean;
};

export type ImageView = {
  container: string;
  image: string;
  imageId: string;
  state: string;
  health: string | null;
  status: CheckStatus;
  remoteDigest: string | null;
  reason: string | null;
};

export type CtView = {
  id: number;
  name: string;
  ip: string | null;
  /** From Proxmox; null when Proxmox couldn't be read. */
  status: string | null;
  /** 0..1 of the CT's cores. */
  cpu: number | null;
  cpus: number | null;
  mem: number | null;
  maxmem: number | null;
  disk: number | null;
  maxdisk: number | null;
  uptime: number | null;
  /** Atlas's own CT: no shutdown, stop or reboot from here. */
  self: boolean;
  /** Set for CTs whose stop/shutdown/reboot needs a second confirm. */
  outageWarning: string | null;
  /** Null when the CT isn't in /etc/atlas/cts.conf. */
  managed: {
    recipe: string;
    freeBytes: number | null;
    /** Free GiB an update needs on the CT's `/`. */
    minFreeGib: number | null;
    /** The restore point an update would take. Null until a Check now says. */
    restoreMethod: "snapshot" | "vzdump" | null;
    /** The stack is stopped while the restore point is taken. */
    quiesce: boolean;
    restore: RestorePoint | null;
    job: Job | null;
    images: ImageView[];
    /** Containers whose image has an update. */
    updates: number;
  } | null;
};

export type EventView = { id: number; ct: number; kind: string; message: string; at: number };

export type Overview = {
  /** The running Atlas, e.g. `v0.5.0`, or `dev`. */
  version: string;
  host: {
    cpu: number;
    cpus: number;
    cpuModel: string;
    memUsed: number;
    memTotal: number;
    uptime: number;
    pveVersion: string;
    storage: { name: string; used: number; total: number } | null;
  } | null;
  cts: CtView[];
  /** Why host or CT data from Proxmox is missing, if it is. */
  proxmoxError: string | null;
  /** True when atlas-ctl is paired and ready for Docker update checks/updates. */
  dockerUpdatesEnabled: boolean;
  /** Last Check now, ms. */
  lastCheck: number | null;
  events: EventView[];
};

export type PairingStart = {
  /** Single command to run on the Proxmox host to enable Docker updates. */
  command: string;
  /** Atlas's SSH public key (`ssh-ed25519 ...`). */
  publicKey: string;
  /** Unix ms when the one-time pairing token expires. */
  expiresAt: number;
  /** True if Docker updates are already paired. */
  paired: boolean;
};

export type HistoryRange = "hour" | "day" | "week";

export type HistoryPoint = {
  /** Unix ms, the start of the slot the values are averaged over. */
  at: number;
  /** 0..1 of the cores. Null when Proxmox has nothing for that time, e.g. while a CT is off. */
  cpu: number | null;
  /** Bytes in use. */
  mem: number | null;
};

/** Oldest first. */
export type History = { points: HistoryPoint[] };

export type CtDetail = { ct: CtView; events: EventView[]; proxmoxError: string | null };
