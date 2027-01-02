import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DiskThresholds } from "./api-types";
import type { PowerPolicy } from "./proxmox";

export type Config = {
  /** The release this image was built from, e.g. `v0.5.0`. `dev` outside a release. */
  version: string;
  /** Port the HTTP server listens on inside the container. */
  port: number;
  /** Folder for the SQLite DB, TLS files, the SSH key and the Proxmox CA. */
  dataDir: string;
  dbPath: string;
  /** Built web assets. Served only in production. */
  webDist: string;
  production: boolean;
  /** argon2id hash of the admin password. Secret. Null: sign-in is disabled. */
  passwordHash: string | null;
  /** HTTPS. Used when both files exist; otherwise Atlas serves plain HTTP only. */
  tls: {
    /** Port inside the container (compose maps 443 to it). */
    port: number;
    /** Port browsers use; HTTP requests are redirected there. */
    publicPort: number;
    certPath: string;
    keyPath: string;
    /** True when a path was set by the user, who expects HTTPS then. */
    explicit: boolean;
  };
  /** SSH to the Proxmox host, where the key is forced to atlas-ctl. */
  ssh: {
    /** Defaults to the host in the Proxmox URL. Null: not set up. */
    host: string | null;
    port: number;
    user: string;
    /** Private key file (`ssh-keygen -t ed25519 -N ""`). Secret. */
    keyPath: string;
    /** Pinned host key, `SHA256:…` as `ssh-keygen -lf` prints it. Null: not set up. */
    hostKey: string | null;
  };
  proxmox: {
    /** e.g. `https://192.0.2.10:8006`. Null: not set up. */
    url: string | null;
    /** Proxmox node name. Null: auto-detected from `/api2/json/nodes`. */
    node: string | null;
    tokenId: string;
    /** Secret. Never log it. Null: not set up. */
    tokenSecret: string | null;
    /** Optional cluster CA PEM (`/etc/pve/pve-root-ca.pem`). When absent, LAN self-signed certs are accepted. */
    caPath: string;
    /** True when ATLAS_PVE_CA was explicitly set by the user. */
    caPathExplicit: boolean;
    /** Storage whose usage the overview shows. */
    storage: string;
  };
  /** Hours between the checks Atlas runs by itself. 0: only when someone presses Check now. */
  checkHours: number;
  /** When a disk counts as low or as nearly full. */
  disk: DiskThresholds;
  power: PowerPolicy;
};

/** What Bun.password.hash(…, { algorithm: "argon2id" }) produces. */
const ARGON2ID_RE = /^\$argon2id\$v=\d+\$m=\d+,t=\d+,p=\d+\$[A-Za-z0-9+/]+\$[A-Za-z0-9+/]+$/;

