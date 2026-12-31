import { Hono } from "hono";
import { serveStatic } from "hono/serve-static";
import { join } from "node:path";
import { installAuth } from "./auth";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { createOps, type Services } from "./ops";
import { createPairing, installPairingRoutes } from "./pairing";
import { installRoutes } from "./routes";
import { buildServices } from "./services";

export function createApp(
  config: Config,
  db: Db,
  opts: { now?: () => number; services?: Services; atlasCtlPath?: string } = {},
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

  const ops = createOps(db, services, { now: opts.now, version: config.version });
  installRoutes(app, ops);
  ops.syncJobs();
  installPairingRoutes(
    app,
    createPairing(config, db, () => built?.reload(), { now: opts.now, atlasCtlPath: opts.atlasCtlPath }),
  );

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
