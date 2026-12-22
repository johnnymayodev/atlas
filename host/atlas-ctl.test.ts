// Tests for host/atlas-ctl. They run the real script with bash and put stub
// pct/docker/vzdump/systemd-run/flock/curl/df first on PATH (host/test/stubs).
// Nothing here touches a real host.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SCRIPT = join(import.meta.dir, "atlas-ctl");
const STUBS = join(import.meta.dir, "test", "stubs");

type Container = {
  id: string;
  name: string;
  ref: string;
  image: string;
  state?: string;
  health?: string;
};

type Run = { code: number; stdout: string; stderr: string };

let root: string;
let stub: string;
let dirs: { state: string; log: string; lock: string; dump: string; work: string };

const CONF = `
# test allowlist
[107]
recipe = compose
dir = WORK
health_timeout = 1

[110]
recipe = compose
dir = WORK

[106]
recipe = compose
dir = WORK
quiesce = yes

[108]
recipe = kuma
probe = http://192.168.1.108

[101]
recipe = cloudflared
dir = WORK
`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "atlas-ctl-"));
  stub = join(root, "stub");
  dirs = {
    state: join(root, "state"),
    log: join(root, "log"),
    lock: join(root, "lock"),
    dump: join(root, "dump"),
    work: join(root, "work"),
  };
  for (const d of [stub, dirs.dump, dirs.work]) mkdirSync(d, { recursive: true });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

async function writeConf(text = CONF) {
  await Bun.write(join(root, "cts.conf"), text.replaceAll("WORK", dirs.work));
}

async function ct(
  id: number,
  opts: {
    containers: Container[];
    tags?: Record<string, string>;
    pull?: Record<string, string>;
    config?: string;
    status?: string;
    dfAvailKb?: number;
  },
) {
  const d = join(stub, `ct${id}`);
  mkdirSync(d, { recursive: true });
  const rows = opts.containers.map(
    (c) => `${c.id}|${c.name}|${c.ref}|${c.image}|${c.state ?? "running"}|${c.health ?? "-"}`,
  );
  await Bun.write(join(d, "containers"), rows.map((r) => `${r}\n`).join(""));
  const tags = opts.tags ?? Object.fromEntries(opts.containers.map((c) => [c.ref, c.image]));
  await Bun.write(
    join(d, "tags"),
    Object.entries(tags)
      .map(([ref, img]) => `${ref}|${img}\n`)
      .join(""),
  );
  if (opts.pull) {
    await Bun.write(
      join(d, "pull"),
      Object.entries(opts.pull)
        .map(([ref, img]) => `${ref}|${img}\n`)
        .join(""),
    );
  }
  if (opts.config) await Bun.write(join(d, "config"), opts.config);
  if (opts.status) await Bun.write(join(d, "status"), `${opts.status}\n`);
  if (opts.dfAvailKb !== undefined) await Bun.write(join(d, "df_avail_kb"), `${opts.dfAvailKb}\n`);
}

async function flag(name: string, value = "") {
  await Bun.write(join(stub, name), value);
}

async function ctFlag(id: number, name: string, value = "") {
  await Bun.write(join(stub, `ct${id}`, name), value);
}

