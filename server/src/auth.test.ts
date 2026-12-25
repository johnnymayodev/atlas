import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "./app";
import { createLoginLimiter, hashPassword, IDLE_MS, SESSION_COOKIE } from "./auth";
import { loadConfig } from "./config";
import { openDb } from "./db/client";
import { sessions } from "./db/schema";
import { type HashIo, runHashPassword } from "./hash-password";
import { httpRedirect, IDLE_TIMEOUT_S, startServer } from "./server";

const PASSWORD = "correct horse battery";
let HASH: string;
beforeAll(async () => {
  HASH = await hashPassword(PASSWORD);
});

const ORIGIN = "http://localhost";
const IP_A = { requestIP: () => ({ address: "192.0.2.50" }) };
const IP_B = { requestIP: () => ({ address: "192.0.2.51" }) };

function setup(extraEnv: Record<string, string> = {}) {
  let now = 1_800_000_000_000;
  const db = openDb(":memory:");
  const config = loadConfig({ ATLAS_PASSWORD_HASH: HASH, ...extraEnv });
  const app = createApp(config, db, { now: () => now });
  const req = (path: string, init: RequestInit = {}, env: object = IP_A) => app.request(path, init, env);
  const post = (path: string, body?: unknown, headers: Record<string, string> = {}, env: object = IP_A) =>
    req(
      path,
      {
        method: "POST",
        headers: { Origin: ORIGIN, "Content-Type": "application/json", ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      env,
    );
  const login = (password = PASSWORD, env: object = IP_A) => post("/api/login", { password }, {}, env);
  return {
    db,
    app,
    req,
    post,
    login,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

function cookieFrom(res: Response): string {
  const set = res.headers.get("set-cookie") ?? "";
  const m = set.match(new RegExp(`${SESSION_COOKIE}=([^;]*)`));
  if (!m?.[1]) throw new Error(`no session cookie in "${set}"`);
  return `${SESSION_COOKIE}=${m[1]}`;
}

describe("sign-in", () => {
  test("the right password starts a session with a locked-down cookie over https", async () => {
    const { app, db } = setup({ NODE_ENV: "production" });
    const res = await app.request(
      "https://localhost/api/login",
      {
        method: "POST",
        headers: { Origin: "https://localhost", "Content-Type": "application/json" },
        body: JSON.stringify({ password: PASSWORD }),
      },
      IP_A,
    );
    expect(res.status).toBe(200);
    const set = res.headers.get("set-cookie")!;
    expect(set).toContain("HttpOnly");
    expect(set).toContain("Secure");
    expect(set).toContain("SameSite=Strict");
    expect(set).toContain("Path=/");
    expect(set).toContain(`Max-Age=${IDLE_MS / 1000}`);
    // The DB stores a hash of the token, not the token.
    const token = cookieFrom(res).split("=")[1]!;
    const rows = db.select().from(sessions).all();
    expect(rows).toHaveLength(1);
    expect(rows[0]!.id).not.toBe(token);
    expect(rows[0]!.id).toMatch(/^[0-9a-f]{64}$/);
    const s = await app.request("https://localhost/api/session", { headers: { Cookie: cookieFrom(res) } }, IP_A);
    expect(await s.json()).toEqual({ authenticated: true, passwordSet: true });
  });

  test("plain http leaves Secure off so LAN HTTP login works out of the box", async () => {
    const res = await setup({ NODE_ENV: "production" }).login();
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("HttpOnly");
    expect(res.headers.get("set-cookie")).not.toContain("Secure");
  });

  test("first-run setup creates the admin password in SQLite and signs in", async () => {
    const db = openDb(":memory:");
    const app = createApp(loadConfig({}), db);
    expect(await (await app.request("/api/session")).json()).toEqual({ authenticated: false, passwordSet: false });

    // Too short is refused.
    const shortRes = await app.request(
      "/api/setup-password",
      { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ password: "short" }) },
      IP_A,
    );
    expect(shortRes.status).toBe(400);

    // Cross-origin is refused.
    const crossOrigin = await app.request(
      "/api/setup-password",
      { method: "POST", headers: { Origin: "http://evil.example", "Content-Type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) },
      IP_A,
    );
    expect(crossOrigin.status).toBe(403);

    // Valid password sets it and signs in immediately.
    const ok = await app.request(
      "/api/setup-password",
      { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) },
      IP_A,
    );
    expect(ok.status).toBe(200);
    const cookie = cookieFrom(ok);
    expect(await (await app.request("/api/session", { headers: { Cookie: cookie } })).json()).toEqual({
      authenticated: true,
      passwordSet: true,
    });

    // Can't be overwritten once set.
    const again = await app.request(
      "/api/setup-password",
      { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ password: "another long password" }) },
      IP_A,
    );
    expect(again.status).toBe(409);

    // Login works with the newly saved password.
    const loginRes = await app.request(
      "/api/login",
      { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json" }, body: JSON.stringify({ password: PASSWORD }) },
      IP_A,
    );
    expect(loginRes.status).toBe(200);
  });

  test("setup-password is refused when ATLAS_PASSWORD_HASH is already set in env", async () => {
    const { post } = setup();
    expect((await post("/api/setup-password", { password: "another long password" })).status).toBe(409);
  });

  test("a wrong password is refused", async () => {
    const { login } = setup();
    const res = await login("nope");
    expect(res.status).toBe(401);
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  test.each([
    ["no body", undefined],
    ["no password", {}],
    ["empty password", { password: "" }],
    ["not a string", { password: 123 }],
    ["too long", { password: "x".repeat(1025) }],
  ])("bad request: %s", async (_name, body) => {
    const { post } = setup();
    expect((await post("/api/login", body)).status).toBe(400);
  });

  test("without ATLAS_PASSWORD_HASH sign-in is disabled", async () => {
    const db = openDb(":memory:");
    const app = createApp(loadConfig({}), db);
    const res = await app.request(
      "/api/login",
      { method: "POST", headers: { Origin: ORIGIN }, body: JSON.stringify({ password: PASSWORD }) },
      IP_A,
    );
    expect(res.status).toBe(503);
    expect(await (await app.request("/api/session")).json()).toEqual({ authenticated: false, passwordSet: false });
  });

  test("a mangled hash in the env stops startup without echoing it", () => {
    const mangled = "=19=65536,t=2,p=1";
    let message = "";
    try {
      loadConfig({ ATLAS_PASSWORD_HASH: mangled });
    } catch (err) {
      message = (err as Error).message;
    }
    expect(message).toContain("single quotes");
    expect(message).not.toContain(mangled);
  });
});

describe("sessions", () => {
  test("every API path but health, login, logout and session needs a session", async () => {
    const { req, login } = setup();
    expect((await req("/api/nope")).status).toBe(401);
    expect((await req("/api/health")).status).toBe(200);
    const cookie = cookieFrom(await login());
    const res = await req("/api/nope", { headers: { Cookie: cookie } });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not found" });
  });

  test("a session ends after 12 h idle, and use keeps it alive", async () => {
    const { req, login, advance, db } = setup();
    const cookie = cookieFrom(await login());
    const ok = async () => (await req("/api/nope", { headers: { Cookie: cookie } })).status;
    advance(IDLE_MS - 60_000);
    expect(await ok()).toBe(404); // still alive, and this request refreshes it
    advance(IDLE_MS - 60_000);
    expect(await ok()).toBe(404);
    advance(IDLE_MS);
    expect(await ok()).toBe(401);
    expect(db.select().from(sessions).all()).toHaveLength(0);
  });

  test("logout ends the session", async () => {
    const { req, post, login } = setup();
    const cookie = cookieFrom(await login());
    const out = await post("/api/logout", undefined, { Cookie: cookie });
    expect(out.status).toBe(200);
    expect(out.headers.get("set-cookie")).toContain(`${SESSION_COOKIE}=;`);
    expect((await req("/api/nope", { headers: { Cookie: cookie } })).status).toBe(401);
  });

  test("a made-up cookie is refused", async () => {
    const { req } = setup();
    expect((await req("/api/nope", { headers: { Cookie: `${SESSION_COOKIE}=forged` } })).status).toBe(401);
  });

  test("expired sessions are cleaned up at the next sign-in", async () => {
    const { login, advance, db } = setup();
    await login();
    advance(IDLE_MS + 1);
    await login();
    expect(db.select().from(sessions).all()).toHaveLength(1);
  });
});

describe("lockout", () => {
  test("5 failures in 15 min lock the IP out, even with the right password", async () => {
    const { login, advance } = setup();
    for (let i = 0; i < 5; i++) expect((await login("nope")).status).toBe(401);
    const locked = await login();
    expect(locked.status).toBe(429);
    expect(locked.headers.get("retry-after")).toBe("900");
    expect(await locked.json()).toEqual({ error: "too many failed sign-ins, try again in 15 min" });
    // Another IP is unaffected.
    expect((await login(PASSWORD, IP_B)).status).toBe(200);
    // The window slides: after 15 min the IP may try again.
    advance(15 * 60 * 1000 + 1);
    expect((await login()).status).toBe(200);
  });

  test("a success clears the count", async () => {
    const { login } = setup();
    for (let i = 0; i < 4; i++) await login("nope");
    expect((await login()).status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await login("nope")).status).toBe(401);
    expect((await login()).status).toBe(200);
  });

  test("parallel guesses can't slip past the limit", async () => {
    const { login } = setup();
    const results = await Promise.all(Array.from({ length: 12 }, () => login("nope")));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(7);
  });

  test("the limiter forgets old IPs past its cap", () => {
    const limiter = createLoginLimiter({ max: 1, now: () => 0 });
    limiter.fail("first");
    for (let i = 0; i < 10_000; i++) limiter.fail(`ip${i}`);
    expect(limiter.retryAfter("first")).toBe(0);
    expect(limiter.retryAfter("ip9999")).toBeGreaterThan(0);
  });
});

describe("same-origin check on every state-changing request", () => {
  test.each([
    ["a foreign Origin", { Origin: "http://evil.example" }, 403],
    ["Origin null (sandboxed frame)", { Origin: "null" }, 403],
    ["no Origin and a cross-site fetch", { "Sec-Fetch-Site": "cross-site" }, 403],
    ["no Origin and no Sec-Fetch-Site (curl)", {}, 403],
    ["no Origin but same-origin fetch metadata", { "Sec-Fetch-Site": "same-origin" }, 200],
    ["the matching Origin", { Origin: ORIGIN }, 200],
  ])("%s", async (_name, headers, status) => {
    const { app } = setup();
    const res = await app.request(
      "/api/login",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({ password: PASSWORD }),
      },
      IP_A,
    );
    expect(res.status).toBe(status);
    if (status === 403) expect(await res.json()).toEqual({ error: "cross-origin request refused" });
  });

  test("applies to form posts and to signed-in requests too", async () => {
    const { app, login } = setup();
    const cookie = cookieFrom(await login());
    const res = await app.request(
      "/api/logout",
      {
        method: "POST",
        headers: { Origin: "http://evil.example", "Content-Type": "application/x-www-form-urlencoded", Cookie: cookie },
      },
      IP_A,
    );
    expect(res.status).toBe(403);
  });

  test("GET is not checked", async () => {
    const { app } = setup();
    expect((await app.request("/api/health", { headers: { Origin: "http://evil.example" } })).status).toBe(200);
  });
});

describe("HTTP redirect", () => {
  const redirect = httpRedirect(443);

  test("sends browsers to https on the same host, keeping path and query", () => {
    const res = redirect(new Request("http://192.0.2.211/ct/207?tab=log", { headers: { Host: "192.0.2.211" } }));
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("https://192.0.2.211/ct/207?tab=log");
  });

  test("drops the HTTP port and adds a non-default HTTPS port", () => {
    const res = httpRedirect(8443)(new Request("http://atlas.lan:8080/", { headers: { Host: "atlas.lan:8080" } }));
    expect(res.headers.get("location")).toBe("https://atlas.lan:8443/");
  });

  test("still answers the Docker healthcheck over http", async () => {
    const res = redirect(new Request("http://127.0.0.1:8080/api/health"));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test("refuses a Host header that isn't a host", () => {
    const res = redirect(new Request("http://x/", { headers: { Host: "evil.example/@x" } }));
    expect(res.status).toBe(400);
  });
});

describe("HTTPS server", () => {
  let dir: string;
  let servers: ReturnType<typeof startServer> | null = null;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "atlas-https-"));
    const p = Bun.spawnSync(
      ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=atlas"]
        .concat(["-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")])
        .concat(["-addext", "subjectAltName=IP:127.0.0.1"]),
      { stderr: "pipe" },
    );
    if (p.exitCode !== 0) throw new Error(p.stderr.toString());
  });

  afterAll(() => {
    servers?.https?.stop(true);
    servers?.http.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });

  test("serves the app over TLS and redirects plain HTTP", async () => {
    const config = loadConfig({
      ATLAS_PORT: "18080",
      ATLAS_TLS_PORT: "18443",
      ATLAS_PUBLIC_HTTPS_PORT: "18443",
      ATLAS_TLS_CERT: join(dir, "cert.pem"),
      ATLAS_TLS_KEY: join(dir, "key.pem"),
    });
    servers = startServer(config, createApp(config, openDb(":memory:")));
    expect(servers.https).not.toBeNull();
    const ca = await Bun.file(join(dir, "cert.pem")).text();
    const res = await fetch("https://127.0.0.1:18443/api/health", { tls: { ca } } as RequestInit);
    expect(await res.json()).toEqual({ ok: true });
    const r = await fetch("http://127.0.0.1:18080/ct/207", { redirect: "manual" });
    expect(r.status).toBe(308);
    expect(r.headers.get("location")).toBe("https://127.0.0.1:18443/ct/207");
  });

  test("without a cert it serves plain HTTP only", () => {
    const config = loadConfig({ ATLAS_PORT: "18081", ATLAS_TLS_CERT: join(dir, "missing.pem") });
    const s = startServer(config, createApp(config, openDb(":memory:")));
    try {
      expect(s.https).toBeNull();
      expect(s.http.port).toBe(18081);
    } finally {
      s.http.stop(true);
    }
  });

  test("gives slow requests longer than atlas-ctl may take, with and without TLS", () => {
    expect(IDLE_TIMEOUT_S).toBeGreaterThan(120);
    const serve = spyOn(Bun, "serve").mockImplementation((() => ({})) as never);
    try {
      const app = createApp(loadConfig({}), openDb(":memory:"));
      startServer(loadConfig({ ATLAS_TLS_CERT: join(dir, "missing.pem") }), app);
      startServer(loadConfig({ ATLAS_TLS_CERT: join(dir, "cert.pem"), ATLAS_TLS_KEY: join(dir, "key.pem") }), app);
      const appServers = serve.mock.calls.map(([o]) => o).filter((o) => o.fetch === app.fetch);
      expect(appServers.map((o) => (o as { idleTimeout?: number }).idleTimeout)).toEqual([IDLE_TIMEOUT_S, IDLE_TIMEOUT_S]);
    } finally {
      serve.mockRestore();
    }
  });
});

