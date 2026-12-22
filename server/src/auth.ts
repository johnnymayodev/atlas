// Sign-in: one admin password (argon2id), sessions in SQLite behind an
// HttpOnly cookie, a per-IP login limit, and a same-origin check on every
// request that changes something. See docs/security.md.
import { eq, lt } from "drizzle-orm";
import type { Context, Hono, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Db } from "./db/client";
import { sessions } from "./db/schema";
import { getSetting, setSettingIfAbsent } from "./settings";

export const SESSION_COOKIE = "atlas_session";
/** A session ends after this long without a request. */
export const IDLE_MS = 12 * 60 * 60 * 1000;
/** last_seen_at is written at most this often per session. */
const TOUCH_EVERY_MS = 60 * 1000;
export const MAX_FAILURES = 5;
export const FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 1024;
/** Paths that work without a session cookie. */
const PUBLIC_PATHS = new Set([
  "/api/health",
  "/api/login",
  "/api/logout",
  "/api/session",
  "/api/setup-password",
  "/api/pair/setup.sh",
  "/api/pair/atlas-ctl",
  "/api/pair/complete",
]);
/** Non-browser endpoints authenticated with a one-time pairing bearer token. */
const TOKEN_AUTH_PATHS = new Set(["/api/pair/complete"]);

type Clock = () => number;

/** Hash a password the way ATLAS_PASSWORD_HASH expects. */
export function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, { algorithm: "argon2id" });
}

/**
 * Failed sign-ins per client IP in a sliding window. In memory: a restart
 * clears it, which only the host's admin can cause.
 */
export function createLoginLimiter(opts: { max?: number; windowMs?: number; now?: Clock } = {}) {
  const max = opts.max ?? MAX_FAILURES;
  const windowMs = opts.windowMs ?? FAILURE_WINDOW_MS;
  const now = opts.now ?? Date.now;
  const failures = new Map<string, number[]>();
  const MAX_TRACKED_IPS = 10_000;

  function recent(ip: string): number[] {
    const cutoff = now() - windowMs;
    const list = (failures.get(ip) ?? []).filter((t) => t > cutoff);
    if (list.length) failures.set(ip, list);
    else failures.delete(ip);
    return list;
  }

  return {
    /** Seconds until this IP may try again, or 0 if it may now. */
    retryAfter(ip: string): number {
      const list = recent(ip);
      if (list.length < max) return 0;
      const oldest = list[list.length - max] ?? now();
      return Math.max(1, Math.ceil((oldest + windowMs - now()) / 1000));
    },
    fail(ip: string): void {
      const list = recent(ip);
      list.push(now());
      failures.delete(ip); // re-insert so Map order is least recently failed first
      failures.set(ip, list);
      if (failures.size > MAX_TRACKED_IPS) {
        const first = failures.keys().next().value;
        if (first !== undefined) failures.delete(first);
      }
    },
    reset(ip: string): void {
      failures.delete(ip);
    },
  };
}

function sha256(value: string): string {
  return new Bun.CryptoHasher("sha256").update(value).digest("hex");
}

function newToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

/** Sessions in SQLite. The cookie holds a random token; the DB holds its hash. */
export function createSessionStore(db: Db, now: Clock = Date.now) {
  return {
    create(): string {
      const token = newToken();
      const t = new Date(now());
      db.delete(sessions).where(lt(sessions.lastSeenAt, new Date(now() - IDLE_MS))).run();
      db.insert(sessions).values({ id: sha256(token), createdAt: t, lastSeenAt: t }).run();
      return token;
    },
    /** True if the token is a live session; refreshes its idle timer. */
    touch(token: string): boolean {
      const id = sha256(token);
      const row = db.select().from(sessions).where(eq(sessions.id, id)).get();
      if (!row) return false;
      const age = now() - row.lastSeenAt.getTime();
      if (age >= IDLE_MS) {
        db.delete(sessions).where(eq(sessions.id, id)).run();
        return false;
      }
      if (age >= TOUCH_EVERY_MS) {
        db.update(sessions).set({ lastSeenAt: new Date(now()) }).where(eq(sessions.id, id)).run();
      }
      return true;
    },
    delete(token: string): void {
      db.delete(sessions).where(eq(sessions.id, sha256(token))).run();
    },
  };
}

/**
 * Client IP from Bun's server (Bun.serve passes it as Hono's env). Nothing
 * proxies Atlas, so X-Forwarded-For is ignored.
 */
function clientIp(c: Context): string {
  const server = c.env as { requestIP?: (req: Request) => { address: string } | null } | undefined;
  return server?.requestIP?.(c.req.raw)?.address ?? "unknown";
}

