import { existsSync, readFileSync } from "node:fs";
import { createAtlasCtl } from "./atlas-ctl";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { NotConfiguredError, type Services } from "./ops";
import { createProxmoxClient, type PowerPolicy } from "./proxmox";
import { createRegistryClient } from "./registry";
import { getSetting } from "./settings";

export type ReloadableServices = Services & { reload(): void };

function effectivePower(config: Config, db?: Db): PowerPolicy {
  if (config.power.selfCt !== null || !db) return config.power;
  const saved = getSetting(db, "self_ct");
  const parsed = saved ? Number(saved) : Number.NaN;
  const selfCt = Number.isInteger(parsed) && parsed >= 100 ? parsed : null;
  return { selfCt, criticalCts: config.power.criticalCts };
}

/**
 * Build the real clients from config + persisted settings. A missing secret or
 * file makes that service a NotConfiguredError (the API answers 503 and says
 * what's missing) instead of stopping Atlas, so the UI can still sign in and
 * guide setup. Call `reload()` after host pairing to activate atlas-ctl live.
 */
export function buildServices(config: Config, db?: Db): ReloadableServices {
  const power = effectivePower(config, db);
  const services: ReloadableServices = {
    power,
    storage: config.proxmox.storage,
    disk: config.disk,
    proxmox: proxmoxFrom(config, power),
    atlasCtl: atlasCtlFrom(config, db),
    registry: () => createRegistryClient(),
    reload() {
      const nextPower = effectivePower(config, db);
      services.power = nextPower;
      services.proxmox = proxmoxFrom(config, nextPower);
      services.atlasCtl = atlasCtlFrom(config, db);
    },
  };
  return services;
}

function proxmoxFrom(config: Config, power: PowerPolicy): Services["proxmox"] {
  const p = config.proxmox;
  if (!p.url) return new NotConfiguredError("Proxmox isn't set up: ATLAS_PVE_URL is missing");
  if (!p.tokenSecret) return new NotConfiguredError("Proxmox isn't set up: ATLAS_PVE_TOKEN_SECRET is missing");
  let ca: string | null = null;
  if (existsSync(p.caPath)) {
    ca = readFileSync(p.caPath, "utf8");
  } else if (p.caPathExplicit) {
    return new NotConfiguredError(`Proxmox isn't set up: no cluster CA at ${p.caPath}`);
  }
  try {
    return createProxmoxClient({
      baseUrl: p.url,
      node: p.node,
      tokenId: p.tokenId,
      tokenSecret: p.tokenSecret,
      ca,
      power,
    });
  } catch (err) {
    return new NotConfiguredError(`Proxmox isn't set up: ${(err as Error).message}`);
  }
}

function atlasCtlFrom(config: Config, db?: Db): Services["atlasCtl"] {
  const s = config.ssh;
  const hostKey = s.hostKey ?? (db ? getSetting(db, "ssh_host_key") : null);
  if (!s.host) return new NotConfiguredError("atlas-ctl isn't set up: ATLAS_PVE_URL or ATLAS_SSH_HOST is missing");
  if (!hostKey) return new NotConfiguredError("atlas-ctl isn't set up: ATLAS_SSH_HOST_KEY is missing");
  if (!existsSync(s.keyPath)) return new NotConfiguredError(`atlas-ctl isn't set up: no SSH key at ${s.keyPath}`, true);
  try {
    return createAtlasCtl({
      host: s.host,
      port: s.port,
      username: s.user,
      privateKey: readFileSync(s.keyPath),
      hostKeyFingerprint: hostKey,
    });
  } catch (err) {
    return new NotConfiguredError(`atlas-ctl isn't set up: ${(err as Error).message}`, true);
  }
}