function portVar(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const port = Number(env[name] ?? fallback);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${name} must be a port number, got "${env[name]}"`);
  }
  return port;
}

function percentVar(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const percent = Number(env[name] || fallback);
  if (!Number.isInteger(percent) || percent < 1 || percent > 100) {
    throw new Error(`${name} must be a whole number from 1 to 100, got "${env[name]}"`);
  }
  return percent;
}

function checkHours(env: Record<string, string | undefined>): number {
  const hours = Number(env.ATLAS_CHECK_HOURS || 24);
  if (!Number.isInteger(hours) || hours < 0 || hours > 168) {
    throw new Error(`ATLAS_CHECK_HOURS must be a whole number from 0 to 168, got "${env.ATLAS_CHECK_HOURS}"`);
  }
  return hours;
}

function diskThresholds(env: Record<string, string | undefined>): DiskThresholds {
  const warn = percentVar(env, "ATLAS_DISK_WARN_PERCENT", 80);
  const critical = percentVar(env, "ATLAS_DISK_CRITICAL_PERCENT", 90);
  if (warn >= critical) {
    throw new Error(`ATLAS_DISK_WARN_PERCENT (${warn}) must be below ATLAS_DISK_CRITICAL_PERCENT (${critical})`);
  }
  return { warn, critical };
}

/** A CT ID as Proxmox allows them (100 and up). */
const CT_ID_RE = /^[1-9][0-9]{2,8}$/;

function ctIdsVar(env: Record<string, string | undefined>, name: string): number[] {
  const ids = (env[name] ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const id of ids) {
    if (!CT_ID_RE.test(id)) throw new Error(`${name} must be CT IDs separated by commas, got "${env[name]}"`);
  }
  return ids.map(Number);
}

/** HTTPS is on when both files exist. `incomplete`: someone wants it, but a file is missing. */
export function tlsState({ certPath, keyPath, explicit }: Config["tls"]): "on" | "off" | "incomplete" {
  const found = [certPath, keyPath].filter((path) => existsSync(path)).length;
  return found === 2 ? "on" : found || explicit ? "incomplete" : "off";
}

function hostOf(url: string | null): string | null {
  return url && URL.canParse(url) ? new URL(url).hostname.replace(/^\[|\]$/g, "") || null : null;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const port = portVar(env, "ATLAS_PORT", 8080);
  const passwordHash = env.ATLAS_PASSWORD_HASH || null;
  // Don't echo the value: it's a secret, and a mangled one is still close to it.
  if (passwordHash && !ARGON2ID_RE.test(passwordHash)) {
    throw new Error(
      "ATLAS_PASSWORD_HASH is not an argon2id hash. Make it with `bun server/src/main.ts hash-password` " +
        "and keep the single quotes in atlas.env.",
    );
  }
  const pveUrl = env.ATLAS_PVE_URL || null;
  const selfCts = ctIdsVar(env, "ATLAS_SELF_CT");
  if (selfCts.length > 1) throw new Error("ATLAS_SELF_CT must be one CT ID");
  const dataDir = env.ATLAS_DATA_DIR ?? join(process.cwd(), ".data");
  return {
    version: env.ATLAS_VERSION || "dev",
    port,
    dataDir,
    dbPath: join(dataDir, "atlas.db"),
    webDist: env.ATLAS_WEB_DIST ?? join(import.meta.dir, "../../web/dist"),
    production: env.NODE_ENV === "production",
    passwordHash,
    tls: {
      port: portVar(env, "ATLAS_TLS_PORT", 8443),
      publicPort: portVar(env, "ATLAS_PUBLIC_HTTPS_PORT", 443),
      certPath: env.ATLAS_TLS_CERT ?? join(dataDir, "tls", "cert.pem"),
      keyPath: env.ATLAS_TLS_KEY ?? join(dataDir, "tls", "key.pem"),
      explicit: Boolean(env.ATLAS_TLS_CERT || env.ATLAS_TLS_KEY),
    },
    ssh: {
      host: env.ATLAS_SSH_HOST || hostOf(pveUrl),
      port: portVar(env, "ATLAS_SSH_PORT", 22),
      user: env.ATLAS_SSH_USER ?? "root",
      keyPath: env.ATLAS_SSH_KEY ?? join(dataDir, "ssh", "id_ed25519"),
      hostKey: env.ATLAS_SSH_HOST_KEY || null,
    },
    proxmox: {
      url: pveUrl,
      node: env.ATLAS_PVE_NODE || null,
      tokenId: env.ATLAS_PVE_TOKEN_ID ?? "atlas@pve!app",
      tokenSecret: env.ATLAS_PVE_TOKEN_SECRET || null,
      caPath: env.ATLAS_PVE_CA ?? join(dataDir, "pve-root-ca.pem"),
      caPathExplicit: Boolean(env.ATLAS_PVE_CA),
      storage: env.ATLAS_PVE_STORAGE || "local-lvm",
    },
    checkHours: checkHours(env),
    disk: diskThresholds(env),
    power: { selfCt: selfCts[0] ?? null, criticalCts: ctIdsVar(env, "ATLAS_CRITICAL_CTS") },
  };
}
