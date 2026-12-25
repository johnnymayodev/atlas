import { existsSync } from "node:fs";
import type { Hono } from "hono";
import type { Config } from "./config";

/**
 * Seconds a request may go without an answer. Bun's default of 10 drops a check
 * while atlas-ctl (up to 120 s) and the registries still work. 255 is Bun's maximum.
 */
export const IDLE_TIMEOUT_S = 255;

/** A Host header that is safe to put back into a redirect. */
const HOST_RE = /^(?:[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*|\[[0-9A-Fa-f:.]+\])(?::[0-9]{1,5})?$/;

/**
 * The plain-HTTP side when HTTPS is on: answers the Docker healthcheck, and
 * redirects everything else to the same host on the public HTTPS port.
 */
export function httpRedirect(publicPort: number) {
  return (req: Request): Response => {
    const url = new URL(req.url);
    if (url.pathname === "/api/health") return Response.json({ ok: true });
    const host = req.headers.get("host") ?? "";
    if (!HOST_RE.test(host)) return new Response("bad Host header", { status: 400 });
    const hostname = host.startsWith("[") ? host.slice(0, host.indexOf("]") + 1) : host.split(":")[0];
    const port = publicPort === 443 ? "" : `:${publicPort}`;
    return Response.redirect(`https://${hostname}${port}${url.pathname}${url.search}`, 308);
  };
}

/**
 * Start Atlas. With a cert and key in /data/tls: HTTPS on `tls.port`, and
 * `port` only redirects (plus /api/health for the healthcheck). Without them:
 * plain HTTP on `port` (development, or before the cert exists).
 */
export function startServer(config: Config, app: Hono) {
  const { certPath, keyPath } = config.tls;
  if (existsSync(certPath) && existsSync(keyPath)) {
    const https = Bun.serve({
      port: config.tls.port,
      idleTimeout: IDLE_TIMEOUT_S,
      tls: { cert: Bun.file(certPath), key: Bun.file(keyPath) },
      fetch: app.fetch,
    });
    const http = Bun.serve({ port: config.port, fetch: httpRedirect(config.tls.publicPort) });
    return { https, http };
  }
  return { https: null, http: Bun.serve({ port: config.port, idleTimeout: IDLE_TIMEOUT_S, fetch: app.fetch }) };
}
