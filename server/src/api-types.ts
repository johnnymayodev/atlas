// The JSON the API speaks. Types only, no imports, so the web app can use the
// same ones (web/src/lib/api.ts). See docs/api.md.

export type CheckStatus = "up-to-date" | "update" | "pinned" | "unknown";
export type PowerAction = "start" | "shutdown" | "stop" | "reboot";

export type RestorePoint = { kind: "snapshot" | "vzdump"; name: string; created: number | null };

export type JobKind = "update" | "rollback" | "shrink" | "apt";

/** What to run with apt: get the package lists, upgrade the packages, or both. */
export const APT_MODES = ["update", "upgrade", "full"] as const;
export type AptMode = (typeof APT_MODES)[number];

/** What atlas-ctl found out about a CT or VM before apt runs in it. */
export type AptPlan = {
  /** sudo is installed there and works without a password. */
  sudo: boolean;
};

/** What to run in one CT or VM, when apt runs in several at once. */
export type AptChoice = { id: number; mode: AptMode; sudo: boolean };
/** Whether it started there. `error` is the reason when it didn't, and `kind` is atlas-ctl's kind of error. */
export type AptStart = { id: number; error: string | null; kind?: string };

export type Job = {
  kind: JobKind;
  /** See the job statuses in docs/update-flow.md. */
  status: string;
  /** Unix seconds. */
  started: number | null;
  finished: number | null;
  message: string;
  resolution: "kept" | "rolled-back" | null;
};

/** `ct` is the ID of the VM for an apt job in one. */
export type CtStatus = { ct: number; job: Job | null; restore: RestorePoint | null };
export type JobStarted = { ct: number; job: JobKind; unit: string };

/** What atlas-ctl says about making a CT's root disk smaller. Null where it couldn't tell. */
export type ShrinkPlan = {
  /** Size of the root disk now, and how much of it is in use. Bytes. */
  size: number | null;
  used: number | null;
  /** The sizes atlas-ctl takes, in whole GiB. */
  minGib: number | null;
  maxGib: number | null;
  /** Where the root disk is. */
  storage: string | null;
  /** Where the backup goes, what it can need there, and what's free. Bytes. */
  archive: { storage: string; free: number | null; need: number | null };
  /** Folders of the host in the CT, by their path in the CT. They aren't in the backup. */
  bindMounts: string[];
  /** Why it can't be shrunk right now. */
  blocked: string | null;
};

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
  /** The last update, shrink or rollback, and the restore point that's still open. */
  job: Job | null;
  restore: RestorePoint | null;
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
    images: ImageView[];
    /** When Atlas last looked at its Docker containers, in ms. Null when it saw none. A job that ended later changed them since. */
    checkedAt?: number | null;
    /** False when the CT booted after that, so what the check saw is from before. Atlas looks again by itself then. */
    checkedSinceBoot?: boolean;
    /** Containers whose image has an update. */
    updates: number;
  } | null;
};

/**
 * Where a VM's disk usage comes from. Only its guest agent knows, so without an
 * answer from it there's just the allocated size.
 */
export type VmUsage =
  /** `filesystems` is what the guest agent said. */
  | "live"
  | "stopped"
  /** Asked, no answer yet. */
  | "waiting"
  /** The token lacks VM.GuestAgent.Audit. */
  | "no-permission"
  /** The guest agent is off, missing, too old, or failed. */
  | "no-agent";

export type VmFilesystem = { mount: string; used: number; total: number };

export type VmView = {
  id: number;
  name: string;
  status: string;
  /** 0..1 of the VM's cores. This and the next four are null from an Atlas that didn't send them yet. */
  cpu: number | null;
  cpus: number | null;
  /** What the VM took from the host. It can include the guest's own file cache. */
  mem: number | null;
  maxmem: number | null;
  uptime: number | null;
  /** Size of the boot disk. Not how much of it is in use. */
  maxdisk: number;
  usage: VmUsage;
  /** The fullest first. Empty unless `usage` is `live`. */
  filesystems: VmFilesystem[];
  /** The last apt job in it. */
  job: Job | null;
};

/** Percent from which a disk counts as low or as nearly full. */
export type DiskThresholds = { warn: number; critical: number };
export type DiskLevel = "warning" | "critical";

export type DiskWarning = {
  kind: "ct" | "vm" | "storage";
  /** The CT or VM. Null for storage. */
  id: number | null;
  /** Of the CT, VM or storage. */
  name: string;
  /** The filesystem inside a VM, e.g. `/` or `C:\`. */
  mount: string | null;
  level: DiskLevel;
  used: number;
  total: number;
  /** Whole percent, rounded down. */
  percent: number;
};

export type DiskReport = {
  thresholds: DiskThresholds;
  /** Every disk at or above a threshold, the fullest first. */
  warnings: DiskWarning[];
  /** Set when the guests' disks add up to more than the storage holds. */
  overcommit: { allocated: number; total: number } | null;
};

/** The atlas-ctl on the Proxmox host, next to the one that belongs to this Atlas. */
export type AtlasCtlView = {
  /** `outdated`: not the same script. Nearly always older, but newer after Atlas was rolled back. */
  state: "not-set-up" | "checking" | "current" | "outdated" | "unreachable";
  /** Why it's `not-set-up` or `unreachable`. */
  reason: string | null;
  /** When the host was last asked, ms. */
  checkedAt: number | null;
  /** When the setup command last reported back, ms. Null when it didn't since Atlas started. */
  pairedAt: number | null;
};

/** One step of a fix. `text` can have `code` and **bold** in it. */
export type SetupStep = { text: string; /** To copy: commands, or lines for a file. */ code?: string };

/** Something outside Atlas that it depends on. Checked in server/src/setup.ts. */
export type SetupItem = {
  /** Stays the same between versions, because browsers remember which ones were dismissed. */
  id: string;
  title: string;
  state:
    | "ok"
    /** Broken, or has to be done. Shown above every page. */
    | "attention"
    /** Works without it, but something is missing. */
    | "optional"
    /** Can't tell yet. */
    | "unknown";
  /** What Atlas found. */
  detail: string;
  /** How to fix it, in order. Empty for `ok` and `unknown`. */
  steps: SetupStep[];
  /** The dialog with the setup command, when that's part of the fix. */
  action: { dialog: "updates" | "ctl"; label: string } | null;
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
  /** QEMU VMs, without templates. Atlas shows them and can update their packages. */
  vms: VmView[];
  /** Why the VMs are missing, when only they couldn't be read. */
  vmsError: string | null;
  disk: DiskReport;
  /** Why host or CT data from Proxmox is missing, if it is. */
  proxmoxError: string | null;
  /** False when a Proxmox setting is missing, so nobody has connected Atlas to Proxmox yet. */
  proxmoxSetUp: boolean;
  /** True when atlas-ctl is paired and ready for Docker update checks/updates. */
  dockerUpdatesEnabled: boolean;
  atlasCtl: AtlasCtlView;
  /** What has to be set up outside Atlas, and how to fix what isn't. */
  setup: SetupItem[];
  /** Last Check now, ms. */
  lastCheck: number | null;
  /** A check runs right now, whoever started it: this browser, another one, the schedule or the end of pairing. */
  checking: boolean;
  events: EventView[];
};

export type PairingStart = {
  /** Single command to run on the Proxmox host to enable Docker updates. */
  command: string;
  /** Atlas's SSH public key (`ssh-ed25519 ...`). */
  publicKey: string;
  /** Unix ms when the one-time pairing token expires. */
  expiresAt: number;
  /** The same as ms from now, for a browser whose clock is off. */
  expiresIn: number;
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
