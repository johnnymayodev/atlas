// Tests for host/atlas-ctl. They run the real script with bash and put stub
// pct/qm/docker/apt-get/sudo/vzdump/pvesm/zstd/tar/systemd-run/systemctl/flock/curl/df first on PATH
// (host/test/stubs).
// Nothing here touches a real host.
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";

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
    ATLAS_CTL_VZDUMP_CONF: join(root, "vzdump.conf"),
    ATLAS_CTL_VZDUMP_LOCK: join(root, "vzdump.lock"),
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

const lines = (text: string) => text.split("\n").filter(Boolean).sort();

/** The CT's config as the pct stub has it now. */
const configOf = (id: number) => lines(readFileSync(join(stub, `ct${id}`, "config"), "utf8"));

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
    "version 207",
    "version; id",
    "status",
    "job update 207",
    "update\n207",
    "update  207",
    " update 207",
    "shrink",
    "shrink 207",
    "shrink 207 0",
    "shrink 207 016",
    "shrink 207 -16",
    "shrink 207 16G",
    "shrink 207 1.5",
    "shrink 207 10000",
    "shrink 207 16 17",
    "shrink 207 16; id",
    "shrink 207\n16",
    "shrink-plan",
    "shrink-plan 207 16",
    "job shrink 207 16",
    "apt-plan",
    "apt-plan 207 sudo",
    "apt-plan 207 full",
    "apt",
    "apt 207",
    "apt full",
    "apt 207 remove",
    "apt 207 dist-upgrade",
    "apt 207 full sudo sudo",
    "apt 207 full root",
    "apt 207 full; id",
    "apt 207 full -o Foo=bar",
    "apt 207  sudo",
    "apt 0207 full",
    "job apt 207 full",
  ])("rejects SSH command %p without touching the host", async (cmd) => {
    const r = ssh(cmd);
    expect(r.code).toBe(2);
    expect(r.stderr).toContain("usage:");
    expect(await calls()).toEqual([]);
  });

  test("version is the script's checksum, also when cts.conf is broken", async () => {
    await writeConf("[207]\nrecipe = shell\n");
    const r = ssh("version");
    expect([r.code, r.stderr]).toEqual([0, ""]);
    expect(JSON.parse(r.stdout)).toEqual({ sha256: new Bun.CryptoHasher("sha256").update(readFileSync(SCRIPT)).digest("hex") });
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
    const restore = c.indexOf(`pct restore 210 ${archive} --force 1 --storage local-lvm --unprivileged 0`);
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
    expect(c).toContain(`pct restore 210 ${archive} --force 1 --storage local-zfs --unprivileged 0`);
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

  test("vzdump: the CT gets its own config back: unprivileged, bind mounts and devices", async () => {
    const config = `${BIND_CONFIG}dev0: /dev/ttyUSB0,gid=20\nunprivileged: 1\n`;
    await ct(210, { containers: [backupOld], config, pull: { [backupOld.ref]: "sha256:g2" } });
    ssh("update 210");
    ssh("rollback 210");
    expect(configOf(210)).toEqual(lines(config));
    // Proxmox's tools don't work with the umask atlas-ctl uses for its own files.
    const umasks = readFileSync(join(stub, "umask.log"), "utf8");
    for (const cmd of ["vzdump", "pct restore", "pct start"]) expect(umasks).toContain(`0022 ${cmd}\n`);
  });

  test("vzdump: refuses while the CT has a disk that isn't in the backup", async () => {
    const config = `${BIND_CONFIG}mp1: local-lvm:vm-210-disk-1,mp=/srv,size=50G\n`;
    await ct(210, { containers: [backupOld], config, pull: { [backupOld.ref]: "sha256:g2" } });
    ssh("update 210");
    expect(await jobLog(210)).toContain("warning: mp1 won't be in it");
    const r = ssh("rollback 210");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("has disks that the backup doesn't (mp1)");
    expect((await calls()).some((l) => l.startsWith("pct restore") || l.startsWith("pct stop"))).toBe(false);
    expect((await status(210)).restore?.kind).toBe("vzdump");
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

describe("shrink", () => {
  const GIB_KB = 1024 * 1024;
  const DEV = "/dev/ttyUSB0,gid=20";
  const CONFIG = [
    "arch: amd64",
    `dev0: ${DEV}`,
    "features: nesting=1",
    "hostname: files",
    "mp0: /mnt/data/files,mp=/mnt/files",
    "mp1: /mnt/data/media,mp=/mnt/media,ro=1",
    "net0: name=eth0,bridge=vmbr0,hwaddr=BC:24:11:00:00:01,ip=dhcp",
    "rootfs: local-lvm:vm-204-disk-0,mountoptions=noatime;discard,size=32G",
    "unprivileged: 1",
    "lxc.idmap: u 0 100000 65536",
    "",
  ].join("\n");
  /** The same CT on its new disk. */
  const SMALLER = CONFIG.replace("vm-204-disk-0", "vm-204-disk-1").replace("size=32G", "size=16G");

  // CT 204 isn't in cts.conf and has no Docker. 4 of its 32 GiB are in use.
  beforeEach(async () => {
    await writeConf();
    await ct(204, { containers: [], config: CONFIG, status: "running" });
    await ctFlag(204, "df_used_kb", String(4 * GIB_KB));
  });

  const plan = (id = 204) => {
    const r = ssh(`shrink-plan ${id}`);
    expect(r.stderr).toBe("");
    return JSON.parse(r.stdout);
  };
  const dumps = () => readdirSync(dirs.dump).filter((f) => f.endsWith(".zst"));
  const changing = async () => (await calls()).filter((l) => /^(pct (?!status|config|exec|df|listsnapshot)|vzdump|zstd)/.test(l));

  test("the plan says how small it can get and what it needs, and changes nothing", async () => {
    expect(plan()).toEqual({
      ct: 204,
      state: "running",
      size_bytes: 32 * 1024 ** 3,
      used_bytes: 4 * 1024 ** 3,
      min_gib: 6, // 4 * 1.25, and 1 more
      max_gib: 31,
      storage: "local-lvm",
      archive_storage: "local",
      archive_free_bytes: 80 * 1024 ** 3,
      archive_need_bytes: Math.floor(4 * GIB_KB * 1.2) * 1024,
      bind_mounts: ["/mnt/files", "/mnt/media"],
      blocked: null,
    });
    expect(await changing()).toEqual([]);
  });

  test("shut down, back up, check, restore smaller, add the bind mounts, start", async () => {
    const r = ssh("shrink 204 16");
    expect(r.stderr).toBe("");
    expect(JSON.parse(r.stdout)).toEqual({ ct: 204, job: "shrink", unit: "atlas-shrink-204" });
    const archive = join(dirs.dump, dumps()[0]!);
    expect(await changing()).toEqual([
      "pct shutdown 204 --timeout 180",
      `vzdump 204 --mode stop --compress zstd --stdexcludes 0 --remove 0 --lockwait 1 --tmpdir /var/tmp --dumpdir ${dirs.dump}`,
      `zstd -q -t -- ${archive}`,
      `pct restore 204 ${archive} --rootfs local-lvm:16,mountoptions=noatime;discard --unprivileged 1 --dev0 ${DEV} --force 1`,
      "pct set 204 --mp0 /mnt/data/files,mp=/mnt/files --mp1 /mnt/data/media,mp=/mnt/media,ro=1",
      "pct start 204",
    ]);
    expect(configOf(204)).toEqual(lines(SMALLER));
    const s = await status(204);
    expect(s.job).toMatchObject({ kind: "shrink", status: "healthy", message: "32 GiB to 16 GiB; keep or roll back", resolution: null });
    expect(s.restore).toMatchObject({ kind: "vzdump", name: dumps()[0] });
    // Only root can read the backup, but Proxmox made it with the usual umask.
    expect(statSync(archive).mode & 0o777).toBe(0o600);
    const umasks = readFileSync(join(stub, "umask.log"), "utf8");
    for (const cmd of ["vzdump", "pct restore", "pct set", "pct start"]) expect(umasks).toContain(`0022 ${cmd}\n`);
  });

  test("a privileged CT stays privileged, and one without extras gets none", async () => {
    await ctFlag(204, "config", "arch: amd64\nrootfs: local-zfs:subvol-204-disk-0,size=32G\n");
    ssh("shrink 204 16");
    const c = await calls();
    expect(c.find((l) => l.startsWith("pct restore"))).toEndWith("--rootfs local-zfs:16 --unprivileged 0 --force 1");
    expect(c.some((l) => l.startsWith("pct set"))).toBe(false);
    expect((await status(204)).job?.status).toBe("healthy");
  });

  test("roll back: the original size and the same config again", async () => {
    ssh("shrink 204 16");
    const archive = join(dirs.dump, dumps()[0]!);
    expect(ssh("rollback 204").code).toBe(0);
    expect(await calls()).toContain(`pct restore 204 ${archive} --force 1 --storage local-lvm --unprivileged 1`);
    expect(configOf(204)).toEqual(lines(CONFIG));
    const s = await status(204);
    expect(s.job).toMatchObject({ kind: "rollback", status: "rolled-back" });
    expect(s.restore).toBeNull();
    expect(readdirSync(dirs.dump)).toEqual([]);
    expect((await calls()).at(-1)).not.toContain("stop");
    expect(readFileSync(join(stub, "ct204", "status"), "utf8")).toBe("running\n");
  });

  test("keep: deletes the backup, and the CT drops out of the inventory", async () => {
    ssh("shrink 204 16");
    const others = () => ssh("inventory").stdout.split("\n").filter((l) => l.includes('"type":"other"')).map((l) => JSON.parse(l));
    expect(others()).toEqual([{ type: "other", ct: 204, state: "running", restore: expect.objectContaining({ kind: "vzdump" }) }]);
    expect(ssh("finalize 204").code).toBe(0);
    expect(readdirSync(dirs.dump)).toEqual([]);
    expect((await status(204)).job?.resolution).toBe("kept");
    expect(others()).toEqual([]);
  });

  test("a stopped CT stays stopped, also after a roll back", async () => {
    await ctFlag(204, "status", "stopped\n");
    await ctFlag(204, "pct_df_used", "4.0G");
    expect(plan()).toMatchObject({ state: "stopped", min_gib: 7, blocked: null }); // rounded up
    ssh("shrink 204 16");
    expect((await status(204)).job).toMatchObject({ status: "healthy", message: "32 GiB to 16 GiB, still stopped; keep or roll back" });
    ssh("rollback 204");
    expect((await status(204)).job?.status).toBe("rolled-back");
    expect((await calls()).some((l) => /^pct (start|stop|shutdown)/.test(l))).toBe(false);
  });

  test("a Docker CT in cts.conf has to get healthy; if not, it waits for a decision", async () => {
    const config = BIND_CONFIG.replace("size=8G", "size=32G");
    const gitea = { ...giteaOld, health: "healthy" };
    await ct(207, { containers: [gitea], config, status: "running" });
    ssh("shrink 207 16");
    expect((await status(207)).job?.status).toBe("healthy");
    expect(await jobLog(207)).toContain("all containers running and healthy");
    ssh("finalize 207");

    await ct(207, { containers: [{ ...gitea, health: "unhealthy" }], config, status: "running" });
    ssh("shrink 207 16");
    const s = await status(207);
    expect(s.job?.status).toBe("failed");
    expect(s.job?.message).toContain("not healthy after 1s (gitea/gitea:1 is unhealthy); restore point kept");
    expect(s.restore?.kind).toBe("vzdump");
  });

  describe("refuses, and changes nothing", () => {
    const disk = (size: string) => CONFIG.replace("size=32G", `size=${size}`);
    test.each([
      ["a second disk", { config: `${CONFIG}mp2: local-lvm:vm-204-disk-3,mp=/srv,size=9G\n` }, "has a second disk (mp2)"],
      ["a second disk that is in backups", { config: `${CONFIG}mp2: local-lvm:vm-204-disk-3,mp=/srv,backup=1,size=9G\n` }, "has a second disk (mp2)"],
      ["an unused disk", { config: `${CONFIG}unused0: local-lvm:vm-204-disk-3\n` }, "has an unused disk (unused0)"],
      ["a snapshot", { snapshots: "`-> before                     2026-12-01 10:00:00     no-description\n" }, "has snapshots"],
      ["protection", { config: `${CONFIG}protection: 1\n` }, "is protected"],
      ["a template", { config: `${CONFIG}template: 1\n` }, "is a template"],
      ["a lock", { config: `${CONFIG}lock: backup\n` }, "is locked in Proxmox (backup)"],
      ["changes that wait for a restart", { config_current: CONFIG.replace("nesting=1", "nesting=0") }, "wait for a restart"],
      ["no size", { config: CONFIG.replace(",size=32G", "") }, "cannot tell the size"],
      ["too much in use", { config: disk("6G") }, "uses 4 GiB and needs a disk of at least 6 GiB; it has 6 GiB"],
      ["a disk that is as small as it gets", { config: disk("4G"), df_used_kb: "1000" }, "needs a disk of at least 4 GiB"],
      ["an unknown state", { status: "mounted\n" }, "is mounted"],
      ["an unreadable disk", { df_used_kb: "-" }, "cannot read how full"],
    ] as [string, Record<string, string>, string][])("%s", async (_name, files, reason) => {
      for (const [name, text] of Object.entries(files)) await ctFlag(204, name, text);
      expect(plan().blocked).toContain(reason);
      const r = ssh("shrink 204 5");
      expect(r.code).toBe(1);
      expect(r.stderr).toContain(reason);
      expect(await changing()).toEqual([]);
    });

    test.each([
      ["no space for the backup", "host_avail_kb", String(4 * GIB_KB), "the backup can need 4.8 GiB, and local has 4 GiB free"],
      ["a full thin pool", "pvesm", "lvmthin active 500000", "local-lvm has only 0.5 GiB free"],
      ["plain LVM without space for a second disk", "pvesm", `lvm active ${5 * GIB_KB}`, "the new disk needs 6 GiB next to the old one"],
      ["a storage that is away", "pvesm", "nfs inactive 0", "cannot read how much is free on storage local-lvm"],
    ])("%s", async (_name, file, text, reason) => {
      await flag(file, text);
      expect(plan().blocked).toContain(reason);
      expect(ssh("shrink 204 16").code).toBe(1);
      expect(await changing()).toEqual([]);
    });

    test("a backup of the host is running, or leaves files out", async () => {
      await Bun.write(join(root, "vzdump.lock"), "");
      expect(plan().blocked).toBeNull();
      await flag("vzdump_held");
      expect(plan().blocked).toContain("a backup is running");
      await Bun.write(join(root, "vzdump.conf"), "#exclude-path: /a\nexclude-path: /srv/cache\n");
      expect(plan().blocked).toContain("has exclude-path");
    });

    test.each([5, 32, 33, 9999])("%i GiB, which is out of bounds", async (gib) => {
      const r = ssh(`shrink 204 ${gib}`);
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("the new size has to be from 6 to 31 GiB");
      expect(await changing()).toEqual([]);
    });

    test("plain LVM only offers what fits next to the old disk", async () => {
      await flag("pvesm", `lvm active ${20 * GIB_KB}`);
      expect(plan()).toMatchObject({ min_gib: 6, max_gib: 20, blocked: null });
      expect(ssh("shrink 204 21").stderr).toContain("from 6 to 20 GiB");
    });

    test("many small files need a larger disk, except on ZFS", async () => {
      await ctFlag(204, "df_inodes", String(8 * 65536));
      expect(plan().min_gib).toBe(10);
      await flag("pvesm", "zfspool active 104857600");
      expect(plan().min_gib).toBe(6);
    });

    test("Atlas's own CT, which has auto_rollback in cts.conf", async () => {
      await writeConf("[211]\nrecipe = compose\ndir = WORK\nauto_rollback = yes\n");
      await ct(211, { containers: [], config: CONFIG, status: "running" });
      const r = ssh("shrink 211 16");
      expect(r.code).toBe(1);
      expect(r.stderr).toContain("Atlas's own CT");
      expect(plan(211).blocked).toContain("Atlas's own CT");
      expect(await changing()).toEqual([]);
    });

    test("an open restore point, a running job and a CT that isn't there", async () => {
      ssh("shrink 204 16");
      expect(ssh("shrink 204 8").stderr).toContain("has an open restore point");
      expect(plan().blocked).toContain("has an open restore point");
      await flag("lock_held");
      expect(ssh("shrink 204 8").stderr).toContain("already running");
      expect(ssh("shrink-plan 204").stderr).toContain("already running");
      rmSync(join(stub, "lock_held"));
      await ctFlag(205, "gone");
      expect(ssh("shrink 205 8")).toMatchObject({ code: 1, stderr: "atlas-ctl: cannot read the config of CT 205\n" });
      expect(ssh("shrink-plan 205").code).toBe(1);
    });
  });

  describe("stops before the old disk is deleted, and starts the CT again", () => {
    test.each([
      ["the CT doesn't shut down", () => flag("fail_shutdown"), "CT 204 didn't shut down within 180s"],
      ["the backup fails", () => flag("fail_vzdump"), "the backup failed"],
      ["the backup is damaged", () => flag("fail_zstd"), "the backup is damaged"],
      ["someone changes the config", () => flag("config_after_vzdump", CONFIG.replace("files", "other")), "changed during the backup"],
      ["pct restore can't make the new disk", () => flag("fail_restore"), "pct restore failed"],
    ])("%s", async (_name, setup, reason) => {
      await setup();
      expect(ssh("shrink 204 16").code).toBe(0);
      const s = await status(204);
      expect(s.job?.status).toBe("error");
      expect(s.job?.message).toContain(reason);
      expect(s.job?.message).toEndWith("; the disk wasn't changed");
      expect(s.restore).toBeNull();
      expect(readdirSync(dirs.dump)).toEqual([]);
      expect(configOf(204).find((l) => l.startsWith("rootfs"))).toContain("vm-204-disk-0");
      expect(readFileSync(join(stub, "ct204", "status"), "utf8")).toBe("running\n");
    });

    test("the CT doesn't start again either, and the message says so", async () => {
      await flag("fail_zstd");
      await flag("fail_start");
      ssh("shrink 204 16");
      expect((await status(204)).job?.message).toBe("the backup is damaged; the disk wasn't changed, but CT 204 didn't start again");
    });

    test("files are counted in the backup when the CT couldn't say", async () => {
      await ctFlag(204, "status", "stopped\n");
      await flag("archive_files", String(20 * 65536));
      ssh("shrink 204 16");
      expect((await status(204)).job).toMatchObject({
        status: "error",
        message: "CT 204 has 1310720 files, which need a disk of at least 25 GiB; the disk wasn't changed",
      });
      expect(readdirSync(dirs.dump)).toEqual([]);
    });
  });

  describe("something goes wrong after the old disk is deleted", () => {
    test("it restores the original size by itself", async () => {
      await flag("restore_late_fails", "1");
      ssh("shrink 204 16");
      const s = await status(204);
      expect(s.job).toMatchObject({ kind: "shrink", status: "rolled-back", message: "pct restore failed", resolution: "rolled-back" });
      expect(s.restore).toBeNull();
      expect(configOf(204)).toEqual(lines(CONFIG));
      expect(readFileSync(join(stub, "ct204", "status"), "utf8")).toBe("running\n");
    });

    test.each([
      ["dev0", "dev0 is missing or different"],
      ["lxc.idmap", "lxc.idmap is missing or different"],
      ["unprivileged", "the new config has unprivileged = 0 instead of 1"],
    ])("a config that came back without %s is never started", async (key, reason) => {
      await flag("restore_drops", key);
      ssh("shrink 204 16");
      const s = await status(204);
      expect(s.job?.status).toBe("rolled-back");
      expect(s.job?.message).toBe(reason.includes("instead") ? reason : `${reason} in the new config`);
      const c = await calls();
      const restores = c.flatMap((l, i) => (l.startsWith("pct restore") ? [i] : []));
      expect(restores).toHaveLength(2);
      expect(c.indexOf("pct start 204")).toBeGreaterThan(restores[1]!);
    });

    test("bind mounts that can't be added again", async () => {
      await flag("fail_set");
      ssh("shrink 204 16");
      expect((await status(204)).job).toMatchObject({ status: "rolled-back", message: "the bind mounts couldn't be added again" });
      expect(configOf(204)).toEqual(lines(CONFIG));
    });

    test("the way back fails too: the backup is the only copy, so Keep is refused and Roll back works", async () => {
      await flag("restore_late_fails", "2");
      ssh("shrink 204 16");
      const s = await status(204);
      expect(s.job).toMatchObject({ status: "rollback-failed", message: "pct restore failed; pct restore failed; CT left stopped, archive kept" });
      expect(s.restore?.kind).toBe("vzdump");
      expect(ssh("inventory").stdout).toContain('{"type":"other","ct":204,"state":"unknown"');
      const keep = ssh("finalize 204");
      expect(keep.code).toBe(1);
      expect(keep.stderr).toContain("the backup is the only copy of it");
      expect(dumps()).toHaveLength(1);

      expect(ssh("rollback 204").code).toBe(0);
      expect((await status(204)).job?.status).toBe("rolled-back");
      expect(configOf(204)).toEqual(lines(CONFIG));
    });

    test("the host went down halfway: Roll back gets past the lock Proxmox left", async () => {
      ssh("shrink 204 16");
      await ctFlag(204, "config", "lock: create\n");
      await ctFlag(204, "status", "stopped\n");
      expect(ssh("finalize 204").code).toBe(1);
      ssh("rollback 204");
      expect(await calls()).toContain("pct unlock 204");
      expect((await status(204)).job?.status).toBe("rolled-back");
      expect(configOf(204)).toEqual(lines(CONFIG));
    });

    test("the CT doesn't start: it waits for Keep or Roll back", async () => {
      await flag("fail_start");
      ssh("shrink 204 16");
      const s = await status(204);
      expect(s.job).toMatchObject({ status: "failed", message: "CT 204 didn't start; restore point kept" });
      expect(s.restore?.kind).toBe("vzdump");
    });
  });

  test("a CT that isn't in cts.conf still can't be updated, or rolled back without a restore point", async () => {
    expect(ssh("update 204").code).toBe(2);
    for (const verb of ["rollback", "finalize"]) expect(ssh(`${verb} 204`)).toMatchObject({ code: 1, stderr: "atlas-ctl: CT 204 has no open restore point\n" });
    expect(await status(204)).toEqual({ ct: 204, job: null, restore: null });
    expect(await changing()).toEqual([]);
  });
});

describe("apt", () => {
  // Another guest than any in cts.conf, and one of each kind.
  const guests = [
    { what: "a CT", id: 300, name: "CT 300", dir: "ct300" },
    { what: "a VM", id: 301, name: "VM 301", dir: "vm301" },
  ];

  /** Files of the stub guest: pending = 3 packages to upgrade, and so on. */
  async function guest(g: { id: number; dir: string }, files: Record<string, string> = {}) {
    mkdirSync(join(stub, g.dir), { recursive: true });
    if (g.dir.startsWith("vm")) await ctFlag(g.id, "gone");
    for (const [name, value] of Object.entries(files)) await flag(join(g.dir, name), value);
  }

  /** apt-get as it ran in the guest, without the simulations that count. */
  const aptCalls = async () => (await calls()).filter((l) => /^(ct|vm)\d+ (sudo$|apt-get (?!-s ))/.test(l));

  const UPDATE = "apt-get -q update [noninteractive]";
  const UPGRADE =
    "apt-get -q -y -o DPkg::Lock::Timeout=300 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold --with-new-pkgs upgrade [noninteractive]";

  beforeEach(async () => {
    await writeConf();
  });

  describe.each(guests)("in $what", (g) => {
    test("full: gets the lists, upgrades, and says what it did", async () => {
      await guest(g, { pending: "0", pending_after_update: "12", reboot_after_upgrade: "" });
      const r = ssh(`apt ${g.id} full`);
      expect([r.code, r.stderr]).toEqual([0, ""]);
      expect(JSON.parse(r.stdout)).toEqual({ ct: g.id, job: "apt", unit: `atlas-apt-${g.id}` });
      const s = await status(g.id);
      expect(s.job).toMatchObject({ kind: "apt", status: "upgraded", message: `12 packages upgraded; ${g.name} needs a reboot` });
      expect(s.restore).toBeNull();
      expect(await aptCalls()).toEqual([`${g.dir} ${UPDATE}`, `${g.dir} ${UPGRADE}`]);

      const log = await jobLog(g.id);
      const at = [`apt update and upgrade in ${g.id}\n`, "updating the package lists", "Get:1 http://deb", "upgrading 12 packages", "Setting up pkg0", "result: upgraded"].map(
        (t) => log.indexOf(t),
      );
      expect(at.every((n) => n >= 0)).toBe(true);
      expect([...at].sort((a, b) => a - b)).toEqual(at);
      // What apt prints arrives as it is, apart from secrets.
      expect(log).toContain('a "quoted" \\ line, and API_TOKEN=');
      expect(log).not.toContain("supersecret");
      // No restore point, and the power isn't touched.
      const c = await calls();
      expect(c.filter((l) => /^(vzdump|pct (snapshot|stop|start|shutdown|set|restore)|qm (set|stop|start|shutdown|snapshot))/.test(l))).toEqual([]);
      expect(readdirSync(dirs.tmp)).toEqual([]);
    });

    test("update alone only gets the lists, and says what there is", async () => {
      await guest(g, { pending: "0", pending_after_update: "1" });
      expect(ssh(`apt ${g.id} update`).code).toBe(0);
      expect((await status(g.id)).job).toMatchObject({ status: "listed", message: "package lists updated, 1 package can be upgraded" });
      expect(await aptCalls()).toEqual([`${g.dir} ${UPDATE}`]);

      await guest(g, { pending_after_update: "0" });
      expect(ssh(`apt ${g.id} update`).code).toBe(0);
      expect((await status(g.id)).job).toMatchObject({ status: "listed", message: "package lists updated, nothing to upgrade" });
    });

    test("upgrade alone doesn't get the lists", async () => {
      await guest(g, { pending: "3" });
      expect(ssh(`apt ${g.id} upgrade`).code).toBe(0);
      expect((await status(g.id)).job).toMatchObject({ status: "upgraded", message: "3 packages upgraded" });
      expect(await aptCalls()).toEqual([`${g.dir} ${UPGRADE}`]);

      // Nothing is left to do now.
      expect(ssh(`apt ${g.id} upgrade`).code).toBe(0);
      expect((await status(g.id)).job).toMatchObject({ status: "up-to-date", message: "no packages to upgrade" });
      expect(await aptCalls()).toHaveLength(1);
    });

    test("with sudo, everything that changes something goes through it", async () => {
      await guest(g, { pending: "2" });
      expect(ssh(`apt ${g.id} full sudo`).code).toBe(0);
      expect((await status(g.id)).job).toMatchObject({ status: "upgraded", message: "2 packages upgraded" });
      expect(await jobLog(g.id)).toContain(`apt update and upgrade in ${g.id} with sudo`);
      const c = await aptCalls();
      expect(c.filter((l) => l.includes("apt-get"))).toEqual([`${g.dir} ${UPDATE}`, `${g.dir} ${UPGRADE}`]);
      expect(c[c.indexOf(`${g.dir} ${UPDATE}`) - 1]).toBe(`${g.dir} sudo`);
      // Without the option, sudo isn't used.
      expect(ssh(`apt ${g.id} update`).code).toBe(0);
      expect((await aptCalls()).slice(c.length)).toEqual([`${g.dir} ${UPDATE}`]);
    });

    test.each([
      ["sudo works", {}, true],
      ["it has no sudo", { without: "sudo" }, false],
      ["sudo asks for a password", { no_sudo: "" }, false],
    ])("the plan says whether sudo can be used: %s", async (_what, files, sudo) => {
      await guest(g, { pending: "2", ...files });
      const r = ssh(`apt-plan ${g.id}`);
      expect([r.code, r.stderr]).toEqual([0, ""]);
      expect(JSON.parse(r.stdout)).toEqual({ ct: g.id, sudo });
      // It only looks.
      expect((await aptCalls()).filter((l) => l.includes("apt-get"))).toEqual([]);
      expect((await status(g.id)).job).toBeNull();
    });

    test.each([
      ["it isn't running", { status: "stopped" }, `${g.name} is stopped, not running`],
      ["it has no apt", { without: "apt-get" }, `${g.name} has no apt`],
      ["another job runs", { "../lock_held": "" }, `a job is already running for ${g.id}`],
    ])("the plan is refused like apt when %s", async (_what, files, message) => {
      await guest(g, files);
      const r = ssh(`apt-plan ${g.id}`);
      expect([r.code, r.stdout]).toEqual([1, ""]);
      expect(r.stderr).toContain(message);
    });

    test("a failing apt update stops before the upgrade", async () => {
      await guest(g, { pending: "2", fail_apt_update: "" });
      expect(ssh(`apt ${g.id} full`).code).toBe(0);
      expect((await status(g.id)).job).toMatchObject({ status: "error", message: "apt update failed" });
      expect(await aptCalls()).toEqual([`${g.dir} ${UPDATE}`]);
      expect(await jobLog(g.id)).toContain("The repository is not signed");
    });

    test("a failing apt upgrade says so", async () => {
      await guest(g, { pending: "2", fail_apt_upgrade: "" });
      expect(ssh(`apt ${g.id} full`).code).toBe(0);
      expect((await status(g.id)).job).toMatchObject({ status: "failed", message: "apt upgrade failed" });
      expect(await jobLog(g.id)).toContain("returned an error code (1)");
    });

    test.each([
      ["update", "0", "error", "some package lists could not be downloaded"],
      ["full", "0", "error", "some package lists could not be downloaded, and the others have nothing new"],
      ["full", "4", "upgraded", "4 packages upgraded; some package lists could not be downloaded"],
    ])("%s with %s packages to upgrade says when lists couldn't be downloaded", async (mode, pending, result, message) => {
      await guest(g, { pending, apt_partial: "" });
      expect(ssh(`apt ${g.id} ${mode}`).code).toBe(0);
      expect((await status(g.id)).job).toMatchObject({ status: result, message });
    });

    test("upgrades when it can't tell how many packages there are", async () => {
      await guest(g, { pending: "?" });
      expect(ssh(`apt ${g.id} upgrade`).code).toBe(0);
      expect((await status(g.id)).job).toMatchObject({ status: "upgraded", message: "packages upgraded" });
    });

    test.each([
      ["it isn't running", { status: "stopped" }, "full", `${g.name} is stopped, not running`],
      ["it has no apt", { without: "apt-get" }, "full", `${g.name} has no apt`],
      ["sudo asks for a password", { no_sudo: "" }, "full sudo", `sudo isn't installed in ${g.name}, or it asks for a password`],
      ["it has no sudo", { without: "sudo" }, "update sudo", `sudo isn't installed in ${g.name}`],
    ])("refuses when %s", async (_what, files, options, message) => {
      await guest(g, { pending: "2", ...files });
      const r = ssh(`apt ${g.id} ${options}`);
      expect(r.code).toBe(1);
      expect(r.stderr).toContain(message);
      expect((await aptCalls()).filter((l) => l.includes("apt-get"))).toEqual([]);
      expect((await status(g.id)).job).toBeNull();
    });

    test("refuses while another job runs", async () => {
      await guest(g, { pending: "2" });
      await flag("lock_held");
      const r = ssh(`apt ${g.id} full`);
      expect(r.code).toBe(1);
      expect(r.stderr).toContain(`a job is already running for ${g.id}`);
      expect(await aptCalls()).toEqual([]);
    });
  });

  test("a CT with an open restore point has to be decided first", async () => {
    await ct(207, { containers: [giteaOld], pull: { [giteaOld.ref]: "sha256:new" } });
    expect(ssh("update 207").code).toBe(0);
    const r = ssh("apt 207 full");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("CT 207 has an open restore point: keep or roll back first");
    expect(await aptCalls()).toEqual([]);
  });

  test("refuses an ID that is neither a CT nor a VM", async () => {
    await ct(300, { containers: [] });
    await ctFlag(300, "gone");
    const r = ssh("apt 300 full");
    expect(r.code).toBe(1);
    expect(r.stderr).toContain("there is no CT or VM 300 on this host");
  });

  describe("only in a VM", () => {
    const vm = guests[1]!;

    test.each([
      ["the guest agent doesn't answer", { no_agent: "" }, "the guest agent of VM 301 doesn't answer"],
      ["it has no systemd", { without: "systemd-run" }, "VM 301 has no systemd"],
      ["apt still runs from an earlier job", { active: "" }, "apt still runs in VM 301 from an earlier job"],
    ])("refuses when %s", async (_what, files, message) => {
      await guest(vm, files);
      const r = ssh("apt 301 full");
      expect(r.code).toBe(1);
      expect(r.stderr).toContain(message);
      expect(await aptCalls()).toEqual([]);
    });

    test("waits for the guest agent when apt restarts it", async () => {
      await guest(vm, { pending: "2", agent_away: "3" });
      expect(ssh("apt 301 upgrade").code).toBe(0);
      expect((await status(301)).job).toMatchObject({ status: "upgraded", message: "2 packages upgraded" });
      expect((await jobLog(301)).match(/Setting up pkg0/g)).toHaveLength(1);
    });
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

  // A shrink works on CTs that aren't in cts.conf too, so their restore points count as well.
  test("inventory adds an unlisted CT with a restore point without an extra pct call, or fails as a whole", async () => {
    for (const id of [207, 210]) await ct(id, { containers: [giteaOld] });
    await ct(208, { containers: [], status: "stopped" });
    await ct(204, { containers: [], status: "stopped" });
    expect(ssh("inventory").stdout).not.toContain("204");
    const archive = join(dirs.dump, "vzdump-lxc-204-2026_12_21-09_30_00.tar.zst");
    const record = `kind=vzdump\nref=${archive}\ncreated=1800000000\nstorage=local-lvm\nunprivileged=1\n`;
    await Bun.write(join(dirs.state, "204.restore"), record);
    await Bun.write(join(stub, "calls.log"), "");
    const lines = ssh("inventory").stdout.trim().split("\n").map((l) => JSON.parse(l));
    expect(lines.at(-1)).toEqual({
      type: "other", ct: 204, state: "stopped",
      restore: { kind: "vzdump", name: basename(archive), created: 1800000000 },
    });
    expect((await calls()).filter((l) => l.startsWith("pct")).every((l) => /^pct (list|exec (207|210) )/.test(`${l} `))).toBe(true);
    await Bun.write(join(dirs.state, "204.restore"), "kind=nonsense\n");
    const r = ssh("inventory");
    expect([r.code, r.stdout]).toEqual([3, ""]);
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