function run(args: string[], extraEnv: Record<string, string> = {}): Run {
  const env: Record<string, string> = {
    PATH: `${STUBS}:${process.env.PATH ?? "/usr/bin:/bin"}`,
    HOME: root,
    STUB_DIR: stub,
    ATLAS_CTL_CONF: join(root, "cts.conf"),
    ATLAS_CTL_STATE_DIR: dirs.state,
    ATLAS_CTL_LOG_DIR: dirs.log,
    ATLAS_CTL_LOCK_DIR: dirs.lock,
    ATLAS_CTL_DUMP_DIR: dirs.dump,
    ATLAS_CTL_HEALTH_INTERVAL: "0.2",
    ...extraEnv,
  };
  const proc = Bun.spawnSync(["bash", SCRIPT, ...args], { env, stdout: "pipe", stderr: "pipe" });
  return { code: proc.exitCode ?? -1, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

/** Run as the forced-command SSH key would. */
function ssh(command: string): Run {
  return run([], { SSH_ORIGINAL_COMMAND: command });
}

async function calls(): Promise<string[]> {
  const f = Bun.file(join(stub, "calls.log"));
  if (!(await f.exists())) return [];
  return (await f.text()).split("\n").filter(Boolean);
}

async function status(id: number) {
  const r = ssh(`status ${id}`);
  expect(r.code).toBe(0);
  return JSON.parse(r.stdout) as {
    ct: number;
    job: { kind: string; status: string; message: string; resolution: string | null } | null;
    restore: { kind: string; name: string; created: number } | null;
  };
}

async function jobLog(id: number) {
  return ssh(`log ${id}`).stdout;
}

const ntfyOld = { id: "aa01", name: "ntfy", ref: "binwiederhier/ntfy:v2", image: "sha256:old" };
const gickupOld = { id: "bb01", name: "gickup", ref: "ghcr.io/cooperspencer/gickup:latest", image: "sha256:g1" };
const BIND_CONFIG = "arch: amd64\nmp0: /mnt/nas/git,mp=/mnt/git\nrootfs: local-lvm:vm-110-disk-0,size=8G\n";

describe("command validation", () => {
  beforeEach(async () => {
    await writeConf();
    await ct(107, { containers: [ntfyOld] });
  });

  test.each([
    "",
    "bash",
    "id",
    "rm -rf /",
    "update",
    "update 107; id",
    "update 107 && id",
    "update $(id)",
    "update 107 108",
    "update 0107",
    "update -1",
    "UPDATE 107",
    "inventory 107",
    "status",
    "job update 107",
    "update\n107",
    "update  107",
    " update 107",
  ])("rejects SSH command %p without touching the host", async (cmd) => {
    const r = ssh(cmd);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("usage:");
    expect(await calls()).toEqual([]);
  });

  test("rejects a CT that is not in the allowlist", async () => {
    const r = ssh("update 999");
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("CT 999 is not in");
    expect(await calls()).toEqual([]);
  });

  test("an interactive SSH login (no command) gets usage, not a shell", async () => {
    const r = run([], { SSH_CONNECTION: "192.168.1.111 5000 192.168.1.99 22" });
    expect(r.code).toBe(2);
    expect(await calls()).toEqual([]);
  });

  test("over SSH, argv is ignored and test path overrides are dropped", async () => {
    // With SSH_CONNECTION set the script must use /etc/atlas/cts.conf, which
    // does not exist here, even though ATLAS_CTL_CONF points at a valid file.
    const r = run(["job", "update", "107"], {
      SSH_ORIGINAL_COMMAND: "status 107",
      SSH_CONNECTION: "192.168.1.111 5000 192.168.1.99 22",
    });
    expect(r.code).toBe(3);
    expect(r.stderr).toContain("/etc/atlas/cts.conf");
  });

  test.each([
    ["unknown recipe", "[107]\nrecipe = shell\n", "bad value for recipe"],
    ["unknown key", "[107]\nrecipe = compose\ncommand = id\n", "unknown key command"],
    ["dir with ..", "[107]\nrecipe = compose\ndir = /root/../etc\n", "bad value for dir"],
    ["dir with spaces", "[107]\nrecipe = compose\ndir = /root/my app\n", "bad value for dir"],
    ["probe with a quote", "[107]\nrecipe = compose\nprobe = http://x/'a\n", "bad value for probe"],
    ["key outside a section", "recipe = compose\n", "outside a [<id>] section"],
    ["duplicate CT", "[107]\nrecipe = compose\n[107]\nrecipe = compose\n", "listed twice"],
    ["missing recipe", "[107]\ndir = /root\n", "has no recipe"],
    ["quiesce on kuma", "[108]\nrecipe = kuma\nquiesce = yes\n", "needs recipe = compose"],
  ])("refuses a config with %s", async (_name, text, message) => {
    await writeConf(text);
    const r = ssh("status 107");
    expect(r.code).toBe(3);
    expect(r.stderr).toContain(message);
  });
});

describe("update: compose with a snapshot", () => {
  beforeEach(async () => {
    await writeConf();
  });

  test("healthy update takes a snapshot, recreates, prunes and keeps the restore point", async () => {
    await ct(107, { containers: [{ ...ntfyOld, health: "healthy" }], pull: { [ntfyOld.ref]: "sha256:new" } });
    const r = ssh("update 107");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ct: 107, job: "update", unit: "atlas-update-107" });

    const c = await calls();
    const snap = c.find((l) => l.startsWith("pct snapshot 107 atlas_"));
    expect(snap).toBeDefined();
    expect(c.some((l) => l.startsWith("vzdump"))).toBe(false);
    const order = ["pct snapshot", "docker compose pull", "docker compose up -d --remove-orphans", "docker image prune -f"];
    const idx = order.map((s) => c.findIndex((l) => l.includes(s)));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(c.some((l) => l.includes("systemd-run --unit=atlas-update-107 --collect"))).toBe(true);

    const s = await status(107);
    expect(s.job?.status).toBe("healthy");
    expect(s.restore?.kind).toBe("snapshot");
    expect(s.restore?.name).toMatch(/^atlas_\d{14}$/);
    expect(await jobLog(107)).toContain("result: healthy");
  });

  test("no new image drops the snapshot and reports up-to-date", async () => {
    await ct(107, { containers: [ntfyOld] });
    expect(ssh("update 107").code).toBe(0);
    const c = await calls();
    const snap = c.find((l) => l.startsWith("pct snapshot 107 "))!.split(" ")[3];
    expect(c).toContain(`pct delsnapshot 107 ${snap}`);
    expect(c.some((l) => l.includes("compose up"))).toBe(false);
    expect(c.some((l) => l.includes("image prune"))).toBe(false);
    const s = await status(107);
    expect(s.job?.status).toBe("up-to-date");
    expect(s.restore).toBeNull();
  });

  test("digest-pinned images never count as new", async () => {
    const pinned = { id: "aa02", name: "db", ref: "postgres@sha256:abc", image: "sha256:abc" };
    await ct(107, {
      containers: [ntfyOld, pinned],
      tags: { [ntfyOld.ref]: ntfyOld.image, [pinned.ref]: "sha256:other" },
    });
    expect(ssh("update 107").code).toBe(0);
    expect((await status(107)).job?.status).toBe("up-to-date");
  });

  test("pull failure drops the restore point and changes nothing", async () => {
    await ct(107, { containers: [ntfyOld], pull: { [ntfyOld.ref]: "sha256:new" } });
    await ctFlag(107, "pull_fail");
    expect(ssh("update 107").code).toBe(0);
    const c = await calls();
    expect(c.some((l) => l.startsWith("pct delsnapshot 107 atlas_"))).toBe(true);
    expect(c.some((l) => l.includes("compose up"))).toBe(false);
    const s = await status(107);
    expect(s.job?.status).toBe("error");
    expect(s.job?.message).toContain("pull failed");
    expect(s.restore).toBeNull();
    expect(existsSync(join(dirs.state, "107.restore"))).toBe(false);
  });

  test("unhealthy result keeps the restore point and skips the prune", async () => {
    await ct(107, { containers: [{ ...ntfyOld, health: "healthy" }], pull: { [ntfyOld.ref]: "sha256:new" } });
    await ctFlag(107, "after_health", "unhealthy\n");
    expect(ssh("update 107").code).toBe(0);
    const c = await calls();
    expect(c.some((l) => l.includes("compose up"))).toBe(true);
    expect(c.some((l) => l.includes("image prune"))).toBe(false);
    expect(c.some((l) => l.startsWith("pct delsnapshot"))).toBe(false);
    const s = await status(107);
    expect(s.job?.status).toBe("failed");
    expect(s.job?.message).toContain("restore point kept, prune skipped");
    expect(s.restore?.kind).toBe("snapshot");
    expect(await jobLog(107)).toContain("is unhealthy");
  });

  test("a stopped container after recreate is a failure", async () => {
    await ct(107, { containers: [ntfyOld], pull: { [ntfyOld.ref]: "sha256:new" } });
    await ctFlag(107, "after_state", "exited\n");
    expect(ssh("update 107").code).toBe(0);
    expect((await status(107)).job?.status).toBe("failed");
  });
});

