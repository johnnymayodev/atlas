// The /api routes the UI uses. All of them sit behind the session check and
// the same-origin check (auth.ts). None runs a command of the caller's
// choosing: atlas-ctl gets a fixed verb, a numeric CT or VM ID, for a shrink
// a size in GiB and for apt one of three modes, Proxmox gets a fixed power action. See docs/api.md.
import type { Context, Hono } from "hono";
import type { AptChoice, AptStart, HistoryRange } from "./api-types";
import { AtlasCtlError, isAptMode, isGib } from "./atlas-ctl";
import { NotConfiguredError, type Ops } from "./ops";
import { HISTORY_RANGES, POWER_ACTIONS, PowerGuardError, type PowerAction, ProxmoxError } from "./proxmox";

const ID_RE = /^[1-9][0-9]{2,8}$/;
const UPID_RE = /^UPID:[A-Za-z0-9.:!@_-]+$/;

/** Turn service errors into JSON with a fitting status. Anything else is a 500 without details. */
function fail(c: Context, err: unknown) {
  if (err instanceof NotConfiguredError) return c.json({ error: err.message }, 503);
  if (err instanceof PowerGuardError) return c.json({ error: err.message, code: err.code }, 409);
  if (err instanceof AtlasCtlError) {
    const status = err.kind === "refused" || err.kind === "outdated" ? 409 : err.kind === "usage" ? 400 : 502;
    return c.json({ error: err.message, kind: err.kind }, status);
  }
  if (err instanceof ProxmoxError) return c.json({ error: err.message }, 502);
  return c.json({ error: unexpected(c, err) }, 500);
}

/** Logs an error nobody planned for. The answer doesn't say what it was. */
function unexpected(c: Context, err: unknown): string {
  console.error(`unexpected error on ${c.req.method} ${c.req.path}: ${(err as Error)?.message ?? err}`);
  return "internal error";
}

/** What to run with apt, and whether to use sudo. Null when it's anything else. */
function aptOptions(v: unknown): Omit<AptChoice, "id"> | null {
  const { mode, sudo } = (v ?? {}) as { mode?: unknown; sudo?: unknown };
  return isAptMode(mode) && (sudo === undefined || typeof sudo === "boolean") ? { mode, sudo: sudo === true } : null;
}

/** The choices for several guests, each of them once. Null when any of it is wrong, so nothing starts then. */
function aptChoices(body: unknown): AptChoice[] | null {
  const guests = (body as { guests?: unknown } | null)?.guests;
  if (!Array.isArray(guests) || !guests.length) return null;
  const out = new Map<number, AptChoice>();
  for (const g of guests as unknown[]) {
    const id = (g as { id?: unknown } | null)?.id;
    const options = aptOptions(g);
    if (typeof id !== "number" || !ID_RE.test(String(id)) || !options || out.has(id)) return null;
    out.set(id, { id, ...options });
  }
  return [...out.values()];
}

function ctId(c: Context): number | null {
  const id = c.req.param("id") ?? "";
  return ID_RE.test(id) ? Number(id) : null;
}

/** The `range` of a history request, a day by default. Null when it isn't one of the known ones. */
function historyRange(c: Context): HistoryRange | null {
  const range = c.req.query("range") ?? "day";
  return HISTORY_RANGES.find((r) => r === range) ?? null;
}

const BAD_RANGE = { error: "range must be hour, day or week" };

