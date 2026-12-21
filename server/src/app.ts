import { Hono } from "hono";
import { serveStatic } from "hono/serve-static";
import { join } from "node:path";
import type { Config } from "./config";
import type { Db } from "./db/client";

export function createApp(config: Config, db: Db) {
  const app = new Hono();

  app.get("/api/health", (c) => {
    db.$client.query("SELECT 1").get();
    return c.json({ ok: true });
  });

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