describe("update: preflight", () => {
  beforeEach(async () => {
    await writeConf();
  });

  test("refuses while a restore point is open", async () => {
    await ct(107, { containers: [{ ...ntfyOld, health: "healthy" }], pull: { [ntfyOld.ref]: "sha256:new" } });
    expect(ssh("update 107").code).toBe(0);
    const r = ssh("update 107");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("open restore point");
  });

  test("refuses when the CT is low on disk, before any restore point", async () => {
    await ct(107, { containers: [ntfyOld], dfAvailKb: 1024 * 1024 });
    const r = ssh("update 107");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("1024 MiB free, needs 2 GiB");
    const c = await calls();
    expect(c.some((l) => l.startsWith("pct snapshot") || l.startsWith("vzdump"))).toBe(false);
    expect(c.some((l) => l.startsWith("systemd-run"))).toBe(false);
  });

  test("refuses a stopped CT", async () => {
    await ct(107, { containers: [ntfyOld], status: "stopped" });
    const r = ssh("update 107");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("is stopped");
  });

  test("refuses while another job holds the lock", async () => {
    await ct(107, { containers: [ntfyOld] });
    await flag("lock_held");
    const r = ssh("update 107");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("already running");
  });

  test("a job record left running without its lock reads as interrupted", async () => {
    await ct(107, { containers: [ntfyOld] });
    mkdirSync(dirs.state, { recursive: true });
    await Bun.write(
      join(dirs.state, "107.job"),
      `kind=update\nstatus=running\nstarted=1\nfinished=\nlog=${dirs.log}/107-x-update.log\nmessage=\nresolution=\n`,
    );
    expect((await status(107)).job?.status).toBe("interrupted");
  });
});