/**
 * Refuse any request that can change state unless the browser says it came
 * from Atlas's own origin: `Origin` must match, or, when a browser omits it,
 * `Sec-Fetch-Site` must be `same-origin`. Applies to JSON too (Hono's csrf
 * middleware only checks form content types).
 */
export function sameOriginOnly(): MiddlewareHandler {
  return async (c, next) => {
    if (!/^(GET|HEAD|OPTIONS)$/.test(c.req.method) && !TOKEN_AUTH_PATHS.has(c.req.path)) {
      const origin = c.req.header("origin");
      const ok =
        origin !== undefined
          ? origin === new URL(c.req.url).origin
          : c.req.header("sec-fetch-site") === "same-origin";
      if (!ok) return c.json({ error: "cross-origin request refused" }, 403);
    }
    await next();
  };
}

function cookieOptions(c: Context) {
  // Set Secure whenever served over HTTPS; omit on plain LAN HTTP so browsers
  // actually store the session cookie without requiring a TLS certificate.
  const secure = new URL(c.req.url).protocol === "https:";
  return { httpOnly: true, secure, sameSite: "Strict" as const, path: "/", maxAge: IDLE_MS / 1000 };
}

/** Adds /api/login, /api/logout, /api/session, /api/setup-password and the session check for every other /api path. */
export function installAuth(
  app: Hono,
  db: Db,
  opts: { passwordHash: string | null; production: boolean; now?: Clock },
) {
  const now = opts.now ?? Date.now;
  const store = createSessionStore(db, now);
  const limiter = createLoginLimiter({ now });
  const activePasswordHash = () => opts.passwordHash ?? getSetting(db, "password_hash");

  app.use("/api/*", sameOriginOnly());

  app.use("/api/*", async (c, next) => {
    if (PUBLIC_PATHS.has(c.req.path)) return next();
    const token = getCookie(c, SESSION_COOKIE);
    if (!token || !store.touch(token)) return c.json({ error: "sign in required" }, 401);
    // Keep the cookie's own expiry in step with the idle timeout.
    setCookie(c, SESSION_COOKIE, token, cookieOptions(c));
    await next();
  });

  app.get("/api/session", (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    return c.json({ authenticated: token ? store.touch(token) : false, passwordSet: activePasswordHash() !== null });
  });

  app.post("/api/setup-password", async (c) => {
    if (activePasswordHash() !== null) {
      return c.json({ error: "admin password is already set" }, 409);
    }
    let password: unknown;
    try {
      password = ((await c.req.json()) as { password?: unknown }).password;
    } catch {
      password = undefined;
    }
    if (typeof password !== "string" || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
      return c.json({ error: 'send JSON: {"password": "..."}' }, 400);
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      return c.json({ error: `password must be at least ${MIN_PASSWORD_LENGTH} characters` }, 400);
    }
    const hash = await hashPassword(password);
    if (opts.passwordHash !== null || !setSettingIfAbsent(db, "password_hash", hash)) {
      return c.json({ error: "admin password is already set" }, 409);
    }
    setCookie(c, SESSION_COOKIE, store.create(), cookieOptions(c));
    return c.json({ ok: true });
  });

  app.post("/api/login", async (c) => {
    const hash = activePasswordHash();
    if (!hash) {
      return c.json({ error: "no admin password set yet" }, 503);
    }
    let password: unknown;
    try {
      password = ((await c.req.json()) as { password?: unknown }).password;
    } catch {
      password = undefined;
    }
    if (typeof password !== "string" || password.length === 0 || password.length > MAX_PASSWORD_LENGTH) {
      return c.json({ error: 'send JSON: {"password": "..."}' }, 400);
    }
    // Check the limit and count this attempt with no await in between, before
    // the slow verify, so parallel guesses can't all slip in under the limit.
    // A correct password clears the count.
    const ip = clientIp(c);
    const wait = limiter.retryAfter(ip);
    if (wait > 0) {
      c.header("Retry-After", String(wait));
      return c.json({ error: `too many failed sign-ins, try again in ${Math.ceil(wait / 60)} min` }, 429);
    }
    limiter.fail(ip);
    if (!(await Bun.password.verify(password, hash))) {
      return c.json({ error: "wrong password" }, 401);
    }
    limiter.reset(ip);
    setCookie(c, SESSION_COOKIE, store.create(), cookieOptions(c));
    return c.json({ ok: true });
  });

  app.post("/api/logout", (c) => {
    const token = getCookie(c, SESSION_COOKIE);
    if (token) store.delete(token);
    deleteCookie(c, SESSION_COOKIE, { path: "/", secure: cookieOptions(c).secure });
    return c.json({ ok: true });
  });
}
