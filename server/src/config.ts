import { join } from "node:path";

export type Config = {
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
  };
  /** SSH to the Proxmox host, where the key is forced to atlas-ctl. */
  ssh: {
    host: string;
    port: number;
    user: string;
    /** Private key file (`ssh-keygen -t ed25519 -N ""`). Secret. */
    keyPath: string;
    /** Pinned host key, `SHA256:…` as `ssh-keygen -lf` prints it. */
    hostKey: string;
  };
  proxmox: {
    url: string;
    node: string;
    tokenId: string;
    /** Secret. Never log it. Null until set in /root/atlas.env. */
    tokenSecret: string | null;
    /** Cluster CA PEM copied from /etc/pve/pve-root-ca.pem on the host. */
    caPath: string;
  };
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
  const dataDir = env.ATLAS_DATA_DIR ?? join(process.cwd(), ".data");
  return {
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
    },
    ssh: {
      host: env.ATLAS_SSH_HOST ?? "192.168.1.99",
      port: portVar(env, "ATLAS_SSH_PORT", 22),
      user: env.ATLAS_SSH_USER ?? "root",
      keyPath: env.ATLAS_SSH_KEY ?? join(dataDir, "ssh", "id_ed25519"),
      hostKey: env.ATLAS_SSH_HOST_KEY ?? "SHA256:ak2DpNvpQgiVfLAVhrBgQpmwSq5jIOFC8Z3kcOfq3Bg",
    },
    proxmox: {
      url: env.ATLAS_PVE_URL ?? "https://192.168.1.99:8006",
      node: env.ATLAS_PVE_NODE ?? "pve",
      tokenId: env.ATLAS_PVE_TOKEN_ID ?? "atlas@pve!app",
      tokenSecret: env.ATLAS_PVE_TOKEN_SECRET || null,
      caPath: env.ATLAS_PVE_CA ?? join(dataDir, "pve-root-ca.pem"),
    },
  };
}