describe("update: vzdump for bind-mount CTs", () => {
  beforeEach(async () => {
    await writeConf();
  });

  test("a CT with a bind mount gets a vzdump, not a snapshot", async () => {
    await ct(110, { containers: [gickupOld], config: BIND_CONFIG, pull: { [gickupOld.ref]: "sha256:g2" } });
    expect(ssh("update 110").code).toBe(0);
    const c = await calls();
    expect(c.some((l) => l.startsWith("pct snapshot"))).toBe(false);
    expect(c).toContain(
      'vzdump 110 --mode snapshot --storage local --compress zstd --notes-template atlas pre-update',
    );
    const s = await status(110);
    expect(s.job?.status).toBe("healthy");
    expect(s.restore?.kind).toBe("vzdump");
    expect(s.restore?.name).toMatch(/^vzdump-lxc-110-.*\.tar\.zst$/);
  });

  test("no new image removes the archive, its log and its notes", async () => {
    await ct(110, { containers: [gickupOld], config: BIND_CONFIG });
    expect(ssh("update 110").code).toBe(0);
    expect((await status(110)).job?.status).toBe("up-to-date");
    expect(readdirSync(dirs.dump)).toEqual([]);
  });
});

describe("quiesce", () => {
  test("stops the stack before the restore point and starts it after", async () => {
    await writeConf();
    const app = { id: "dd01", name: "dawarich_app", ref: "freikin/dawarich:latest", image: "sha256:d1" };
    await ct(106, { containers: [app], pull: { [app.ref]: "sha256:d2" } });
    expect(ssh("update 106").code).toBe(0);
    const c = await calls();
    const stop = c.findIndex((l) => l === "ct106 docker compose stop");
    const snap = c.findIndex((l) => l.startsWith("pct snapshot 106"));
    const start = c.findIndex((l) => l === "ct106 docker compose start");
    const pull = c.findIndex((l) => l === "ct106 docker compose pull");
    expect(stop).toBeGreaterThanOrEqual(0);
    expect(stop).toBeLessThan(snap);
    expect(snap).toBeLessThan(start);
    expect(start).toBeLessThan(pull);
    expect((await status(106)).job?.status).toBe("healthy");
  });

  test("starts the stack again when the restore point fails", async () => {
    await writeConf();
    const app = { id: "dd01", name: "dawarich_app", ref: "freikin/dawarich:latest", image: "sha256:d1" };
    await ct(106, { containers: [app] });
    await flag("fail_snapshot");
    expect(ssh("update 106").code).toBe(0);
    const c = await calls();
    expect(c).toContain("ct106 docker compose start");
    expect(c.some((l) => l.includes("compose pull"))).toBe(false);
    const s = await status(106);
    expect(s.job?.status).toBe("error");
    expect(s.restore).toBeNull();
  });
});

