// Runs the client against a real ssh2 server in this process: real handshake,
// host-key check and public-key auth, with canned atlas-ctl answers.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { AddressInfo } from "node:net";
import { type ParsedKey, Server, utils } from "ssh2";
import { AtlasCtlError, createAtlasCtl, fingerprintOf } from "./atlas-ctl";

type Reply = { stdout?: string; stderr?: string; code?: number; hang?: boolean };

const hostKey = utils.generateKeyPairSync("ed25519");
const clientKey = utils.generateKeyPairSync("ed25519");
const otherKey = utils.generateKeyPairSync("ed25519");
const parse = (pem: string) => utils.parseKey(pem) as ParsedKey;
const HOST_FP = fingerprintOf(parse(hostKey.public).getPublicSSH());
const allowed = parse(clientKey.public);

const commands: string[] = [];
let replies: Record<string, Reply> = {};
let server: Server;
let port = 0;

beforeAll(async () => {
  server = new Server({ hostKeys: [hostKey.private] }, (conn) => {
    conn.on("authentication", (ctx) => {
      if (
        ctx.method === "publickey" &&
        ctx.key.algo === allowed.type &&
        Buffer.compare(ctx.key.data, allowed.getPublicSSH()) === 0
      ) {
        if (!ctx.signature) return ctx.accept();
        return allowed.verify(ctx.blob!, ctx.signature, ctx.hashAlgo) === true ? ctx.accept() : ctx.reject();
      }
      ctx.reject(["publickey"]);
    });
    conn.on("ready", () => {
      conn.on("session", (accept) => {
        accept().once("exec", (acc, _rej, info) => {
          commands.push(info.command);
          const r = replies[info.command] ?? { stderr: "atlas-ctl: usage: inventory | …\n", code: 2 };
          const stream = acc();
          if (r.hang) return;
          if (r.stdout) stream.write(r.stdout);
          if (r.stderr) stream.stderr.write(r.stderr);
          stream.exit(r.code ?? 0);
          stream.end();
        });
      });
    });
    conn.on("error", () => {});
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.close();
});

function ctl(opts: { key?: string; fingerprint?: string; timeoutMs?: number; port?: number } = {}) {
  return createAtlasCtl({
    host: "127.0.0.1",
    port: opts.port ?? port,
    privateKey: opts.key ?? clientKey.private,
    hostKeyFingerprint: opts.fingerprint ?? HOST_FP,
    timeoutMs: opts.timeoutMs,
  });
}

async function failure(p: Promise<unknown>): Promise<AtlasCtlError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(AtlasCtlError);
    return err as AtlasCtlError;
  }
  throw new Error("expected a failure");
}

// Lines in the exact format host/atlas-ctl prints (see host/atlas-ctl.test.ts).
const INVENTORY = [
  '{"type":"ct","ct":107,"recipe":"compose","state":"running","free_bytes":2147483648,"min_free_gib":2,"restore_method":"vzdump","quiesce":true,"restore":null}',
  '{"type":"container","ct":107,"name":"/ntfy","image":"binwiederhier/ntfy:v2","image_id":"sha256:921f9adcb8687d2e72904519b572f7dafdcba51fc37984d0df5466c88ec15559","state":"running","health":"healthy","compose_project":"root","compose_service":"ntfy","repo_digests":["binwiederhier/ntfy@sha256:921f9adcb8687d2e72904519b572f7dafdcba51fc37984d0df5466c88ec15559"]}',
  '{"type":"ct","ct":109,"recipe":"compose","state":"running","free_bytes":null,"restore":{"kind":"snapshot","name":"atlas_20261220190400","created":1797793440}}',
  '{"type":"container","ct":109,"name":"/homarr","image":"ghcr.io/homarr-labs/homarr:v2","image_id":"sha256:b0b3","state":"running","health":null,"compose_project":"","compose_service":"","repo_digests":null}',
  '{"type":"ct","ct":108,"recipe":"kuma","state":"stopped","free_bytes":null,"restore":null}',
].join("\n");

