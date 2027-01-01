import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { openDb } from "./db/client";
import { events } from "./db/schema";
import { buildServices } from "./services";

describe("app", () => {
  test("health check answers ok", async () => {
    const app = createApp(loadConfig({}), openDb(":memory:"));
    const res = await app.request("/api/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test("unknown API paths need a session first (404s are in auth.test.ts)", async () => {
    const app = createApp(loadConfig({}), openDb(":memory:"));
    const res = await app.request("/api/nope");
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "sign in required" });
  });

  test("production serves the built web app and falls back to index.html", async () => {
    const dist = mkdtempSync(join(tmpdir(), "atlas-web-"));
    try {
      writeFileSync(join(dist, "index.html"), "<p>atlas</p>");
      writeFileSync(join(dist, "app.js"), "console.log(1)");
      const config = loadConfig({ NODE_ENV: "production", ATLAS_WEB_DIST: dist });
      const app = createApp(config, openDb(":memory:"));
      expect(await (await app.request("/app.js")).text()).toBe("console.log(1)");
      expect(await (await app.request("/ct/207")).text()).toBe("<p>atlas</p>");
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});

describe("db", () => {
  test("migrations create the events table", () => {
    const db = openDb(":memory:");
    db.insert(events).values({ ctId: 207, kind: "update", message: "pulled", at: new Date(0) }).run();
    expect(db.select().from(events).all()).toHaveLength(1);
  });
});

describe("config", () => {
  test("defaults", () => {
    const c = loadConfig({});
    expect(c.port).toBe(8080);
    expect(c.production).toBe(false);
    expect(c.version).toBe("dev");
    expect(loadConfig({ ATLAS_VERSION: "v0.6.0" }).version).toBe("v0.6.0");
  });

  test("Proxmox defaults, and an empty secret counts as unset", () => {
    const c = loadConfig({ ATLAS_DATA_DIR: "/data", ATLAS_PVE_URL: "https://192.0.2.10:8006", ATLAS_PVE_TOKEN_SECRET: "" });
    expect(c.proxmox).toEqual({
      url: "https://192.0.2.10:8006",
      node: null,
      tokenId: "atlas@pve!app",
      tokenSecret: null,
      caPath: "/data/pve-root-ca.pem",
      caPathExplicit: false,
      storage: "local-lvm",
    });
    expect(c.ssh).toEqual({
      host: "192.0.2.10",
      port: 22,
      user: "root",
      keyPath: "/data/ssh/id_ed25519",
      hostKey: null,
    });
    expect(c.power).toEqual({ selfCt: null, criticalCts: [] });
  });

  test("Proxmox works without a CA file by default, but rejects an explicit missing ATLAS_PVE_CA", () => {
    const base = {
      ATLAS_DATA_DIR: "/nonexistent/atlas-data",
      ATLAS_PVE_URL: "https://192.0.2.10:8006",
      ATLAS_PVE_TOKEN_SECRET: "0b5f4a3e-9c2d-4e1f-8a7b-6c5d4e3f2a1b",
    };
    const withoutCa = buildServices(loadConfig(base));
    expect(withoutCa.proxmox).not.toBeInstanceOf(Error);

    const explicitMissing = buildServices(loadConfig({ ...base, ATLAS_PVE_CA: "/nonexistent/custom-ca.pem" }));
    expect((explicitMissing.proxmox as Error).message).toContain("no cluster CA at /nonexistent/custom-ca.pem");
  });

  test("nothing points at a host until it's set", () => {
    const c = loadConfig({});
    expect([c.proxmox.url, c.ssh.host, c.ssh.hostKey]).toEqual([null, null, null]);
    const s = buildServices(c);
    expect((s.proxmox as Error).message).toBe("Proxmox isn't set up: ATLAS_PVE_URL is missing");
    expect((s.atlasCtl as Error).message).toBe("atlas-ctl isn't set up: ATLAS_PVE_URL or ATLAS_SSH_HOST is missing");
  });

  test("a missing host key pin is reported, never skipped", () => {
    const s = buildServices(loadConfig({ ATLAS_SSH_HOST: "192.0.2.10" }));
    expect((s.atlasCtl as Error).message).toBe("atlas-ctl isn't set up: ATLAS_SSH_HOST_KEY is missing");
  });

  test("ATLAS_SSH_HOST wins over the Proxmox URL's host", () => {
    const c = loadConfig({ ATLAS_PVE_URL: "https://pve.example.com:8006", ATLAS_SSH_HOST: "192.0.2.10" });
    expect(c.ssh.host).toBe("192.0.2.10");
  });

  test("Atlas's own CT and the critical CTs", () => {
    expect(loadConfig({ ATLAS_SELF_CT: "211", ATLAS_CRITICAL_CTS: "201, 204" }).power).toEqual({
      selfCt: 211,
      criticalCts: [201, 204],
    });
    expect(() => loadConfig({ ATLAS_SELF_CT: "atlas" })).toThrow("ATLAS_SELF_CT");
    expect(() => loadConfig({ ATLAS_SELF_CT: "211,212" })).toThrow("ATLAS_SELF_CT");
    expect(() => loadConfig({ ATLAS_CRITICAL_CTS: "201;204" })).toThrow("ATLAS_CRITICAL_CTS");
  });

  test("disk thresholds", () => {
    const at = (warn?: string, critical?: string) =>
      loadConfig({ ATLAS_DISK_WARN_PERCENT: warn, ATLAS_DISK_CRITICAL_PERCENT: critical }).disk;
    expect(at()).toEqual({ warn: 80, critical: 90 });
    expect(at("70", "85")).toEqual({ warn: 70, critical: 85 });
    expect(at("", "")).toEqual({ warn: 80, critical: 90 });
    for (const bad of ["0", "101", "79.5", "80%"]) expect(() => at(bad)).toThrow("ATLAS_DISK_WARN_PERCENT");
    expect(() => at("95")).toThrow("must be below ATLAS_DISK_CRITICAL_PERCENT (90)");
    expect(() => at("90", "90")).toThrow("must be below");
  });

  test("rejects a bad port", () => {
    expect(() => loadConfig({ ATLAS_PORT: "http" })).toThrow("ATLAS_PORT");
  });
});
