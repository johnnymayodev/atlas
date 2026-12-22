import { createApp } from "./app";
import { hashPassword } from "./auth";
import { loadConfig } from "./config";
import { openDb } from "./db/client";
import { startServer } from "./server";

if (process.argv[2] === "hash-password") {
  const { runHashPassword } = await import("./hash-password");
  process.exit(await runHashPassword(hashPassword));
}

const config = loadConfig();
const db = openDb(config.dbPath);
const app = createApp(config, db);
const { https, http } = startServer(config, app);

const mode = config.production ? "production" : "development";
if (https) {
  console.log(`atlas listening on https :${https.port}, http :${http.port} redirects (${mode})`);
} else {
  console.log(`atlas listening on http :${http.port} (${mode}; no cert in ${config.tls.certPath}, HTTPS off)`);
}
if (!config.passwordHash) console.log("ATLAS_PASSWORD_HASH is not set: sign-in is disabled");

if (config.proxmox.url && config.power.selfCt === null) {
  console.log("ATLAS_SELF_CT is not set: if Atlas runs in a CT on this host, set it so Atlas can't stop itself");
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    https?.stop();
    http.stop();
    db.$client.close();
    process.exit(0);
  });
}
