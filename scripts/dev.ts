// Runs the API server (with --watch) and the Vite dev server together.
// `bun run dev:stub` runs scripts/dev-stub.ts as the API instead.
export {};
const procs = [
  Bun.spawn(["bun", "run", process.env.ATLAS_DEV_API ?? "dev:server"], { stdio: ["inherit", "inherit", "inherit"] }),
  Bun.spawn(["bun", "run", "dev:web"], { stdio: ["inherit", "inherit", "inherit"] }),
];
const stop = () => { for (const p of procs) p.kill(); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await Promise.race(procs.map((p) => p.exited));
stop();
