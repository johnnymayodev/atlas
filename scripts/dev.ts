// Runs the API server (with --watch) and the Vite dev server together.
export {};
const procs = [
  Bun.spawn(["bun", "run", "dev:server"], { stdio: ["inherit", "inherit", "inherit"] }),
  Bun.spawn(["bun", "run", "dev:web"], { stdio: ["inherit", "inherit", "inherit"] }),
];
const stop = () => { for (const p of procs) p.kill(); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
await Promise.race(procs.map((p) => p.exited));
stop();
