import { createApp } from "./app";
import { hashPassword } from "./auth";
import { loadConfig } from "./config";
import { openDb } from "./db/client";
import { startServer } from "./server";
import { getSetting } from "./settings";

if (process.argv[2] === "hash-password") {
  const { runHashPassword } = await import("./hash-password");
  process.exit(await runHashPassword(hashPassword));
}

const config = loadConfig();
const db = openDb(config.dbPath);
/** How often Atlas looks whether a check is due. The check itself runs every ATLAS_CHECK_HOURS. */
const CHECK_DUE_MS = 15 * 60_000;
let checkTimer: ReturnType<typeof setInterval> | undefined;
const app = createApp(config, db, {
  schedule: (tick) => {
    checkTimer = setInterval(tick, CHECK_DUE_MS);
  },
});
const { https, http } = startServer(config, app);

const mode = config.production ? "production" : "development";
if (https) {
  console.log(`atlas listening on https :${https.port}, http :${http.port} redirects (${mode})`);
} else {
  console.log(`atlas listening on http :${http.port} (${mode})`);
}
if (!config.passwordHash && !getSetting(db, "password_hash")) {
  console.log("first run: open Atlas in a browser to create an admin password");
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    clearInterval(checkTimer);
    https?.stop();
    http.stop();
    db.$client.close();
    process.exit(0);
  });
}
