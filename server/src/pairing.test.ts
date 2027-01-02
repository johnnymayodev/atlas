import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { hashPassword, SESSION_COOKIE } from "./auth";
import { loadConfig } from "./config";
import { openDb } from "./db/client";
import { buildSetupScript, ensureSshKey } from "./pairing";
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
    // Pairing makes Atlas connect. Nothing listens here, so that fails at once.
    ATLAS_SSH_HOST: "127.0.0.1",
    ATLAS_SSH_PORT: "1",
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
    expect(start).toMatchObject({ expiresIn: 15 * 60_000 });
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

const NEEDED = "VM.Audit,VM.PowerMgmt,Sys.Audit,Datastore.Audit";
/** What Proxmox has: the privileges of the role AtlasOps (null: no such role), whether the token has it, and those it has otherwise. */
type Pve = { role: string | null; granted: boolean; other: string; agent: boolean };

describe("setup script on the host", () => {
  /** Runs the real script with every host path inside a temp folder, and stubs for the host's commands. */
  function runSetup(name: string, rows: Record<number, string>, existingConf?: string, pve: Partial<Pve> = {}, tokenId = "atlas@pve!app") {
    const root = join(dir, name);
    const bin = join(root, "bin");
    for (const d of [bin, "usr/local/sbin", "etc/atlas", "etc/pve/priv", "etc/ssh", "root"].map((d) => (d === bin ? d : join(root, d)))) {
      mkdirSync(d, { recursive: true });
    }
    const conf = join(root, "etc/atlas/cts.conf");
    if (existingConf !== undefined) writeFileSync(conf, existingConf);
    for (const [id, text] of Object.entries(rows)) writeFileSync(join(root, `rows${id}`), text);
    const stubs: Record<string, string> = {
      id: "echo 0",
      pct: `case $1 in list) echo "VMID Status Lock Name"; ${Object.keys(rows).map((id) => `echo "${id} running x"`).join("; ")} ;; exec) cat "${root}/rows$2" ;; esac`,
      // The download writes atlas-ctl; the callback to Atlas succeeds.
      curl: `while (($#)); do if [[ $1 == -o ]]; then printf '#!/bin/bash\\n' >"$2"; fi; shift; done`,
      install: `if [[ $1 == -d ]]; then exit 0; fi; cp "\${@: -2:1}" "\${@: -1}"; chmod 755 "\${@: -1}"`,
      "ssh-keygen": `echo "256 ${FINGERPRINT} host (ED25519)"`,
    };
    const { role, granted, other, agent } = { role: `${NEEDED},VM.GuestAgent.Audit`, granted: true, other: "", agent: true, ...pve };
    if (role !== null) writeFileSync(join(root, "role"), role);
    if (granted) writeFileSync(join(root, "granted"), "");
    writeFileSync(join(root, "calls"), "");
    const json = `json() { printf '%s' "$1" | tr , '\\n' | awk 'NF{printf "%s\\"%s\\":1", s, $0; s=","}'; }`;
    stubs.pvesh = `${json}; [[ -f "${root}/role" ]] || exit 2; echo "{$(json "$(cat "${root}/role")")}"`;
    stubs.pveum = `${json}
case "$1 $2 $3" in
  "user token permissions")
    [[ "$4!$5" == 'atlas@pve!app' ]] || exit 2
    echo "{\\"/\\":{$(json "${other},$([[ -f "${root}/granted" ]] && cat "${root}/role" 2>/dev/null)")}}" ;;
  "role modify AtlasOps")
    echo "$*" >>"${root}/calls"
    ${agent ? "" : `[[ "$*" != *GuestAgent* ]] || { echo "invalid privilege" >&2; exit 255; }`}
    printf ',%s' "\${@: -1}" >>"${root}/role" ;;
  "acl modify /") echo "$*" >>"${root}/calls"; touch "${root}/granted" ;;
  *) exit 1 ;;
esac`;
    for (const [cmd, body] of Object.entries(stubs)) {
      writeFileSync(join(bin, cmd), `#!/bin/bash\n${body}\n`);
      chmodSync(join(bin, cmd), 0o755);
    }
    const script = buildSetupScript({ atlasOrigin: ORIGIN, token: "t", publicKey: "ssh-ed25519 AAAA", tokenId }).replace(
      /(?<![\w}.])\/(usr\/local\/sbin|etc|root)(?=\/)/g,
      `${root}/$1`,
    );
    const r = Bun.spawnSync(["bash"], { stdin: Buffer.from(script), env: { PATH: `${bin}:${process.env.PATH}` }, stderr: "pipe" });
    return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString(), conf: readFileSync(conf, "utf8"), calls: readFileSync(join(root, "calls"), "utf8") };
  }

  const GITEA = "gitea/gitea:1\t/opt/gitea\n";
  // Another app in Atlas's CT comes first, so its folder must not be taken.
  const ATLAS = "redis:7\t/opt/cache\nghcr.io/johnnymayodev/atlas:v0\t/opt/atlas\n";
  const SECTION = "[211]\nrecipe = compose\ndir = /opt/atlas\nauto_rollback = yes\n";

  test("a new cts.conf lets Atlas update itself, and undo that alone", () => {
    const r = runSetup("fresh", { 207: GITEA, 211: ATLAS });
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.conf).toContain("[207]\nrecipe = compose\ndir = /opt/gitea\n");
    expect(r.conf).toEndWith(SECTION);
    expect(r.out).not.toContain("add this to");
  });

  test("an existing cts.conf stays as it is, and the script prints what to add", () => {
    const mine = "[207]\nrecipe = compose\ndir = /srv/mine\n";
    const r = runSetup("existing", { 207: GITEA, 211: ATLAS }, mine);
    expect([r.code, r.conf]).toEqual([0, mine]);
    expect(r.out).toEndWith(SECTION);
  });

  test("nothing to add when Atlas is already in it, or isn't from the published image", () => {
    expect(runSetup("done", { 211: ATLAS }, SECTION).out).not.toContain("update itself");
    const own = runSetup("own", { 211: "atlas:dev\t/opt/atlas\n" });
    expect(own.code).toBe(0);
    expect(own.conf).not.toContain("[211]");
  });

  const AGENT = "role modify AtlasOps --append 1 --privs VM.GuestAgent.Audit\n";
  const GRANT = "acl modify / --users atlas@pve --roles AtlasOps\nacl modify / --tokens atlas@pve!app --roles AtlasOps\n";

  test("a token with every permission is left alone", () => {
    const r = runSetup("perms-ok", {});
    expect([r.code, r.err, r.calls]).toEqual([0, "", ""]);
    expect(r.out).toContain("It has all it needs.");
  });

  test("adds only what the role lacks, and says what", () => {
    const r = runSetup("perms-add", {}, undefined, { role: "VM.Audit,Sys.Audit,Datastore.Audit" });
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.calls).toBe(`role modify AtlasOps --append 1 --privs VM.PowerMgmt\n${AGENT}`);
    expect(r.out).toContain("Added to the role AtlasOps: VM.PowerMgmt\n");
    expect(r.out).toContain("Added to the role AtlasOps: VM.GuestAgent.Audit");
  });

  test("a Proxmox without the guest agent privilege still gets the rest", () => {
    const r = runSetup("perms-old", {}, undefined, { role: "VM.Audit", agent: false });
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.calls).toBe(`role modify AtlasOps --append 1 --privs VM.PowerMgmt,Sys.Audit,Datastore.Audit\n${AGENT}`);
    expect(r.out).toContain("Proxmox VE 9 or later");
  });

  test("gives the role to a token that doesn't have it", () => {
    expect(runSetup("perms-grant", {}, undefined, { granted: false }).calls).toBe(GRANT);
  });

  test("a role with another name stays as it is, and the script says what it lacks", () => {
    const r = runSetup("perms-named", {}, undefined, { role: null, other: NEEDED });
    expect([r.code, r.calls]).toEqual([0, ""]);
    expect(r.out).toContain("It lacks VM.GuestAgent.Audit. There's no role called AtlasOps");
  });

  test("a token it can't read doesn't stop the setup", () => {
    const r = runSetup("perms-gone", { 207: GITEA }, undefined, {}, "atlas@pve!gone");
    expect([r.code, r.calls]).toEqual([0, ""]);
    expect(r.conf).toContain("[207]");
  });

  test("a token ID that Proxmox couldn't have never gets into the script", () => {
    const script = buildSetupScript({ atlasOrigin: ORIGIN, token: "t", publicKey: "ssh-ed25519 AAAA", tokenId: "x'; touch /tmp/y #@pve!a" });
    expect(script).not.toContain("touch /tmp/y");
    expect(script).not.toContain("pveum");
  });
});