describe("atlas-ctl over SSH", () => {
  test("inventory parses every CT and container", async () => {
    replies = { inventory: { stdout: `${INVENTORY}\n` } };
    const inv = await ctl().inventory();
    expect(inv.cts.map((c) => [c.ct, c.recipe, c.state])).toEqual([
      [107, "compose", "running"],
      [109, "compose", "running"],
      [108, "kuma", "stopped"],
    ]);
    expect(inv.cts[0]).toMatchObject({ min_free_gib: 2, restore_method: "vzdump", quiesce: true });
    // An older atlas-ctl doesn't say what an update would do.
    expect(inv.cts[1]).toMatchObject({ min_free_gib: null, restore_method: null, quiesce: false });
    expect(inv.cts[1]!.restore).toEqual({ kind: "snapshot", name: "atlas_20261220190400", created: 1797793440 });
    expect(inv.containers[0]).toEqual({
      type: "container",
      ct: 107,
      name: "ntfy",
      image: "binwiederhier/ntfy:v2",
      image_id: "sha256:921f9adcb8687d2e72904519b572f7dafdcba51fc37984d0df5466c88ec15559",
      state: "running",
      health: "healthy",
      compose_project: "root",
      compose_service: "ntfy",
      repo_digests: ["binwiederhier/ntfy@sha256:921f9adcb8687d2e72904519b572f7dafdcba51fc37984d0df5466c88ec15559"],
    });
    expect(inv.containers[1]!.repo_digests).toBeNull();
  });

  test("sends exactly one verb and the CT id", async () => {
    commands.length = 0;
    replies = {
      "update 107": { stdout: '{"ct":107,"job":"update","unit":"atlas-update-107"}\n' },
      "status 107": {
        stdout:
          '{"ct":107,"job":{"kind":"update","status":"running","started":1797800000,"finished":null,"message":"","resolution":null},"restore":{"kind":"snapshot","name":"atlas_20261221100000","created":1797800001}}\n',
      },
      "log 107": { stdout: "== preflight\nok\n" },
      "finalize 107": { stdout: '{"ct":107,"finalized":true}\n' },
      "rollback 107": { stdout: '{"ct":107,"job":"rollback","unit":"atlas-rollback-107"}\n' },
    };
    const c = ctl();
    expect(await c.update(107)).toEqual({ ct: 107, job: "update", unit: "atlas-update-107" });
    expect(await c.status(107)).toEqual({
      ct: 107,
      job: { kind: "update", status: "running", started: 1797800000, finished: null, message: "", resolution: null },
      restore: { kind: "snapshot", name: "atlas_20261221100000", created: 1797800001 },
    });
    expect(await c.log(107)).toBe("== preflight\nok\n");
    await c.finalize(107);
    expect(await c.rollback(107)).toEqual({ ct: 107, job: "rollback", unit: "atlas-rollback-107" });
    expect(commands).toEqual(["update 107", "status 107", "log 107", "finalize 107", "rollback 107"]);
  });

  test("a bad CT id is refused before connecting", async () => {
    commands.length = 0;
    for (const id of [0, 99, 1.5, -1, Number.NaN]) {
      expect((await failure(ctl().status(id))).kind).toBe("usage");
    }
    expect(commands).toEqual([]);
  });

  test.each([
    [1, "atlas-ctl: CT 106 has 1200 MiB free, needs 2 GiB\n", "refused", "CT 106 has 1200 MiB free, needs 2 GiB"],
    [2, "atlas-ctl: CT 999 is not in /etc/atlas/cts.conf\n", "usage", "CT 999 is not in /etc/atlas/cts.conf"],
    [3, "atlas-ctl: cannot read /etc/atlas/cts.conf\n", "config", "cannot read /etc/atlas/cts.conf"],
    [127, "", "transport", "exit 127"],
  ] as const)("exit %i becomes a %s error with atlas-ctl's reason", async (code, stderr, kind, message) => {
    replies = { "update 106": { stderr, code } };
    const err = await failure(ctl().update(106));
    expect(err.kind).toBe(kind);
    expect(err.message).toBe(message);
  });

  test("output that isn't JSON is a transport error", async () => {
    replies = { "status 107": { stdout: "Welcome to pve!\n" } };
    const err = await failure(ctl().status(107));
    expect(err.message).toBe("atlas-ctl status printed something that is not JSON");
  });
});

describe("SSH safety", () => {
  test("a host key that doesn't match the pin is refused", async () => {
    commands.length = 0;
    const wrong = fingerprintOf(parse(otherKey.public).getPublicSSH());
    const err = await failure(ctl({ fingerprint: wrong }).status(107));
    expect(err.kind).toBe("transport");
    expect(err.message).toBe(`the host key of 127.0.0.1 doesn't match the pinned ${wrong}`);
    expect(commands).toEqual([]);
  });

  test("a key the host doesn't accept is reported as such", async () => {
    const err = await failure(ctl({ key: otherKey.private }).status(107));
    expect(err.message).toBe("127.0.0.1 refused Atlas's SSH key");
    expect(err.message).not.toContain("PRIVATE KEY");
  });

  test("an unreachable host", async () => {
    const err = await failure(ctl({ port: 1 }).status(107));
    expect(err.message).toStartWith("cannot reach 127.0.0.1 over SSH");
  });

  test("a command that never finishes times out", async () => {
    replies = { "log 107": { hang: true } };
    const err = await failure(ctl({ timeoutMs: 300 }).log(107));
    expect(err.message).toBe("atlas-ctl did not finish within 0.3 s");
  });

  test("the fingerprint must be in ssh-keygen's format", () => {
    expect(() => ctl({ fingerprint: "ak2DpNvp" })).toThrow("SHA256:");
  });

  test("fingerprintOf matches ssh-keygen for the real Proxmox host key", () => {
    // `ssh-keyscan -t ed25519 192.168.1.99` on 2026-12-21; ssh-keygen -lf says
    // SHA256:ak2DpNvpQgiVfLAVhrBgQpmwSq5jIOFC8Z3kcOfq3Bg (the pinned value).
    const blob = Buffer.from("AAAAC3NzaC1lZDI1NTE5AAAAIDPU+0xQ46LLVugGuFJhV/3LrGSTcDB2j+FlpgfDvFO9", "base64");
    expect(fingerprintOf(blob)).toBe("SHA256:ak2DpNvpQgiVfLAVhrBgQpmwSq5jIOFC8Z3kcOfq3Bg");
  });
});
