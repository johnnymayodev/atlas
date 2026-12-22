import { existsSync, readFileSync } from "node:fs";
import { createAtlasCtl } from "./atlas-ctl";
import type { Config } from "./config";
import { NotConfiguredError, type Services } from "./ops";
import { createProxmoxClient } from "./proxmox";
import { createRegistryClient } from "./registry";

/**
 * Build the real clients from config. A missing secret or file makes that
 * service a NotConfiguredError (the API answers 503 and says what's missing)
 * instead of stopping Atlas, so the UI can still sign in and explain.
 */
export function buildServices(config: Config): Services {
  return {
    power: config.power,
    storage: config.proxmox.storage,
    proxmox: proxmoxFrom(config),
    atlasCtl: atlasCtlFrom(config),
    registry: () => createRegistryClient(),
  };
}

function proxmoxFrom(config: Config): Services["proxmox"] {
  const p = config.proxmox;
  if (!p.url) return new NotConfiguredError("Proxmox isn't set up: ATLAS_PVE_URL is missing");
  if (!p.tokenSecret) return new NotConfiguredError("Proxmox isn't set up: ATLAS_PVE_TOKEN_SECRET is missing");
  if (!existsSync(p.caPath)) return new NotConfiguredError(`Proxmox isn't set up: no cluster CA at ${p.caPath}`);
  try {
    return createProxmoxClient({
      baseUrl: p.url,
      node: p.node,
      tokenId: p.tokenId,
      tokenSecret: p.tokenSecret,
      ca: readFileSync(p.caPath, "utf8"),
      power: config.power,
    });
  } catch (err) {
    return new NotConfiguredError(`Proxmox isn't set up: ${(err as Error).message}`);
  }
}

function atlasCtlFrom(config: Config): Services["atlasCtl"] {
  const s = config.ssh;
  if (!s.host) return new NotConfiguredError("atlas-ctl isn't set up: ATLAS_PVE_URL or ATLAS_SSH_HOST is missing");
  if (!s.hostKey) return new NotConfiguredError("atlas-ctl isn't set up: ATLAS_SSH_HOST_KEY is missing");
  if (!existsSync(s.keyPath)) return new NotConfiguredError(`atlas-ctl isn't set up: no SSH key at ${s.keyPath}`);
  try {
    return createAtlasCtl({
      host: s.host,
      port: s.port,
      username: s.user,
      privateKey: readFileSync(s.keyPath),
      hostKeyFingerprint: s.hostKey,
    });
  } catch (err) {
    return new NotConfiguredError(`atlas-ctl isn't set up: ${(err as Error).message}`);
  }
}
