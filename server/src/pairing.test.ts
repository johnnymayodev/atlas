import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { hashPassword, SESSION_COOKIE } from "./auth";
import { loadConfig } from "./config";
import { openDb } from "./db/client";
import { ensureSshKey } from "./pairing";
import { getSetting } from "./settings";

const PASSWORD = "correct horse battery";
const FINGERPRINT = "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
const ORIGIN = "http://192.0.2.211:8080";
const IP = { requestIP: () => ({ address: "192.0.2.50" }) };

let HASH: string;
let dir: string;

beforeAll(async () => {
  HASH = await hashPassword(PASSWORD);
  dir = mkdtempSync(join(tmpdir(), "atlas-pair-"));
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function setup(subDir: string) {
  let now = 1_800_000_000_000;
  const dataDir = join(dir, subDir);
  const db = openDb(":memory:");
  const config = loadConfig({
    ATLAS_DATA_DIR: dataDir,
    ATLAS_PASSWORD_HASH: HASH,
    ATLAS_PVE_URL: "https://192.0.2.10:8006",
  });
  const app = createApp(config, db, { now: () => now });
  const login = await app.request(
    `${ORIGIN}/api/login`,
    { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) },
    IP,
  );
  const cookie = login.headers.get("set-cookie")!.match(new RegExp(`${SESSION_COOKIE}=[^;]+`))![0];
  const get = (path: string) => app.request(`${ORIGIN}${path}`, { headers: { Cookie: cookie } }, IP);
  const post = (path: string, body?: unknown) =>
    app.request(
      `${ORIGIN}${path}`,
      {
        method: "POST",
        headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      IP,
    );
  return { app, db, dataDir, config, get, post, advance: (ms: number) => void (now += ms) };
}

describe("SSH key generation", () => {
  test("creates a mode-600 ed25519 keypair once and reuses it", () => {
    const keyPath = join(dir, "ssh-test", "id_ed25519");
    const first = ensureSshKey(keyPath);
    expect(first.publicKey).toMatch(/^ssh-ed25519 [A-Za-z0-9+/]+=*$/);
    expect(existsSync(keyPath)).toBe(true);
    expect(existsSync(`${keyPath}.pub`)).toBe(true);
    expect(statSync(keyPath).mode & 0o777).toBe(0o600);

    const second = ensureSshKey(keyPath);
    expect(second.publicKey).toBe(first.publicKey);
    expect(second.privateKey.equals(first.privateKey)).toBe(true);
  });
});

describe("host pairing flow", () => {
  test("start -> setup.sh -> atlas-ctl -> complete enables Docker updates live", async () => {
    const { app, db, get, post } = await setup("flow");

    // Before pairing, dockerUpdatesEnabled is false.
    const before = (await (await get("/api/overview")).json()) as { dockerUpdatesEnabled: boolean };
    expect(before.dockerUpdatesEnabled).toBe(false);

    // Start pairing (authenticated).
    const startRes = await post("/api/pair/start");
    expect(startRes.status).toBe(200);
    const start = (await startRes.json()) as { command: string; publicKey: string; expiresAt: number; paired: boolean };
    expect(start.paired).toBe(false);
    expect(start.command).toContain(`${ORIGIN}/api/pair/setup.sh?token=`);
    const token = start.command.match(/token=([A-Za-z0-9_-]+)/)![1]!;

    // Invalid token is rejected on setup.sh, atlas-ctl, and complete.
    expect((await app.request(`${ORIGIN}/api/pair/setup.sh?token=wrong`)).status).toBe(401);
    expect((await app.request(`${ORIGIN}/api/pair/atlas-ctl?token=wrong`)).status).toBe(401);
    expect(
      (
        await app.request(`${ORIGIN}/api/pair/complete`, {
          method: "POST",
          headers: { Authorization: "Bearer wrong", "Content-Type": "application/json" },
          body: JSON.stringify({ hostKey: FINGERPRINT }),
        })
      ).status,
    ).toBe(401);

    // Valid token serves syntactically valid bash setup script and atlas-ctl.
    const scriptRes = await app.request(`${ORIGIN}/api/pair/setup.sh?token=${token}`);
    expect(scriptRes.status).toBe(200);
    const script = await scriptRes.text();
    expect(script).toContain(start.publicKey);
    expect(script).toContain(ORIGIN);
    const syntax = Bun.spawnSync(["bash", "-n"], { stdin: Buffer.from(script) });
    expect(syntax.exitCode).toBe(0);

    const ctlRes = await app.request(`${ORIGIN}/api/pair/atlas-ctl?token=${token}`);
    expect(ctlRes.status).toBe(200);
    expect(await ctlRes.text()).toContain("atlas-ctl");

    // Completing with bad fingerprint fails without consuming the token.
    const badComplete = await app.request(`${ORIGIN}/api/pair/complete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ hostKey: "not-a-fingerprint" }),
    });
    expect(badComplete.status).toBe(400);

    // Completing with valid fingerprint + selfCt saves settings and activates atlas-ctl live.
    const okComplete = await app.request(`${ORIGIN}/api/pair/complete`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ hostKey: FINGERPRINT, selfCt: 211 }),
    });
    expect(okComplete.status).toBe(200);
    expect(getSetting(db, "ssh_host_key")).toBe(FINGERPRINT);
    expect(getSetting(db, "self_ct")).toBe("211");

    // Token is single-use: replaying it is refused.
    expect((await app.request(`${ORIGIN}/api/pair/setup.sh?token=${token}`)).status).toBe(401);

    // Overview immediately reports dockerUpdatesEnabled: true with no restart.
    const after = (await (await get("/api/overview")).json()) as { dockerUpdatesEnabled: boolean };
    expect(after.dockerUpdatesEnabled).toBe(true);
  });

  test("expired pairing token is rejected", async () => {
    const { app, post, advance } = await setup("expiry");
    const start = (await (await post("/api/pair/start")).json()) as { command: string };
    const token = start.command.match(/token=([A-Za-z0-9_-]+)/)![1]!;
    advance(16 * 60 * 1000);
    expect((await app.request(`${ORIGIN}/api/pair/setup.sh?token=${token}`)).status).toBe(401);
  });

  test("manual fingerprint entry works for authenticated admin", async () => {
    const { app, db, get, post } = await setup("manual");
    // Unauthenticated refused.
    expect(
      (
        await app.request(`${ORIGIN}/api/pair/manual`, {
          method: "POST",
          headers: { Origin: ORIGIN, "Content-Type": "application/json" },
          body: JSON.stringify({ hostKey: FINGERPRINT }),
        })
      ).status,
    ).toBe(401);

    // Bad fingerprint refused.
    expect((await post("/api/pair/manual", { hostKey: "bad" })).status).toBe(400);

    // Valid fingerprint enables Docker updates immediately.
    expect((await post("/api/pair/manual", { hostKey: FINGERPRINT })).status).toBe(200);
    expect(getSetting(db, "ssh_host_key")).toBe(FINGERPRINT);
    const after = (await (await get("/api/overview")).json()) as { dockerUpdatesEnabled: boolean };
    expect(after.dockerUpdatesEnabled).toBe(true);
  });
});
