import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { loadConfig } from "./config";
import { openDb } from "./db/client";
import { events } from "./db/schema";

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
      expect(await (await app.request("/ct/107")).text()).toBe("<p>atlas</p>");
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});

describe("db", () => {
  test("migrations create the events table", () => {
    const db = openDb(":memory:");
    db.insert(events).values({ ctId: 107, kind: "update", message: "pulled", at: new Date(0) }).run();
    expect(db.select().from(events).all()).toHaveLength(1);
  });
});

describe("config", () => {
  test("defaults", () => {
    const c = loadConfig({});
    expect(c.port).toBe(8080);
    expect(c.production).toBe(false);
  });

  test("Proxmox defaults, and an empty secret counts as unset", () => {
    const c = loadConfig({ ATLAS_DATA_DIR: "/data", ATLAS_PVE_TOKEN_SECRET: "" });
    expect(c.proxmox).toEqual({
      url: "https://192.168.1.99:8006",
      node: "pve",
      tokenId: "atlas@pve!app",
      tokenSecret: null,
      caPath: "/data/pve-root-ca.pem",
    });
    expect(c.ssh).toEqual({
      host: "192.168.1.99",
      port: 22,
      user: "root",
      keyPath: "/data/ssh/id_ed25519",
      hostKey: "SHA256:ak2DpNvpQgiVfLAVhrBgQpmwSq5jIOFC8Z3kcOfq3Bg",
    });
  });

  test("rejects a bad port", () => {
    expect(() => loadConfig({ ATLAS_PORT: "http" })).toThrow("ATLAS_PORT");
  });
});
