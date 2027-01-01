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
let dirs: { state: string; log: string; lock: string; dump: string; work: string; lxc: string; tmp: string };

const CONF = `
# test allowlist
[207]
recipe = compose
dir = WORK
health_timeout = 1

[210]
recipe = compose
dir = WORK

[206]
recipe = compose
dir = WORK
quiesce = yes

[208]
recipe = script
image = grafana/grafana:latest
container = grafana
script = WORK/run.sh
probe = http://192.0.2.208

[201]
recipe = script
image = nginx:stable
script = WORK/run.sh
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
    lxc: join(root, "lxc"),
    tmp: join(root, "tmp"),
  };
  for (const d of [stub, dirs.dump, dirs.work, dirs.lxc, dirs.tmp]) mkdirSync(d, { recursive: true });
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
  if (opts.config) {
    // What `pct config` prints, and the file Proxmox keeps it in.
    await Bun.write(join(d, "config"), opts.config);
    await Bun.write(join(dirs.lxc, `${id}.conf`), opts.config);
  }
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
    TMPDIR: dirs.tmp,
    STUB_DIR: stub,
    ATLAS_CTL_CONF: join(root, "cts.conf"),
    ATLAS_CTL_STATE_DIR: dirs.state,
    ATLAS_CTL_LOG_DIR: dirs.log,
    ATLAS_CTL_LOCK_DIR: dirs.lock,
    ATLAS_CTL_DUMP_DIR: dirs.dump,
    ATLAS_CTL_LXC_DIR: dirs.lxc,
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

const giteaOld = { id: "aa01", name: "gitea", ref: "gitea/gitea:1", image: "sha256:old" };
const backupOld = { id: "bb01", name: "backup", ref: "ghcr.io/example/backup:latest", image: "sha256:g1" };
const BIND_CONFIG = "arch: amd64\nmp0: /mnt/data/files,mp=/mnt/files\nrootfs: local-lvm:vm-210-disk-0,size=8G\n";

describe("command validation", () => {
  beforeEach(async () => {
    await writeConf();
    await ct(207, { containers: [giteaOld] });
  });

  test.each([
    "",
    "bash",
    "id",
    "rm -rf /",
    "update",
    "update 207; id",
    "update 207 && id",
    "update $(id)",
    "update 207 208",
    "update 0107",
    "update -1",
    "UPDATE 207",
    "inventory 207",
    "status",
    "job update 207",
    "update\n207",
    "update  207",
    " update 207",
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
    const r = run([], { SSH_CONNECTION: "192.0.2.211 5000 192.0.2.10 22" });
    expect(r.code).toBe(2);
    expect(await calls()).toEqual([]);
  });

  test("over SSH, argv is ignored and test path overrides are dropped", async () => {
    // With SSH_CONNECTION set the script must use /etc/atlas/cts.conf, which
    // does not exist here, even though ATLAS_CTL_CONF points at a valid file.
    const r = run(["job", "update", "207"], {
      SSH_ORIGINAL_COMMAND: "status 207",
      SSH_CONNECTION: "192.0.2.211 5000 192.0.2.10 22",
    });
    expect(r.code).toBe(3);
    expect(r.stderr).toContain("/etc/atlas/cts.conf");
  });

  test.each([
    ["unknown recipe", "[207]\nrecipe = shell\n", "bad value for recipe"],
    ["unknown key", "[207]\nrecipe = compose\ncommand = id\n", "unknown key command"],
    ["dir with ..", "[207]\nrecipe = compose\ndir = /root/../etc\n", "bad value for dir"],
    ["dir with spaces", "[207]\nrecipe = compose\ndir = /root/my app\n", "bad value for dir"],
    ["probe with a quote", "[207]\nrecipe = compose\nprobe = http://x/'a\n", "bad value for probe"],
    ["key outside a section", "recipe = compose\n", "outside a [<id>] section"],
    ["duplicate CT", "[207]\nrecipe = compose\n[207]\nrecipe = compose\n", "listed twice"],
    ["missing recipe", "[207]\ndir = /root\n", "has no recipe"],
    ["quiesce on script", "[208]\nrecipe = script\nimage = x\nscript = /x.sh\nquiesce = yes\n", "needs recipe = compose"],
    ["auto_rollback with quiesce", "[207]\nrecipe = compose\nquiesce = yes\nauto_rollback = yes\n", "can't be used with quiesce"],
    ["auto_rollback = maybe", "[207]\nrecipe = compose\nauto_rollback = maybe\n", "bad value for auto_rollback"],
    ["script without an image", "[208]\nrecipe = script\nscript = /x.sh\n", "needs image"],
    ["script without a script", "[208]\nrecipe = script\nimage = x\n", "needs script"],
    ["script path with a space", "[208]\nrecipe = script\nimage = x\nscript = /x.sh; id\n", "bad value for script"],
    ["container with a space", "[208]\nrecipe = script\nimage = x\ncontainer = a b\n", "bad value for container"],
    ["dump_storage alone", "dump_storage = backups\n[207]\nrecipe = compose\n", "must be set together"],
    ["dump_storage with a space", "dump_storage = a b\n[207]\nrecipe = compose\n", "bad value for dump_storage"],
    ["dump_dir with ..", "dump_dir = /mnt/../etc\n[207]\nrecipe = compose\n", "bad value for dump_dir"],
    ["dump_storage inside a section", "[207]\nrecipe = compose\ndump_storage = backups\n", "unknown key dump_storage"],
  ])("refuses a config with %s", async (_name, text, message) => {
    await writeConf(text);
    const r = ssh("status 207");
    expect(r.code).toBe(3);
    expect(r.stderr).toContain(message);
  });
});

describe("update: compose with a snapshot", () => {
  beforeEach(async () => {
    await writeConf();
  });

  test("healthy update takes a snapshot, recreates, prunes and keeps the restore point", async () => {
    await ct(207, { containers: [{ ...giteaOld, health: "healthy" }], pull: { [giteaOld.ref]: "sha256:new" } });
    const r = ssh("update 207");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ct: 207, job: "update", unit: "atlas-update-207" });

    const c = await calls();
    const snap = c.find((l) => l.startsWith("pct snapshot 207 atlas_"));
    expect(snap).toBeDefined();
    expect(c.some((l) => l.startsWith("vzdump"))).toBe(false);
    const order = ["pct snapshot", "docker compose pull", "docker compose up -d --remove-orphans", "docker image prune -f"];
    const idx = order.map((s) => c.findIndex((l) => l.includes(s)));
    expect(idx.every((i) => i >= 0)).toBe(true);
    expect([...idx].sort((a, b) => a - b)).toEqual(idx);
    expect(c.some((l) => l.includes("systemd-run --unit=atlas-update-207 --collect"))).toBe(true);

    const s = await status(207);
    expect(s.job?.status).toBe("healthy");
    expect(s.restore?.kind).toBe("snapshot");
    expect(s.restore?.name).toMatch(/^atlas_\d{14}$/);
    expect(await jobLog(207)).toContain("result: healthy");
  });

  test("no new image drops the snapshot and reports up-to-date", async () => {
    await ct(207, { containers: [giteaOld] });
    expect(ssh("update 207").code).toBe(0);
    const c = await calls();
    const snap = c.find((l) => l.startsWith("pct snapshot 207 "))!.split(" ")[3];
    expect(c).toContain(`pct delsnapshot 207 ${snap}`);
    expect(c.some((l) => l.includes("compose up"))).toBe(false);
    expect(c.some((l) => l.includes("image prune"))).toBe(false);
    const s = await status(207);
    expect(s.job?.status).toBe("up-to-date");
    expect(s.restore).toBeNull();
  });

  test("digest-pinned images never count as new", async () => {
    const pinned = { id: "aa02", name: "db", ref: "postgres@sha256:abc", image: "sha256:abc" };
    await ct(207, {
      containers: [giteaOld, pinned],
      tags: { [giteaOld.ref]: giteaOld.image, [pinned.ref]: "sha256:other" },
    });
    expect(ssh("update 207").code).toBe(0);
    expect((await status(207)).job?.status).toBe("up-to-date");
  });

  test("pull failure drops the restore point and changes nothing", async () => {
    await ct(207, { containers: [giteaOld], pull: { [giteaOld.ref]: "sha256:new" } });
    await ctFlag(207, "pull_fail");
    expect(ssh("update 207").code).toBe(0);
    const c = await calls();
    expect(c.some((l) => l.startsWith("pct delsnapshot 207 atlas_"))).toBe(true);
    expect(c.some((l) => l.includes("compose up"))).toBe(false);
    const s = await status(207);
    expect(s.job?.status).toBe("error");
    expect(s.job?.message).toContain("pull failed");
    expect(s.restore).toBeNull();
    expect(existsSync(join(dirs.state, "207.restore"))).toBe(false);
  });

  test("unhealthy result keeps the restore point and skips the prune", async () => {
    await ct(207, { containers: [{ ...giteaOld, health: "healthy" }], pull: { [giteaOld.ref]: "sha256:new" } });
    await ctFlag(207, "after_health", "unhealthy\n");
    expect(ssh("update 207").code).toBe(0);
    const c = await calls();
    expect(c.some((l) => l.includes("compose up"))).toBe(true);
    expect(c.some((l) => l.includes("image prune"))).toBe(false);
    expect(c.some((l) => l.startsWith("pct delsnapshot"))).toBe(false);
    const s = await status(207);
    expect(s.job?.status).toBe("failed");
    expect(s.job?.message).toContain("restore point kept, prune skipped");
    expect(s.restore?.kind).toBe("snapshot");
    expect(await jobLog(207)).toContain("is unhealthy");
  });

  test("a stopped container after recreate is a failure", async () => {
    await ct(207, { containers: [giteaOld], pull: { [giteaOld.ref]: "sha256:new" } });
    await ctFlag(207, "after_state", "exited\n");
    expect(ssh("update 207").code).toBe(0);
    expect((await status(207)).job?.status).toBe("failed");
  });
});

describe("update: preflight", () => {
  beforeEach(async () => {
    await writeConf();
  });

  test("refuses while a restore point is open", async () => {
    await ct(207, { containers: [{ ...giteaOld, health: "healthy" }], pull: { [giteaOld.ref]: "sha256:new" } });
    expect(ssh("update 207").code).toBe(0);
    const r = ssh("update 207");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("open restore point");
  });

  test("refuses when the CT is low on disk, before any restore point", async () => {
    await ct(207, { containers: [giteaOld], dfAvailKb: 1024 * 1024 });
    const r = ssh("update 207");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("1024 MiB free, needs 2 GiB");
    const c = await calls();
    expect(c.some((l) => l.startsWith("pct snapshot") || l.startsWith("vzdump"))).toBe(false);
    expect(c.some((l) => l.startsWith("systemd-run"))).toBe(false);
  });

  test("refuses a stopped CT", async () => {
    await ct(207, { containers: [giteaOld], status: "stopped" });
    const r = ssh("update 207");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("is stopped");
  });

  test("refuses while another job holds the lock", async () => {
    await ct(207, { containers: [giteaOld] });
    await flag("lock_held");
    const r = ssh("update 207");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("already running");
  });

  test("a job record left running without its lock reads as interrupted", async () => {
    await ct(207, { containers: [giteaOld] });
    mkdirSync(dirs.state, { recursive: true });
    await Bun.write(
      join(dirs.state, "207.job"),
      `kind=update\nstatus=running\nstarted=1\nfinished=\nlog=${dirs.log}/207-x-update.log\nmessage=\nresolution=\n`,
    );
    expect((await status(207)).job?.status).toBe("interrupted");
  });
});

describe("update: vzdump for bind-mount CTs", () => {
  beforeEach(async () => {
    await writeConf();
  });

  test("a CT with a bind mount gets a vzdump, not a snapshot", async () => {
    await ct(210, { containers: [backupOld], config: BIND_CONFIG, pull: { [backupOld.ref]: "sha256:g2" } });
    expect(ssh("update 210").code).toBe(0);
    const c = await calls();
    expect(c.some((l) => l.startsWith("pct snapshot"))).toBe(false);
    expect(c).toContain(
      'vzdump 210 --mode snapshot --storage local --compress zstd --notes-template atlas pre-update',
    );
    const s = await status(210);
    expect(s.job?.status).toBe("healthy");
    expect(s.restore?.kind).toBe("vzdump");
    expect(s.restore?.name).toMatch(/^vzdump-lxc-210-.*\.tar\.zst$/);
  });

  test("no new image removes the archive, its log and its notes", async () => {
    await ct(210, { containers: [backupOld], config: BIND_CONFIG });
    expect(ssh("update 210").code).toBe(0);
    expect((await status(210)).job?.status).toBe("up-to-date");
    expect(readdirSync(dirs.dump)).toEqual([]);
  });
});

describe("quiesce", () => {
  test("stops the stack before the restore point and starts it after", async () => {
    await writeConf();
    const app = { id: "dd01", name: "photos_app", ref: "example/photos:latest", image: "sha256:d1" };
    await ct(206, { containers: [app], pull: { [app.ref]: "sha256:d2" } });
    expect(ssh("update 206").code).toBe(0);
    const c = await calls();
    const stop = c.findIndex((l) => l === "ct206 docker compose stop");
    const snap = c.findIndex((l) => l.startsWith("pct snapshot 206"));
    const start = c.findIndex((l) => l === "ct206 docker compose start");
    const pull = c.findIndex((l) => l === "ct206 docker compose pull");
    expect(stop).toBeGreaterThanOrEqual(0);
    expect(stop).toBeLessThan(snap);
    expect(snap).toBeLessThan(start);
    expect(start).toBeLessThan(pull);
    expect((await status(206)).job?.status).toBe("healthy");
  });

  test("starts the stack again when the restore point fails", async () => {
    await writeConf();
    const app = { id: "dd01", name: "photos_app", ref: "example/photos:latest", image: "sha256:d1" };
    await ct(206, { containers: [app] });
    await flag("fail_snapshot");
    expect(ssh("update 206").code).toBe(0);
    const c = await calls();
    expect(c).toContain("ct206 docker compose start");
    expect(c.some((l) => l.includes("compose pull"))).toBe(false);
    const s = await status(206);
    expect(s.job?.status).toBe("error");
    expect(s.restore).toBeNull();
  });
});

describe("finalize", () => {
  beforeEach(async () => {
    await writeConf();
  });

  test("deletes the snapshot and closes the restore point", async () => {
    await ct(207, { containers: [{ ...giteaOld, health: "healthy" }], pull: { [giteaOld.ref]: "sha256:new" } });
    ssh("update 207");
    const name = (await status(207)).restore!.name;
    const r = ssh("finalize 207");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ct: 207, finalized: true });
    expect(await calls()).toContain(`pct delsnapshot 207 ${name}`);
    const s = await status(207);
    expect(s.restore).toBeNull();
    expect(s.job?.resolution).toBe("kept");
    expect(readdirSync(dirs.state).sort()).toEqual(["207.job"]);
  });

  test("deletes the vzdump archive, log and notes, and nothing else", async () => {
    await ct(210, { containers: [backupOld], config: BIND_CONFIG, pull: { [backupOld.ref]: "sha256:g2" } });
    const other = join(dirs.dump, "vzdump-lxc-202-2026_01_01-00_00_00.tar.zst");
    await Bun.write(other, "keep me");
    ssh("update 210");
    expect(readdirSync(dirs.dump).length).toBe(4);
    expect(ssh("finalize 210").code).toBe(0);
    expect(readdirSync(dirs.dump)).toEqual(["vzdump-lxc-202-2026_01_01-00_00_00.tar.zst"]);
    expect((await status(210)).restore).toBeNull();
  });

  test("refuses when there is no restore point", async () => {
    await ct(207, { containers: [giteaOld] });
    const r = ssh("finalize 207");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("no open restore point");
  });
});

describe("rollback", () => {
  beforeEach(async () => {
    await writeConf();
  });

  test("snapshot: pct rollback --start 1, then delete the snapshot", async () => {
    await ct(207, { containers: [{ ...giteaOld, health: "healthy" }], pull: { [giteaOld.ref]: "sha256:new" } });
    ssh("update 207");
    const name = (await status(207)).restore!.name;
    const r = ssh("rollback 207");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual({ ct: 207, job: "rollback", unit: "atlas-rollback-207" });
    const c = await calls();
    const rb = c.indexOf(`pct rollback 207 ${name} --start 1`);
    const del = c.indexOf(`pct delsnapshot 207 ${name}`);
    expect(rb).toBeGreaterThanOrEqual(0);
    expect(del).toBeGreaterThan(rb);
    const s = await status(207);
    expect(s.job?.kind).toBe("rollback");
    expect(s.job?.status).toBe("rolled-back");
    expect(s.job?.resolution).toBe("rolled-back");
    expect(s.restore).toBeNull();
  });

  test("vzdump: stop, restore --force onto local-lvm, start, then delete every archive file", async () => {
    await ct(210, { containers: [backupOld], config: BIND_CONFIG, pull: { [backupOld.ref]: "sha256:g2" } });
    ssh("update 210");
    const archive = join(dirs.dump, (await status(210)).restore!.name);
    expect(ssh("rollback 210").code).toBe(0);
    const c = await calls();
    const stop = c.indexOf("pct stop 210");
    const restore = c.indexOf(`pct restore 210 ${archive} --force 1 --storage local-lvm`);
    const start = c.indexOf("pct start 210");
    expect(stop).toBeGreaterThanOrEqual(0);
    expect(restore).toBeGreaterThan(stop);
    expect(start).toBeGreaterThan(restore);
    expect(readdirSync(dirs.dump)).toEqual([]);
    expect((await status(210)).job?.status).toBe("rolled-back");
  });

  test("vzdump: other storages come from cts.conf and the CT's own root disk", async () => {
    const dump = join(root, "backups");
    mkdirSync(dump);
    await writeConf(`dump_storage = backups\ndump_dir = ${dump}/\n${CONF}`);
    const config = BIND_CONFIG.replace("local-lvm:vm-210-disk-0", "local-zfs:subvol-210-disk-0");
    await ct(210, { containers: [backupOld], config, pull: { [backupOld.ref]: "sha256:g2" } });
    expect(run(["update", "210"], { ATLAS_CTL_DUMP_DIR: dump }).code).toBe(0);
    const archive = join(dump, (await status(210)).restore!.name);
    expect(ssh("rollback 210").code).toBe(0);
    const c = await calls();
    expect(c.some((l) => l.startsWith("vzdump 210 --mode snapshot --storage backups "))).toBe(true);
    expect(c).toContain(`pct restore 210 ${archive} --force 1 --storage local-zfs`);
    expect(readdirSync(dump)).toEqual([]);
  });

  test("a failed restore keeps the archive", async () => {
    await ct(210, { containers: [backupOld], config: BIND_CONFIG, pull: { [backupOld.ref]: "sha256:g2" } });
    ssh("update 210");
    await flag("fail_restore");
    ssh("rollback 210");
    const s = await status(210);
    expect(s.job?.status).toBe("rollback-failed");
    expect(s.restore?.kind).toBe("vzdump");
    expect(readdirSync(dirs.dump).length).toBe(3);
  });

  test("refuses when there is no restore point", async () => {
    await ct(207, { containers: [giteaOld] });
    const r = ssh("rollback 207");
    expect(r.code).toBe(1);
    expect(await calls()).not.toContainEqual(expect.stringContaining("systemd-run"));
  });
});

describe("auto_rollback", () => {
  const atlas = { id: "at01", name: "atlas", ref: "ghcr.io/johnnymayodev/atlas:v0", image: "sha256:a1", health: "healthy" };

  beforeEach(async () => {
    await writeConf("[211]\nrecipe = compose\ndir = WORK\nhealth_timeout = 1\nauto_rollback = yes\n");
    await ct(211, { containers: [atlas], pull: { [atlas.ref]: "sha256:a2" } });
  });

  test("a healthy update still waits for Keep or Roll back", async () => {
    expect(ssh("update 211").code).toBe(0);
    const s = await status(211);
    expect(s.job?.status).toBe("healthy");
    expect(s.restore?.kind).toBe("snapshot");
    expect((await calls()).some((l) => l.startsWith("pct rollback"))).toBe(false);
  });

  test("an unhealthy update goes back to the snapshot in the same job, and says why", async () => {
    await ctFlag(211, "after_health", "unhealthy\n");
    expect(ssh("update 211").code).toBe(0);
    const c = await calls();
    const snap = c.find((l) => l.startsWith("pct snapshot 211 "))!.split(" ")[3];
    const order = ["compose up", `pct rollback 211 ${snap} --start 1`, `pct delsnapshot 211 ${snap}`].map((s) => c.findIndex((l) => l.includes(s)));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    const s = await status(211);
    expect(s.job).toMatchObject({ kind: "update", status: "rolled-back", resolution: "rolled-back" });
    expect(s.job?.message).toBe(`not healthy after 1s (${atlas.ref} is unhealthy)`);
    expect(s.restore).toBeNull();
    expect(await jobLog(211)).toContain("update failed: not healthy");
  });

  test("a rollback that fails too keeps the restore point", async () => {
    await ctFlag(211, "after_health", "unhealthy\n");
    await flag("fail_rollback");
    expect(ssh("update 211").code).toBe(0);
    const s = await status(211);
    expect(s.job?.status).toBe("rollback-failed");
    expect(s.job?.message).toMatch(/^not healthy after 1s .*; pct rollback failed; restore point kept$/);
    expect(s.restore?.kind).toBe("snapshot");
  });

  test("a failed pull needs no rollback", async () => {
    await ctFlag(211, "pull_fail");
    ssh("update 211");
    expect((await status(211)).job?.status).toBe("error");
    expect((await calls()).some((l) => l.startsWith("pct rollback"))).toBe(false);
  });
});

describe("script recipe", () => {
  const grafana = { id: "kk01", name: "grafana", ref: "grafana/grafana:latest", image: "sha256:k1", health: "healthy" };
  const RUN_GRAFANA = "docker run -d --name grafana grafana/grafana:latest\n";

  beforeEach(async () => {
    await writeConf();
  });

  test("by name: pulls the image, removes the old container and runs the script", async () => {
    const other = { id: "zz01", name: "other", ref: "redis:7", image: "sha256:r1" };
    await ct(208, { containers: [grafana, other], pull: { [grafana.ref]: "sha256:k2" } });
    await Bun.write(join(dirs.work, "run.sh"), RUN_GRAFANA);
    expect(ssh("update 208").code).toBe(0);
    const c = await calls();
    const order = [
      "ct208 docker ps -aq --filter name=^grafana$",
      "ct208 docker pull grafana/grafana:latest",
      "ct208 docker stop kk01",
      "ct208 docker rm -f kk01",
      "ct208 docker run -d --name grafana grafana/grafana:latest",
      "curl -fsS -o /dev/null --max-time 10 http://192.0.2.208",
    ].map((l) => c.indexOf(l));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(c.some((l) => l.includes("zz01"))).toBe(false);
    expect((await status(208)).job?.status).toBe("healthy");
  });

  test("a failing probe fails the update", async () => {
    await writeConf(CONF.replace("[208]\n", "[208]\nhealth_timeout = 1\n"));
    await ct(208, { containers: [grafana], pull: { [grafana.ref]: "sha256:k2" } });
    await Bun.write(join(dirs.work, "run.sh"), RUN_GRAFANA);
    await flag("curl_exit", "22");
    ssh("update 208");
    const s = await status(208);
    expect(s.job?.status).toBe("failed");
    expect(s.job?.message).toContain("probe http://192.0.2.208");
  });

  test("refuses before any change when the script is missing", async () => {
    await ct(208, { containers: [grafana], pull: { [grafana.ref]: "sha256:k2" } });
    const r = ssh("update 208");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain(`no script at ${dirs.work}/run.sh in CT 208`);
    expect((await calls()).some((l) => l.startsWith("pct snapshot"))).toBe(false);
  });

  test("without a name: finds the container by image before the pull, and logs redact the script's secrets", async () => {
    const web = { id: "cf01", name: "heuristic_boyd", ref: "nginx:stable", image: "sha256:c1" };
    await ct(201, { containers: [web], pull: { [web.ref]: "sha256:c2" } });
    await ctFlag(201, "run_echo");
    await Bun.write(
      join(dirs.work, "run.sh"),
      "docker run -d --restart unless-stopped nginx:stable run --token eyJTOPSECRET\n" +
        "echo API_TOKEN=eyJTOPSECRET2 >&2\n",
    );
    expect(ssh("update 201").code).toBe(0);
    const c = await calls();
    const ancestor = c.indexOf("ct201 docker ps -aq --filter ancestor=nginx:stable");
    const pull = c.indexOf("ct201 docker pull nginx:stable");
    expect(ancestor).toBeGreaterThanOrEqual(0);
    expect(ancestor).toBeLessThan(pull);
    expect(c).toContain("ct201 docker rm -f cf01");
    expect((await status(201)).job?.status).toBe("healthy");

    const log = await jobLog(201);
    expect(log).toContain("--token [redacted]");
    expect(log).toContain("API_TOKEN=[redacted]");
    expect(log).not.toContain("TOPSECRET");
    for (const f of readdirSync(dirs.log)) {
      expect(await Bun.file(join(dirs.log, f)).text()).not.toContain("TOPSECRET");
    }
  });
});

describe("inventory, log and housekeeping", () => {
  beforeEach(async () => {
    await writeConf("[207]\nrecipe = compose\n[210]\nrecipe = compose\nquiesce = yes\nmin_free_gib = 4\n[208]\nrecipe = script\nimage = grafana/grafana:latest\nscript = /root/run.sh\n");
  });

  test("inventory prints one JSON line per CT and per container", async () => {
    await ct(207, { containers: [{ ...giteaOld, health: "healthy" }], dfAvailKb: 2048 });
    await ct(210, { containers: [backupOld], config: BIND_CONFIG });
    await ct(208, { containers: [], status: "stopped" });
    const r = ssh("inventory");
    expect(r.code).toBe(0);
    const lines = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines).toEqual([
      {
        type: "ct", ct: 207, recipe: "compose", state: "running", free_bytes: 2048 * 1024,
        min_free_gib: 2, restore_method: "snapshot", quiesce: false,
        restore: null,
      },
      {
        type: "container",
        ct: 207,
        name: "/gitea",
        image: "gitea/gitea:1",
        image_id: "sha256:old",
        state: "running",
        health: "healthy",
        compose_project: "",
        compose_service: "gitea",
        repo_digests: ["repo@sha256:old"],
      },
      {
        type: "ct", ct: 210, recipe: "compose", state: "running", free_bytes: 10485760 * 1024,
        min_free_gib: 4, restore_method: "vzdump", quiesce: true,
        restore: null,
      },
      expect.objectContaining({ type: "container", ct: 210, name: "/backup", health: null }),
      {
        type: "ct", ct: 208, recipe: "script", state: "stopped", free_bytes: null,
        min_free_gib: 2, restore_method: "snapshot", quiesce: false,
        restore: null,
      },
    ]);
    expect(await calls()).not.toContainEqual(expect.stringMatching(/^pct exec 208/));
  });

  // pct takes about half a second to start, so each extra call is felt in Check now.
  test("inventory starts pct once, and once more per running CT", async () => {
    await ct(207, { containers: [giteaOld, { ...giteaOld, id: "aa02", name: "gitea2" }, { ...backupOld, id: "aa03" }] });
    await ct(210, { containers: [backupOld], config: BIND_CONFIG });
    await ct(208, { containers: [], status: "stopped" });
    expect(ssh("inventory").code).toBe(0);
    const made = await calls();
    const pct = made.flatMap((l) => l.match(/^pct \w+( \d+)?/)?.[0] ?? []);
    expect(pct.sort()).toEqual(["pct exec 207", "pct exec 210", "pct list"]);
    expect(made.filter((l) => l.startsWith("ct207 docker")).length).toBe(3);
  });

  test("inventory reads CTs at the same time and prints them in the order of cts.conf", async () => {
    const ids = [206, 201, 205, 202, 204, 203];
    await writeConf(ids.map((id) => `[${id}]\nrecipe = compose\n`).join(""));
    for (const id of ids) await ct(id, { containers: [{ ...giteaOld, name: `app${id}` }] });
    await flag("exec_together", "4");
    const r = ssh("inventory");
    expect(r.code).toBe(0);
    const lines = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.map((l) => [l.type, l.ct, l.name])).toEqual(
      ids.flatMap((id) => [["ct", id, undefined], ["container", id, `/app${id}`]]),
    );
    expect(lines.filter((l) => l.type === "ct").every((l) => l.free_bytes > 0)).toBe(true);
  });

  test("inventory gives each container the digests of its own image", async () => {
    await writeConf("[207]\nrecipe = compose\n");
    const gone = { id: "cc01", name: "gone", ref: "nginx:stable", image: "sha256:gone" };
    await ct(207, { containers: [giteaOld, gone, backupOld, { ...giteaOld, id: "aa02", name: "gitea2" }] });
    await ctFlag(207, "no_image", "sha256:gone\n");
    const containers = ssh("inventory").stdout.trim().split("\n").slice(1).map((l) => JSON.parse(l));
    expect(containers.map((c) => [c.name, c.repo_digests])).toEqual([
      ["/gitea", ["repo@sha256:old"]],
      ["/gone", null],
      ["/backup", ["repo@sha256:g1"]],
      ["/gitea2", ["repo@sha256:old"]],
    ]);
  });

  test("inventory asks for each CT's state when pct list fails or doesn't know it", async () => {
    await ct(207, { containers: [giteaOld] });
    await ct(210, { containers: [backupOld] });
    await ct(208, { containers: [], status: "stopped" });
    await flag("fail_list");
    const r = ssh("inventory");
    expect(r.code).toBe(0);
    const cts = r.stdout.trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.type === "ct");
    expect(cts.map((c) => [c.ct, c.state])).toEqual([[207, "running"], [210, "running"], [208, "stopped"]]);
  });

  test("inventory counts a bind mount that waits for a restart, but not one in a snapshot", async () => {
    const plain = "arch: amd64\nrootfs: local-lvm:vm-1-disk-0,size=8G\n";
    const mount = "mp0: /mnt/data/files,mp=/mnt/files\n";
    const snapshot = `\n[atlas_20261221093000]\narch: amd64\n`;
    await ct(207, { containers: [giteaOld], config: `${plain}\n[pve:pending]\n${mount}${snapshot}` });
    await ct(210, { containers: [backupOld], config: `${plain}${snapshot}${mount}` });
    await ct(208, { containers: [], status: "stopped" });
    const cts = ssh("inventory").stdout.trim().split("\n").map((l) => JSON.parse(l)).filter((l) => l.type === "ct");
    expect(cts.map((c) => [c.ct, c.restore_method])).toEqual([[207, "vzdump"], [210, "snapshot"], [208, "snapshot"]]);
  });

  // Atlas forgets CTs that are missing from the output.
  test("inventory fails as a whole when one CT can't be read, and cleans up", async () => {
    for (const id of [207, 210, 208]) await ct(id, { containers: [giteaOld] });
    expect(ssh("inventory").code).toBe(0);
    expect(readdirSync(dirs.tmp)).toEqual([]);
    await Bun.write(join(dirs.state, "210.restore"), "kind=nonsense\n");
    const r = ssh("inventory");
    expect(r.code).toBe(3);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("bad restore record");
    expect(readdirSync(dirs.tmp)).toEqual([]);
  });

  test("log and status are empty before any job", async () => {
    await ct(207, { containers: [giteaOld] });
    expect(ssh("log 207")).toEqual({ code: 0, stdout: "", stderr: "" });
    expect(await status(207)).toEqual({ ct: 207, job: null, restore: null });
  });

  test("logs older than 30 days are deleted on each run", async () => {
    mkdirSync(dirs.log, { recursive: true });
    const old = join(dirs.log, "207-20250101-000000-update.log");
    const fresh = join(dirs.log, "207-20261219-000000-update.log");
    await Bun.write(old, "old");
    await Bun.write(fresh, "fresh");
    const past = new Date(Date.now() - 40 * 86400 * 1000);
    utimesSync(old, past, past);
    await ct(207, { containers: [giteaOld] });
    ssh("status 207");
    expect(existsSync(old)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });

  test("cts.conf.example parses", async () => {
    await writeConf(await Bun.file(join(import.meta.dir, "cts.conf.example")).text());
    for (const id of [201, 202, 203, 204]) await ct(id, { containers: [], status: "stopped" });
    const r = ssh("inventory");
    expect(r.stderr).toBe("");
    expect(r.code).toBe(0);
    const cts = r.stdout.trim().split("\n").map((l) => JSON.parse(l));
    expect(cts.map((c) => [c.ct, c.recipe])).toEqual([
      [201, "compose"],
      [202, "compose"],
      [203, "script"],
      [204, "compose"],
    ]);
  });

  test("root can run verbs from argv on the host", async () => {
    await ct(207, { containers: [giteaOld] });
    const r = run(["status", "207"]);
    expect(r.code).toBe(0);
    expect(JSON.parse(r.stdout).ct).toBe(207);
  });
});
