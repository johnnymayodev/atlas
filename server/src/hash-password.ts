// `atlas hash-password`: read the admin password and print the line to put in
// /root/atlas.env. Interactive: asks twice without echo. Piped: reads stdin.
//
//   docker run --rm -it ghcr.io/johnnymayodev/atlas:v0 bun server/src/main.ts hash-password
//
// The hash is printed single-quoted on purpose: docker compose expands `$` in
// unquoted env_file values, which would mangle an argon2 hash.

export const MIN_PASSWORD_LENGTH = 12;

export type HashIo = {
  isTTY: boolean;
  /** All of stdin (non-interactive). */
  readAll(): Promise<string>;
  /** One line from the terminal, or null at end of input. */
  readLine(): Promise<string | null>;
  setEcho(on: boolean): void;
  /** Prompts and errors. */
  err(text: string): void;
  /** The result line. */
  out(text: string): void;
};

function processIo(): HashIo {
  const lines = console[Symbol.asyncIterator]();
  return {
    isTTY: process.stdin.isTTY === true,
    readAll: () => Bun.stdin.text(),
    readLine: async () => {
      const next = await lines.next();
      return next.done ? null : next.value;
    },
    setEcho: (on) => {
      Bun.spawnSync(["stty", on ? "echo" : "-echo"], { stdin: "inherit", stdout: "ignore", stderr: "ignore" });
    },
    err: (text) => void process.stderr.write(text),
    out: (text) => void process.stdout.write(text),
  };
}

async function readHidden(io: HashIo, prompt: string): Promise<string | null> {
  io.err(prompt);
  io.setEcho(false);
  try {
    return await io.readLine();
  } finally {
    io.setEcho(true);
    io.err("\n");
  }
}

/** Returns the process exit code. */
export async function runHashPassword(hash: (password: string) => Promise<string>, io: HashIo = processIo()) {
  let password: string | null;
  if (io.isTTY) {
    password = await readHidden(io, "New Atlas admin password: ");
    const again = password === null ? null : await readHidden(io, "Same password again: ");
    if (password !== again) {
      io.err("The passwords don't match. Nothing was printed.\n");
      return 1;
    }
  } else {
    password = (await io.readAll()).split(/\r?\n/)[0] ?? "";
  }
  if (password === null || password.length < MIN_PASSWORD_LENGTH) {
    io.err(`Use at least ${MIN_PASSWORD_LENGTH} characters. Nothing was printed.\n`);
    return 1;
  }
  const hashed = await hash(password);
  io.out(`ATLAS_PASSWORD_HASH='${hashed}'\n`);
  io.err("Put that line in /root/atlas.env on CT 111 (keep the single quotes), then: docker compose up -d\n");
  return 0;
}