describe("finalize", () => {
  beforeEach(async () => {
    await writeConf();
  });

  test("deletes the snapshot and closes the restore point", async () => {
    await ct(107, { containers: [{ ...ntfyOld, health: "healthy" }], pull: { [ntfyOld.ref]: "sha256:new" } });
    ssh("update 107");
    const name = (await status(107)).restore!.name;
    const r = ssh("finalize 107");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ct: 107, finalized: true });
    expect(await calls()).toContain(`pct delsnapshot 107 ${name}`);
    const s = await status(107);
    expect(s.restore).toBeNull();
    expect(s.job?.resolution).toBe("kept");
    expect(readdirSync(dirs.state).sort()).toEqual(["107.job"]);
  });

  test("deletes the vzdump archive, log and notes, and nothing else", async () => {
    await ct(110, { containers: [gickupOld], config: BIND_CONFIG, pull: { [gickupOld.ref]: "sha256:g2" } });
    const other = join(dirs.dump, "vzdump-lxc-102-2026_01_01-00_00_00.tar.zst");
    await Bun.write(other, "keep me");
    ssh("update 110");
    expect(readdirSync(dirs.dump).length).toBe(4);
    expect(ssh("finalize 110").code).toBe(0);
    expect(readdirSync(dirs.dump)).toEqual(["vzdump-lxc-102-2026_01_01-00_00_00.tar.zst"]);
    expect((await status(110)).restore).toBeNull();
  });

  test("refuses when there is no restore point", async () => {
    await ct(107, { containers: [ntfyOld] });
    const r = ssh("finalize 107");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("no open restore point");
  });
});

describe("rollback", () => {
  beforeEach(async () => {
    await writeConf();
  });

  test("snapshot: pct rollback --start 1, then delete the snapshot", async () => {
    await ct(107, { containers: [{ ...ntfyOld, health: "healthy" }], pull: { [ntfyOld.ref]: "sha256:new" } });
    ssh("update 107");
    const name = (await status(107)).restore!.name;
    const r = ssh("rollback 107");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ct: 107, job: "rollback", unit: "atlas-rollback-107" });
    const c = await calls();
    const rb = c.indexOf(`pct rollback 107 ${name} --start 1`);
    const del = c.indexOf(`pct delsnapshot 107 ${name}`);
    expect(rb).toBeGreaterThanOrEqual(0);
    expect(del).toBeGreaterThan(rb);
    const s = await status(107);
    expect(s.job?.kind).toBe("rollback");
    expect(s.job?.status).toBe("rolled-back");
    expect(s.job?.resolution).toBe("rolled-back");
    expect(s.restore).toBeNull();
  });

  test("vzdump: stop, restore --force onto local-lvm, start, then delete every archive file", async () => {
    await ct(110, { containers: [gickupOld], config: BIND_CONFIG, pull: { [gickupOld.ref]: "sha256:g2" } });
    ssh("update 110");
    const archive = join(dirs.dump, (await status(110)).restore!.name);
    expect(ssh("rollback 110").code).toBe(0);
    const c = await calls();
    const stop = c.indexOf("pct stop 110");
    const restore = c.indexOf(`pct restore 110 ${archive} --force 1 --storage local-lvm`);
    const start = c.indexOf("pct start 110");
    expect(stop).toBeGreaterThanOrEqual(0);
    expect(restore).toBeGreaterThan(stop);
    expect(start).toBeGreaterThan(restore);
    expect(readdirSync(dirs.dump)).toEqual([]);
    expect((await status(110)).job?.status).toBe("rolled-back");
  });

  test("a failed restore keeps the archive", async () => {
    await ct(110, { containers: [gickupOld], config: BIND_CONFIG, pull: { [gickupOld.ref]: "sha256:g2" } });
    ssh("update 110");
    await flag("fail_restore");
    ssh("rollback 110");
    const s = await status(110);
    expect(s.job?.status).toBe("rollback-failed");
    expect(s.restore?.kind).toBe("vzdump");
    expect(readdirSync(dirs.dump).length).toBe(3);
  });

  test("refuses when there is no restore point", async () => {
    await ct(107, { containers: [ntfyOld] });
    const r = ssh("rollback 107");
    expect(r.code).toBe(1);
    expect(await calls()).not.toContainEqual(expect.stringContaining("systemd-run"));
  });
});

