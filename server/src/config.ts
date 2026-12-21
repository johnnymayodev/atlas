import { join } from "node:path";

export type Config = {
  /** Port the HTTP server listens on inside the container. */
  port: number;
  /** Folder for the SQLite DB and, later, TLS and SSH files. */
  dataDir: string;
  dbPath: string;
  /** Built web assets. Served only in production. */
  webDist: string;
  production: boolean;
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

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const port = Number(env.ATLAS_PORT ?? 8080);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`ATLAS_PORT must be a port number, got "${env.ATLAS_PORT}"`);
  }
  const dataDir = env.ATLAS_DATA_DIR ?? join(process.cwd(), ".data");
  return {
    port,
    dataDir,
    dbPath: join(dataDir, "atlas.db"),
    webDist: env.ATLAS_WEB_DIST ?? join(import.meta.dir, "../../web/dist"),
    production: env.NODE_ENV === "production",
    proxmox: {
      url: env.ATLAS_PVE_URL ?? "https://192.168.1.99:8006",
      node: env.ATLAS_PVE_NODE ?? "pve",
      tokenId: env.ATLAS_PVE_TOKEN_ID ?? "atlas@pve!app",
      tokenSecret: env.ATLAS_PVE_TOKEN_SECRET || null,
      caPath: env.ATLAS_PVE_CA ?? join(dataDir, "pve-root-ca.pem"),
    },
  };
}
