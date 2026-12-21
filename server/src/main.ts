import { createApp } from "./app";
import { loadConfig } from "./config";
import { openDb } from "./db/client";

const config = loadConfig();
const db = openDb(config.dbPath);
const app = createApp(config, db);

const server = Bun.serve({ port: config.port, fetch: app.fetch });
console.log(`atlas listening on :${server.port} (${config.production ? "production" : "development"})`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    server.stop();
    db.$client.close();
    process.exit(0);
  });
}