describe("hash-password", () => {
  function io(opts: { tty: boolean; stdin?: string; lines?: (string | null)[] }) {
    const out: string[] = [];
    const err: string[] = [];
    const echo: boolean[] = [];
    const lines = [...(opts.lines ?? [])];
    const value: HashIo = {
      isTTY: opts.tty,
      readAll: async () => opts.stdin ?? "",
      readLine: async () => (lines.length ? (lines.shift() ?? null) : null),
      setEcho: (on) => void echo.push(on),
      err: (t) => void err.push(t),
      out: (t) => void out.push(t),
    };
    return { value, out, err, echo };
  }

  test("piped: prints a single-quoted line that verifies", async () => {
    const t = io({ tty: false, stdin: `${PASSWORD}\n` });
    expect(await runHashPassword(hashPassword, t.value)).toBe(0);
    const line = t.out.join("");
    const m = line.match(/^ATLAS_PASSWORD_HASH='(\$argon2id\$[^']+)'\n$/);
    expect(m).not.toBeNull();
    expect(await Bun.password.verify(PASSWORD, m![1]!)).toBe(true);
    expect(() => loadConfig({ ATLAS_PASSWORD_HASH: m![1]! })).not.toThrow();
  });

  test("interactive: asks twice with echo off, then restores it", async () => {
    const t = io({ tty: true, lines: [PASSWORD, PASSWORD] });
    expect(await runHashPassword(hashPassword, t.value)).toBe(0);
    expect(t.echo).toEqual([false, true, false, true]);
    expect(t.out.join("")).toStartWith("ATLAS_PASSWORD_HASH='$argon2id$");
  });

  test("interactive: a mismatch prints nothing", async () => {
    const t = io({ tty: true, lines: [PASSWORD, `${PASSWORD}!`] });
    expect(await runHashPassword(hashPassword, t.value)).toBe(1);
    expect(t.out).toEqual([]);
  });

  test("a short password prints nothing", async () => {
    const t = io({ tty: false, stdin: "short\n" });
    expect(await runHashPassword(hashPassword, t.value)).toBe(1);
    expect(t.out).toEqual([]);
    expect(t.err.join("")).toContain("at least 12 characters");
  });

  test("the real command works end to end with piped input", async () => {
    const p = Bun.spawnSync(["bun", join(import.meta.dir, "main.ts"), "hash-password"], {
      stdin: new TextEncoder().encode(`${PASSWORD}\n`),
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(p.exitCode).toBe(0);
    const hash = p.stdout.toString().match(/^ATLAS_PASSWORD_HASH='([^']+)'\n$/)?.[1];
    expect(await Bun.password.verify(PASSWORD, hash!)).toBe(true);
  });
});