export function installRoutes(app: Hono, ops: Ops) {
  const guard =
    (handler: (c: Context, id: number) => Promise<Response>, opts: { managed?: boolean; known?: boolean } = {}) =>
    async (c: Context) => {
      const id = ctId(c);
      if (id === null) return c.json({ error: "bad CT id" }, 400);
      if (opts.managed && !ops.isManaged(id)) {
        return c.json({ error: `CT ${id} isn't managed by Atlas (not in /etc/atlas/cts.conf, or no Check now yet)` }, 404);
      }
      if (opts.known && !ops.isKnown(id)) {
        return c.json({ error: `Atlas knows of no job or restore point for CT ${id} (Check now looks for them)` }, 404);
      }
      try {
        return await handler(c, id);
      } catch (err) {
        return fail(c, err);
      }
    };

  app.get("/api/overview", async (c) => {
    try {
      return c.json(await ops.overview());
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/api/check", async (c) => {
    try {
      return c.json(await ops.check());
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/api/setup/check", async (c) => {
    try {
      return c.json(await ops.recheckSetup());
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post("/api/atlas-ctl/check", async (c) => c.json(await ops.checkAtlasCtl()));

  app.get("/api/events", (c) => {
    const limit = Math.min(Math.max(Number(c.req.query("limit") ?? 50) || 50, 1), 500);
    const ct = c.req.query("ct");
    if (ct !== undefined && !ID_RE.test(ct)) return c.json({ error: "bad CT id" }, 400);
    return c.json({ events: ops.events(limit, ct === undefined ? undefined : Number(ct)) });
  });

  app.get(
    "/api/cts/:id",
    guard(async (c, id) => {
      const detail = await ops.ctDetail(id);
      return detail ? c.json(detail) : c.json({ error: `no CT ${id}` }, 404);
    }),
  );

  app.get("/api/host/history", async (c) => {
    const range = historyRange(c);
    if (!range) return c.json(BAD_RANGE, 400);
    try {
      return c.json(await ops.history(null, range));
    } catch (err) {
      return fail(c, err);
    }
  });

  // Proxmox has to be told which of the two it is.
  for (const [path, kind] of [["cts", "lxc"], ["vms", "qemu"]] as const) {
    app.get(
      `/api/${path}/:id/history`,
      guard(async (c, id) => {
        const range = historyRange(c);
        return range ? c.json(await ops.history(id, range, kind)) : c.json(BAD_RANGE, 400);
      }),
    );
  }

  app.get("/api/cts/:id/job", guard(async (c, id) => c.json(await ops.jobStatus(id)), { known: true }));

  app.get(
    "/api/cts/:id/log",
    guard(async (c, id) => c.text(await ops.log(id), 200, { "Cache-Control": "no-store" }), { known: true }),
  );

  app.post("/api/cts/:id/update", guard(async (c, id) => c.json(await ops.startUpdate(id), 202), { managed: true }));
  app.post("/api/cts/:id/rollback", guard(async (c, id) => c.json(await ops.rollback(id), 202), { known: true }));
  app.post(
    "/api/cts/:id/finalize",
    guard(async (c, id) => {
      await ops.finalize(id);
      return c.json({ ok: true });
    }, { known: true }),
  );

  app.get("/api/cts/:id/shrink", guard(async (c, id) => c.json(await ops.shrinkPlan(id))));
  app.post(
    "/api/cts/:id/shrink",
    guard(async (c, id) => {
      const body = (await c.req.json().catch(() => null)) as { gib?: unknown; confirmOutage?: unknown } | null;
      if (!isGib(body?.gib)) return c.json({ error: 'send JSON: {"gib": 16}, in whole GiB' }, 400);
      return c.json(await ops.startShrink(id, body.gib, body.confirmOutage === true), 202);
    }),
  );

  // A CT or a VM. Its job and log are under /api/cts/:id, for a VM too.
  app.get("/api/guests/:id/apt", guard(async (c, id) => c.json(await ops.aptPlan(id))));
  app.post(
    "/api/guests/:id/apt",
    guard(async (c, id) => {
      const options = aptOptions(await c.req.json().catch(() => null));
      if (!options) return c.json({ error: 'send JSON: {"mode": "update|upgrade|full", "sudo": false}' }, 400);
      return c.json(await ops.startApt(id, options.mode, options.sudo), 202);
    }),
  );
  // Several at once, each with its own choice. The answer says for each whether it started.
  app.post("/api/guests/apt", async (c) => {
    const choices = aptChoices(await c.req.json().catch(() => null));
    if (!choices) {
      return c.json({ error: 'send JSON: {"guests": [{"id": 201, "mode": "update|upgrade|full", "sudo": false}]}, with each ID once' }, 400);
    }
    try {
      const results = (await ops.startApts(choices)).map(({ id, error }): AptStart => {
        if (!error) return { id, error: null };
        return error instanceof AtlasCtlError ? { id, error: error.message, kind: error.kind } : { id, error: unexpected(c, error) };
      });
      return c.json({ results }, 202);
    } catch (err) {
      return fail(c, err);
    }
  });

  app.post(
    "/api/cts/:id/power",
    guard(async (c, id) => {
      let body: { action?: unknown; confirmOutage?: unknown };
      try {
        body = (await c.req.json()) as typeof body;
      } catch {
        return c.json({ error: 'send JSON: {"action": "start|shutdown|stop|reboot"}' }, 400);
      }
      if (!POWER_ACTIONS.includes(body.action as PowerAction)) {
        return c.json({ error: 'send JSON: {"action": "start|shutdown|stop|reboot"}' }, 400);
      }
      const upid = await ops.power(id, body.action as PowerAction, body.confirmOutage === true);
      return c.json({ upid }, 202);
    }),
  );

  app.get("/api/tasks/:upid", async (c) => {
    const upid = c.req.param("upid");
    if (!UPID_RE.test(upid)) return c.json({ error: "bad task id" }, 400);
    try {
      return c.json(await ops.task(upid));
    } catch (err) {
      if (err instanceof Error && err.message === "bad task ID") return c.json({ error: "bad task id" }, 400);
      return fail(c, err);
    }
  });
}