describe("kuma and cloudflared recipes", () => {
  beforeEach(async () => {
    await writeConf();
  });

  test("kuma: pulls the tag and recreates the container like kuma.sh", async () => {
    const kuma = { id: "kk01", name: "uptime-kuma", ref: "louislam/uptime-kuma:2", image: "sha256:k1", health: "healthy" };
    await ct(108, { containers: [kuma], pull: { [kuma.ref]: "sha256:k2" } });
    expect(ssh("update 108").code).toBe(0);
    const c = await calls();
    expect(c).toContain("ct108 docker pull louislam/uptime-kuma:2");
    expect(c).toContain(
      "ct108 docker run -d --restart=unless-stopped -p 80:3001 -v uptime-kuma:/app/data --name uptime-kuma louislam/uptime-kuma:2",
    );
    expect(c).toContain("curl -fsS -o /dev/null --max-time 10 http://192.168.1.108");
    expect((await status(108)).job?.status).toBe("healthy");
  });

  test("kuma: a failing probe fails the update", async () => {
    const kuma = { id: "kk01", name: "uptime-kuma", ref: "louislam/uptime-kuma:2", image: "sha256:k1" };
    await writeConf(CONF.replace("[108]\nrecipe = kuma", "[108]\nrecipe = kuma\nhealth_timeout = 1"));
    await ct(108, { containers: [kuma], pull: { [kuma.ref]: "sha256:k2" } });
    await flag("curl_exit", "22");
    ssh("update 108");
    const s = await status(108);
    expect(s.job?.status).toBe("failed");
    expect(s.job?.message).toContain("probe http://192.168.1.108");
  });

  test("cloudflared: removes the old container found by ancestor before the pull, reruns the script, redacts the token", async () => {
    const cf = { id: "cf01", name: "heuristic_boyd", ref: "cloudflare/cloudflared:latest", image: "sha256:c1" };
    await ct(101, { containers: [cf], pull: { [cf.ref]: "sha256:c2" } });
    await ctFlag(101, "run_echo");
    await Bun.write(
      join(dirs.work, "cloudflared.sh"),
      "docker run -d --restart unless-stopped cloudflare/cloudflared:latest tunnel --no-autoupdate run --token eyJTOPSECRET\n" +
        "echo TUNNEL_TOKEN=eyJTOPSECRET2 >&2\n",
    );
    expect(ssh("update 101").code).toBe(0);
    const c = await calls();
    const ancestor = c.indexOf("ct101 docker ps -aq --filter ancestor=cloudflare/cloudflared:latest");
    const pull = c.indexOf("ct101 docker pull cloudflare/cloudflared:latest");
    expect(ancestor).toBeGreaterThanOrEqual(0);
    expect(ancestor).toBeLessThan(pull);
    expect(c).toContain("ct101 docker rm -f cf01");
    expect((await status(101)).job?.status).toBe("healthy");

    const log = await jobLog(101);
    expect(log).toContain("--token [redacted]");
    expect(log).toContain("TUNNEL_TOKEN=[redacted]");
    expect(log).not.toContain("TOPSECRET");
    for (const f of readdirSync(dirs.log)) {
      expect(await Bun.file(join(dirs.log, f)).text()).not.toContain("TOPSECRET");
    }
  });
});

