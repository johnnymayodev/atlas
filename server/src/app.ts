import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { serveStatic } from "hono/serve-static";
import { join } from "node:path";
import { installAuth } from "./auth";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { createOps, type Services } from "./ops";
import { ATLAS_CTL_PATH, createPairing, installPairingRoutes } from "./pairing";
import { installRoutes } from "./routes";
import { buildServices } from "./services";
import { setupConfig } from "./setup";

export function createApp(
  config: Config,
  db: Db,
  opts: {
    now?: () => number;
    services?: Services;
    atlasCtlPath?: string;
    /** Waits of the follow-ups after a power action, shorter in tests. */
    recheckAfterPowerMs?: number;
    followPowerMs?: number;
    /** Gets the function that runs a check when one is due. The caller decides how often to ask. */
    schedule?: (tick: () => Promise<void>) => void;
  } = {},
) {
  const app = new Hono();

  // Before every route: the same-origin check and the session check.
  installAuth(app, db, { passwordHash: config.passwordHash, production: config.production, now: opts.now });

  app.get("/api/health", (c) => {
    db.$client.query("SELECT 1").get();
    return c.json({ ok: true });
  });

  const built = opts.services ? null : buildServices(config, db);
  const services = opts.services ?? built!;

  const atlasCtlPath = opts.atlasCtlPath ?? ATLAS_CTL_PATH;
  const ops = createOps(db, services, {
    now: opts.now,
    version: config.version,
    setup: setupConfig(config),
    recheckAfterPowerMs: opts.recheckAfterPowerMs,
    followPowerMs: opts.followPowerMs,
    atlasCtlSha256: createHash("sha256").update(readFileSync(atlasCtlPath)).digest("hex"),
  });
  installRoutes(app, ops);
  ops.syncJobs();
  void ops.checkAtlasCtl();
  if (config.checkHours > 0) {
    opts.schedule?.(async () => {
      try {
        await ops.autoCheck(config.checkHours * 3600_000);
      } catch (err) {
        console.error(`scheduled check failed: ${(err as Error).message}`);
      }
    });
  }
  const onPaired = () => {
    built?.reload();
    ops.paired();
    // The first check doesn't wait for the dialog that showed the command: it may be closed by now.
    if (ops.lastCheckAt() === null) void ops.check().catch((err: Error) => console.error(`first check failed: ${err.message}`));
  };
  installPairingRoutes(app, createPairing(config, db, onPaired, { now: opts.now, atlasCtlPath }));

  app.all("/api/*", (c) => c.json({ error: "not found" }, 404));

  if (config.production) {
    const getContent = async (path: string) => {
      const file = Bun.file(path);
      return (await file.exists()) ? new Response(file) : null;
    };
    app.use("/*", serveStatic({ root: config.webDist, getContent, join }));
    // Single-page app: unknown paths get index.html.
    app.get("/*", serveStatic({ path: "index.html", root: config.webDist, getContent, join }));
  }

  return app;
}
