// Runs the client against a real ssh2 server in this process: real handshake,
// host-key check and public-key auth, with canned atlas-ctl answers.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { AddressInfo } from "node:net";
import { type ParsedKey, Server, utils } from "ssh2";
import { AtlasCtlError, createAtlasCtl, fingerprintOf, MAX_CONNECTIONS } from "./atlas-ctl";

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
/** Connections that are open right now, and the most there were. */
const open = { now: 0, most: 0 };

beforeAll(async () => {
  server = new Server({ hostKeys: [hostKey.private] }, (conn) => {
    open.most = Math.max(open.most, ++open.now);
    conn.on("close", () => open.now--);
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
  '{"type":"ct","ct":207,"recipe":"compose","state":"running","free_bytes":2147483648,"min_free_gib":2,"restore_method":"vzdump","quiesce":true,"restore":null}',
  '{"type":"container","ct":207,"name":"/gitea","image":"gitea/gitea:1","image_id":"sha256:87a67ee09d3ae0d1df5fda5dcda3e2a1f9236a45b0a59025d6e00e46adc43bef","state":"running","health":"healthy","compose_project":"root","compose_service":"gitea","repo_digests":["gitea/gitea@sha256:87a67ee09d3ae0d1df5fda5dcda3e2a1f9236a45b0a59025d6e00e46adc43bef"]}',
  '{"type":"ct","ct":209,"recipe":"compose","state":"running","free_bytes":null,"restore":{"kind":"snapshot","name":"atlas_20261220190400","created":1797793440}}',
  '{"type":"container","ct":209,"name":"/wiki","image":"ghcr.io/example/wiki:v2","image_id":"sha256:b0b3","state":"running","health":null,"compose_project":"","compose_service":"","repo_digests":null}',
  '{"type":"ct","ct":208,"recipe":"script","state":"stopped","free_bytes":null,"restore":null}',
  '{"type":"other","ct":204,"state":"running","restore":{"kind":"vzdump","name":"/var/lib/vz/dump/vzdump-lxc-204-2026_12_20-19_04_00.tar.zst","created":1797793440}}',
  '{"type":"something-new","ct":204}',
].join("\n");
const GiB = 1024 ** 3;

describe("atlas-ctl over SSH", () => {
  test("inventory parses every CT and container", async () => {
    replies = { inventory: { stdout: `${INVENTORY}\n` } };
    const inv = await ctl().inventory();
    expect(inv.cts.map((c) => [c.ct, c.recipe, c.state])).toEqual([
      [207, "compose", "running"],
      [209, "compose", "running"],
      [208, "script", "stopped"],
    ]);
    expect(inv.cts[0]).toMatchObject({ min_free_gib: 2, restore_method: "vzdump", quiesce: true });
    // An older atlas-ctl doesn't say what an update would do.
    expect(inv.cts[1]).toMatchObject({ min_free_gib: null, restore_method: null, quiesce: false });
    expect(inv.cts[1]!.restore).toEqual({ kind: "snapshot", name: "atlas_20261220190400", created: 1797793440 });
    expect(inv.containers[0]).toEqual({
      type: "container",
      ct: 207,
      name: "gitea",
      image: "gitea/gitea:1",
      image_id: "sha256:87a67ee09d3ae0d1df5fda5dcda3e2a1f9236a45b0a59025d6e00e46adc43bef",
      state: "running",
      health: "healthy",
      compose_project: "root",
      compose_service: "gitea",
      repo_digests: ["gitea/gitea@sha256:87a67ee09d3ae0d1df5fda5dcda3e2a1f9236a45b0a59025d6e00e46adc43bef"],
    });
    expect(inv.containers[1]!.repo_digests).toBeNull();
    // Not in cts.conf, but a shrink of it can be undone.
    expect(inv.others.map((o) => [o.ct, o.state, o.restore?.kind])).toEqual([[204, "running", "vzdump"]]);
  });

  test("sends exactly one verb and the CT id", async () => {
    commands.length = 0;
    replies = {
      "update 207": { stdout: '{"ct":207,"job":"update","unit":"atlas-update-207"}\n' },
      "status 207": {
        stdout:
          '{"ct":207,"job":{"kind":"update","status":"running","started":1797800000,"finished":null,"message":"","resolution":null},"restore":{"kind":"snapshot","name":"atlas_20261221100000","created":1797800001}}\n',
      },
      "log 207": { stdout: "== preflight\nok\n" },
      "finalize 207": { stdout: '{"ct":207,"finalized":true}\n' },
      "rollback 207": { stdout: '{"ct":207,"job":"rollback","unit":"atlas-rollback-207"}\n' },
    };
    const c = ctl();
    expect(await c.update(207)).toEqual({ ct: 207, job: "update", unit: "atlas-update-207" });
    expect(await c.status(207)).toEqual({
      ct: 207,
      job: { kind: "update", status: "running", started: 1797800000, finished: null, message: "", resolution: null },
      restore: { kind: "snapshot", name: "atlas_20261221100000", created: 1797800001 },
    });
    expect(await c.log(207)).toBe("== preflight\nok\n");
    await c.finalize(207);
    expect(await c.rollback(207)).toEqual({ ct: 207, job: "rollback", unit: "atlas-rollback-207" });
    expect(commands).toEqual(["update 207", "status 207", "log 207", "finalize 207", "rollback 207"]);
  });

  test("a bad CT id or size is refused before connecting", async () => {
    commands.length = 0;
    for (const id of [0, 99, 1.5, -1, Number.NaN]) {
      expect((await failure(ctl().status(id))).kind).toBe("usage");
    }
    for (const gib of [0, -16, 16.5, 10_000, Number.NaN, "16; id" as unknown as number]) {
      expect((await failure(ctl().shrink(207, gib))).kind).toBe("usage");
    }
    expect(commands).toEqual([]);
  });

  test("a shrink sends the size too, and its plan is read as it is", async () => {
    commands.length = 0;
    replies = {
      "shrink-plan 204": {
        stdout:
          '{"ct":204,"state":"running","size_bytes":34359738368,"used_bytes":11811160064,"min_gib":15,"max_gib":31,"storage":"local-lvm","archive_storage":"local","archive_free_bytes":64424509440,"archive_need_bytes":14173392076,"bind_mounts":["/mnt/files"],"blocked":null}\n',
      },
      "shrink-plan 205": {
        stdout:
          '{"ct":205,"state":"unknown","size_bytes":null,"used_bytes":null,"min_gib":null,"max_gib":null,"storage":null,"archive_storage":"local","archive_free_bytes":null,"archive_need_bytes":null,"bind_mounts":[],"blocked":"CT 205 is unknown"}\n',
      },
      "shrink 204 16": { stdout: '{"ct":204,"job":"shrink","unit":"atlas-shrink-204"}\n' },
      "status 204": {
        stdout: '{"ct":204,"job":{"kind":"shrink","status":"running","started":1797800000,"finished":null,"message":"","resolution":null},"restore":null}\n',
      },
    };
    const c = ctl();
    expect(await c.shrinkPlan(204)).toEqual({
      size: 32 * GiB,
      used: 11 * GiB,
      minGib: 15,
      maxGib: 31,
      storage: "local-lvm",
      archive: { storage: "local", free: 60 * GiB, need: 14173392076 },
      bindMounts: ["/mnt/files"],
      blocked: null,
    });
    expect(await c.shrinkPlan(205)).toMatchObject({ size: null, minGib: null, storage: null, bindMounts: [], blocked: "CT 205 is unknown" });
    expect(await c.shrink(204, 16)).toEqual({ ct: 204, job: "shrink", unit: "atlas-shrink-204" });
    expect((await c.status(204)).job).toMatchObject({ kind: "shrink", status: "running" });
    expect(commands).toEqual(["shrink-plan 204", "shrink-plan 205", "shrink 204 16", "status 204"]);
  });

  test("the apt plan says whether there's sudo, and only a clear yes counts", async () => {
    commands.length = 0;
    replies = {
      "apt-plan 301": { stdout: '{"ct":301,"sudo":true}\n' },
      "apt-plan 204": { stdout: '{"ct":204,"sudo":false}\n' },
      "apt-plan 205": { stdout: '{"ct":205}\n' },
      "apt-plan 206": { stdout: "[]\n" },
    };
    expect(await ctl().aptPlan(301)).toEqual({ sudo: true });
    expect(await ctl().aptPlan(204)).toEqual({ sudo: false });
    expect(await ctl().aptPlan(205)).toEqual({ sudo: false });
    expect((await failure(ctl().aptPlan(206))).kind).toBe("transport");
    expect(commands).toEqual(["apt-plan 301", "apt-plan 204", "apt-plan 205", "apt-plan 206"]);
  });

  test("apt sends the mode, and sudo only when asked", async () => {
    commands.length = 0;
    const reply = { stdout: '{"ct":301,"job":"apt","unit":"atlas-apt-301"}\n' };
    replies = {
      "apt 301 full": reply,
      "apt 301 update": reply,
      "apt 301 upgrade sudo": reply,
      "status 301": {
        stdout: '{"ct":301,"job":{"kind":"apt","status":"upgraded","started":1797800000,"finished":1797800060,"message":"12 packages upgraded","resolution":null},"restore":null}\n',
      },
    };
    const c = ctl();
    expect(await c.apt(301, "full", false)).toEqual({ ct: 301, job: "apt", unit: "atlas-apt-301" });
    await c.apt(301, "update", false);
    await c.apt(301, "upgrade", true);
    expect((await c.status(301)).job).toMatchObject({ kind: "apt", status: "upgraded", message: "12 packages upgraded" });
    const sent = ["apt 301 full", "apt 301 update", "apt 301 upgrade sudo", "status 301"];
    expect(commands).toEqual(sent);

    for (const mode of ["remove", "full; id", "", undefined]) {
      expect((await failure(c.apt(301, mode as "full", false))).kind).toBe("usage");
    }
    await c.apt(301, "full", "; id" as unknown as boolean);
    expect(commands).toEqual([...sent, "apt 301 full"]);
  });

  test("version is a checksum, or null from an atlas-ctl that doesn't know the verb", async () => {
    replies = { version: { stdout: '{"sha256":"ab12"}\n' } };
    expect(await ctl().version()).toBe("ab12");
    replies = {};
    expect(await ctl().version()).toBeNull();
    replies = { version: { stdout: "{}\n" } };
    expect((await failure(ctl().version())).kind).toBe("transport");
  });

  test("an atlas-ctl from before shrinking or apt says so, instead of its usage", async () => {
    replies = {}; // everything gets the usage line
    for (const call of [() => ctl().shrinkPlan(204), () => ctl().shrink(204, 16)]) {
      const err = await failure(call());
      expect(err.kind).toBe("outdated");
      expect(err.message).toContain("too old to shrink disks");
    }
    for (const call of [() => ctl().aptPlan(204), () => ctl().apt(204, "full", false)]) {
      const err = await failure(call());
      expect([err.kind, err.message]).toEqual(["outdated", expect.stringContaining("too old to update packages")]);
    }
    expect((await failure(ctl().status(204))).kind).toBe("usage");
  });

  test.each([
    [1, "atlas-ctl: CT 206 has 1200 MiB free, needs 2 GiB\n", "refused", "CT 206 has 1200 MiB free, needs 2 GiB"],
    [2, "atlas-ctl: CT 999 is not in /etc/atlas/cts.conf\n", "usage", "CT 999 is not in /etc/atlas/cts.conf"],
    [3, "atlas-ctl: cannot read /etc/atlas/cts.conf\n", "config", "cannot read /etc/atlas/cts.conf"],
    [127, "", "transport", "exit 127"],
  ] as const)("exit %i becomes a %s error with atlas-ctl's reason", async (code, stderr, kind, message) => {
    replies = { "update 206": { stderr, code } };
    const err = await failure(ctl().update(206));
    expect(err.kind).toBe(kind);
    expect(err.message).toBe(message);
  });

  test("output that isn't JSON is a transport error", async () => {
    replies = { "status 207": { stdout: "Welcome to pve!\n" } };
    const err = await failure(ctl().status(207));
    expect(err.message).toBe("atlas-ctl status printed something that is not JSON");
  });
});

describe("SSH safety", () => {
  test("a host key that doesn't match the pin is refused", async () => {
    commands.length = 0;
    const wrong = fingerprintOf(parse(otherKey.public).getPublicSSH());
    const err = await failure(ctl({ fingerprint: wrong }).status(207));
    expect(err.kind).toBe("transport");
    expect(err.message).toBe(`the host key of 127.0.0.1 doesn't match the pinned ${wrong}`);
    expect(err.problem).toBe("host-key");
    expect(commands).toEqual([]);
  });

  test("a key the host doesn't accept is reported as such", async () => {
    const err = await failure(ctl({ key: otherKey.private }).status(207));
    expect(err.message).toBe("127.0.0.1 refused Atlas's SSH key");
    expect(err.problem).toBe("key-refused");
    expect(err.message).not.toContain("PRIVATE KEY");
  });

  test("an unreachable host", async () => {
    const err = await failure(ctl({ port: 1 }).status(207));
    expect(err.message).toStartWith("cannot reach 127.0.0.1 over SSH");
  });

  test("a command that never finishes times out", async () => {
    replies = { "log 207": { hang: true } };
    const err = await failure(ctl({ timeoutMs: 300 }).log(207));
    expect(err.message).toBe("atlas-ctl did not finish within 0.3 s");
  });

  test("many questions at once wait for their turn, also behind ones that fail", async () => {
    const ids = Array.from({ length: 4 * MAX_CONNECTIONS }, (_, i) => 201 + i);
    replies = Object.fromEntries(ids.map((id) => [`log ${id}`, id % 3 ? { stdout: `log of ${id}` } : { stderr: "atlas-ctl: no log", code: 1 }]));
    open.most = 0;
    const client = ctl();
    const logs = await Promise.all(ids.map((id) => client.log(id).catch((err: Error) => err.message)));
    expect(logs).toEqual(ids.map((id) => (id % 3 ? `log of ${id}` : "no log")));
    expect(open.most).toBeGreaterThan(1);
    // The server notices the end of a connection a moment after the client has started the next one.
    expect(open.most).toBeLessThan(10);
  });

  test("the fingerprint must be in ssh-keygen's format", () => {
    expect(() => ctl({ fingerprint: "rkRwveLO" })).toThrow("SHA256:");
  });

  test("fingerprintOf matches ssh-keygen for the real Proxmox host key", () => {
    // A throwaway key; `ssh-keygen -lf` printed this fingerprint for it.
    const blob = Buffer.from("AAAAC3NzaC1lZDI1NTE5AAAAIGmDNMTtFYL4E0/nIZsXX+W8khvSEpoyR+cAVnjoUOOt", "base64");
    expect(fingerprintOf(blob)).toBe("SHA256:rkRwveLOIUCpkiEJZcYNbPQ53lCjWqAHYPI2c8hkR/4");
  });
});