describe("inventory, log and housekeeping", () => {
  beforeEach(async () => {
    await writeConf("[107]\nrecipe = compose\n[110]\nrecipe = compose\nquiesce = yes\nmin_free_gib = 4\n[108]\nrecipe = kuma\n");
  });

  test("inventory prints one JSON line per CT and per container", async () => {
    await ct(107, { containers: [{ ...ntfyOld, health: "healthy" }], dfAvailKb: 2048 });
    await ct(110, { containers: [gickupOld], config: BIND_CONFIG });
    await ct(108, { containers: [], status: "stopped" });
    const r = ssh("inventory");
    expect(r.code).toBe(0);
    const lines = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toEqual([
      {
        type: "ct", ct: 107, recipe: "compose", state: "running", free_bytes: 2048 * 1024,
        min_free_gib: 2, restore_method: "snapshot", quiesce: false,
        restore: null,
      },
      {
        type: "container",
        ct: 107,
        name: "/ntfy",
        image: "binwiederhier/ntfy:v2",
        image_id: "sha256:old",
        state: "running",
        health: "healthy",
        compose_project: "",
        compose_service: "ntfy",
        repo_digests: ["repo@sha256:old"],
      },
      {
        type: "ct", ct: 110, recipe: "compose", state: "running", free_bytes: 10485760 * 1024,
        min_free_gib: 4, restore_method: "vzdump", quiesce: true,
        restore: null,
      },
      expect.objectContaining({ type: "container", ct: 110, name: "/gickup", health: null }),
      {
        type: "ct", ct: 108, recipe: "kuma", state: "stopped", free_bytes: null,
        min_free_gib: 2, restore_method: "snapshot", quiesce: false,
        restore: null,
      },
    ]);
    expect(await calls()).not.toContainEqual(expect.stringMatching(/^pct exec 108/));
  });

  test("log and status are empty before any job", async () => {
    await ct(107, { containers: [ntfyOld] });
    expect(ssh("log 107")).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(await status(107)).toEqual({ ct: 107, job: null, restore: null });
  });

  test("logs older than 30 days are deleted on each run", async () => {
    mkdirSync(dirs.log, { recursive: true });
    const old = join(dirs.log, "107-20250101-000000-update.log");
    const fresh = join(dirs.log, "107-20261219-000000-update.log");
    await Bun.write(old, "old");
    await Bun.write(fresh, "fresh");
    const past = new Date(Date.now() - 40 * 86400 * 1000);
    utimesSync(old, past, past);
    await ct(107, { containers: [ntfyOld] });
    ssh("status 107");
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });

  test("cts.conf.example parses and lists the v1 CTs", async () => {
    await writeConf(await Bun.file(join(import.meta.dir, "cts.conf.example")).text());
    for (const id of [101, 102, 103, 106, 107, 108, 109, 110]) {
      await ct(id, { containers: [], status: "stopped" });
    }
    const r = ssh("inventory");
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    const cts = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
    expect(cts.map((c) => [c.ct, c.recipe])).toEqual([
      [101, "cloudflared"],
      [102, "compose"],
      [103, "compose"],
      [106, "compose"],
      [107, "compose"],
      [108, "kuma"],
      [109, "compose"],
      [110, "compose"],
    ]);
  });

  test("root can run verbs from argv on the host", async () => {
    await ct(107, { containers: [ntfyOld] });
    const r = run(["status", "107"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).ct).toBe(107);
  });
});
