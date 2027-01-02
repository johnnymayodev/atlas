import { beforeAll, describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { createApp } from "./app";
import { AtlasCtlError, type AtlasCtl, type CtStatus, parseInventory } from "./atlas-ctl";
import { hashPassword, SESSION_COOKIE } from "./auth";
import { loadConfig } from "./config";
import { openDb } from "./db/client";
import { events, managedCts } from "./db/schema";
import { createOps, NotConfiguredError, type Services } from "./ops";
import { ATLAS_CTL_PATH } from "./pairing";
import { checkPowerGuard, type ProxmoxClient, ProxmoxError, type TaskStatus, type VmSummary } from "./proxmox";
import type { Overview, ShrinkPlan, VmFilesystem } from "./api-types";
import type { CheckResult, RegistryClient } from "./registry";

const PASSWORD = "correct horse battery";
let HASH: string;
beforeAll(async () => {
  HASH = await hashPassword(PASSWORD);
});

const ORIGIN = "http://localhost";
const IP = { requestIP: () => ({ address: "192.0.2.50" }) };
const GITEA_OLD = "sha256:87a67ee09d3ae0d1df5fda5dcda3e2a1f9236a45b0a59025d6e00e46adc43bef";
const GITEA_NEW = "sha256:1111111111111111111111111111111111111111111111111111111111111111";

const inventoryLines = (giteaId: string, restore207: string | null = null, other: string[] = []) =>
  [
    `{"type":"ct","ct":207,"recipe":"compose","state":"running","free_bytes":2147483648,"min_free_gib":2,"restore_method":"snapshot","quiesce":false,"restore":${restore207 ?? "null"}}`,
    `{"type":"container","ct":207,"name":"/gitea","image":"gitea/gitea:1","image_id":"${giteaId}","state":"running","health":"healthy","compose_project":"root","compose_service":"gitea","repo_digests":["gitea/gitea@${giteaId}"]}`,
    '{"type":"ct","ct":201,"recipe":"script","state":"running","free_bytes":4294967296,"restore":null}',
    '{"type":"container","ct":201,"name":"/grafana","image":"grafana/grafana:latest","image_id":"sha256:55c7","state":"running","health":null,"compose_project":"","compose_service":"","repo_digests":["grafana/grafana@sha256:55c7"]}',
    '{"type":"container","ct":201,"name":"/valkey","image":"valkey/valkey:9@sha256:4186","image_id":"sha256:4186","state":"running","health":null,"compose_project":"","compose_service":"","repo_digests":null}',
    ...other,
  ].join("\n");

const power = { selfCt: 211, criticalCts: [201] };

const PLAN: ShrinkPlan = {
  size: 32 * 1024 ** 3,
  used: 11 * 1024 ** 3,
  minGib: 15,
  maxGib: 31,
  storage: "local-lvm",
  archive: { storage: "local", free: 60 * 1024 ** 3, need: 13 * 1024 ** 3 },
  bindMounts: ["/mnt/files"],
  blocked: null,
};

const CTL_SHA = new Bun.CryptoHasher("sha256").update(readFileSync(ATLAS_CTL_PATH)).digest("hex");

function fakes() {
  const calls: string[] = [];
  const state = {
    giteaId: GITEA_OLD,
    restore207: null as string | null,
    status207: { ct: 207, job: null, restore: null } as CtStatus,
    status301: { ct: 301, job: null, restore: null } as CtStatus,
    /** CT 204 isn't in cts.conf. */
    status204: { ct: 204, job: null, restore: null } as CtStatus,
    other: [] as string[],
    refuse: null as AtlasCtlError | null,
    /** What the host says its atlas-ctl is. */
    version: async (): Promise<string | null> => CTL_SHA,
    remote: { "gitea/gitea:1": GITEA_NEW, "grafana/grafana:latest": "sha256:55c7" } as Record<string, string>,
    proxmoxDown: false,
    full: {} as Record<number, { disk?: number; status?: string; uptime?: number }>,
    vms: [] as VmSummary[],
    vmsDown: false,
    /** What each VM's guest agent does. */
    agents: {} as Record<number, () => Promise<VmFilesystem[]>>,
    pool: { used: 1, total: 4 },
    storages: [{ name: "local", guests: false }, { name: "local-lvm", guests: true }],
    privileges: ["VM.Audit", "VM.PowerMgmt", "Sys.Audit", "Datastore.Audit"],
    /** A mistake in cts.conf. */
    conf: null as AtlasCtlError | null,
  };
  const atlasCtl: AtlasCtl = {
    version: () => state.version(),
    inventory: async () => {
      calls.push("inventory");
      if (state.conf) throw state.conf;
      return parseInventory(inventoryLines(state.giteaId, state.restore207, state.other));
    },
    update: async (id) => {
      calls.push(`update ${id}`);
      if (state.refuse) throw state.refuse;
      return { ct: id, job: "update", unit: `atlas-update-${id}` };
    },
    shrinkPlan: async (id) => {
      calls.push(`shrink-plan ${id}`);
      return PLAN;
    },
    shrink: async (id, gib) => {
      calls.push(`shrink ${id} ${gib}`);
      if (state.refuse) throw state.refuse;
      return { ct: id, job: "shrink", unit: `atlas-shrink-${id}` };
    },
    aptPlan: async (id) => {
      calls.push(`apt-plan ${id}`);
      if (state.refuse) throw state.refuse;
      return { sudo: id === 301 };
    },
    apt: async (id, mode, sudo) => {
      calls.push(`apt ${id} ${mode}${sudo ? " sudo" : ""}`);
      if (state.refuse) throw state.refuse;
      return { ct: id, job: "apt", unit: `atlas-apt-${id}` };
    },
    rollback: async (id) => {
      calls.push(`rollback ${id}`);
      return { ct: id, job: "rollback", unit: `atlas-rollback-${id}` };
    },
    status: async (id) => {
      calls.push(`status ${id}`);
      return id === 207 ? state.status207 : id === 204 ? state.status204 : id === 301 ? state.status301 : { ct: id, job: null, restore: null };
    },
    log: async (id) => {
      calls.push(`log ${id}`);
      return "== preflight\nok\n";
    },
    finalize: async (id) => {
      calls.push(`finalize ${id}`);
    },
  };
  const ct = (vmid: number, name: string, status = "running") => ({
    vmid,
    name,
    status,
    cpus: 1,
    cpu: 0.01,
    mem: 100,
    maxmem: 512,
    swap: 0,
    maxswap: 512,
    disk: 10,
    maxdisk: 100,
    uptime: status === "running" ? 1000 : 0,
  });
  const down = () => {
    if (state.proxmoxDown) {
      throw Object.assign(new Error("cannot reach Proxmox at 192.0.2.10:8006"), { name: "ProxmoxError" });
    }
  };
  const proxmox = {
    listCts: async () => {
      down();
      return [ct(201, "grafana"), ct(204, "dns"), ct(207, "gitea"), ct(211, "atlas")].map((c) => ({ ...c, ...state.full[c.vmid] }));
    },
    listVms: async () => {
      down();
      if (state.vmsDown) throw new ProxmoxError("Proxmox HTTP 403: Permission check failed", 403);
      return state.vms;
    },
    vmFilesystems: async (id: number) => {
      calls.push(`fsinfo ${id}`);
      return state.agents[id]!();
    },
    nodeStatus: async () => {
      down();
      return { cpu: 0.05, cpus: 32, cpuModel: "Xeon", memUsed: 1, memTotal: 2, uptime: 3, pveVersion: "pve-manager/9.2.32" };
    },
    storageStatus: async (s: string) => {
      if (!state.storages.some((x) => x.name === s)) throw new ProxmoxError(`Proxmox HTTP 500: storage '${s}' does not exist`, 500);
      return { storage: s, type: "lvmthin", ...state.pool, avail: 3, active: true };
    },
    history: async (id: number | null, range: string, kind = "lxc") => {
      down();
      calls.push(`history ${id === null ? "host" : `${kind} ${id}`} ${range}`);
      return [{ at: 1_800_000_000_000, cpu: 0.5, mem: 256 }];
    },
    storages: async () => state.storages,
    privileges: async () => {
      down();
      calls.push("privileges");
      return new Set(state.privileges);
    },
    ctIp: async (id: number) => `192.0.2.${id}`,
    ctStatus: async () => ct(207, "gitea"),
    power: async (id: number, action: "start" | "shutdown" | "stop" | "reboot", o: { confirmOutage?: boolean } = {}) => {
      checkPowerGuard(power, id, action, o.confirmOutage === true);
      calls.push(`power ${id} ${action}`);
      return `UPID:pve:00000001:00000002:00000003:vz${action}:${id}:atlas@pve!app:`;
    },
    taskStatus: async (upid: string): Promise<TaskStatus> => ({
      upid,
      type: "vzstop",
      status: "stopped",
      exitstatus: "OK",
      ok: true,
    }),
    waitForTask: async () => {
      throw new Error("unused");
    },
  } as ProxmoxClient;
  const registry = (): RegistryClient => ({
    check: async (image, local): Promise<CheckResult> => {
      if (image.includes("@sha256:")) return { image, status: "pinned", remoteDigest: null, reason: null };
      const remote = state.remote[image];
      if (!remote) return { image, status: "unknown", remoteDigest: null, reason: "not in fake" };
      const have = new Set([...(local.repoDigests ?? []).map((d) => d.split("@")[1]), local.imageId]);
      return { image, status: have.has(remote) ? "up-to-date" : "update", remoteDigest: remote, reason: null };
    },
    remoteDigest: async () => "",
  });
  const disk = { warn: 80, critical: 90 };
  return { calls, state, services: { power, storage: "local-lvm", disk, proxmox, atlasCtl, registry } satisfies Services };
}

async function setup(services?: Services, opts: { recheckAfterPowerMs?: number; followPowerMs?: number } = {}) {
  let now = 1_800_000_000_000;
  const f = fakes();
  const db = openDb(":memory:");
  const app = createApp(loadConfig({ ATLAS_PASSWORD_HASH: HASH }), db, {
    now: () => now,
    services: services ?? f.services,
    ...opts,
  });
  const login = await app.request(
    "/api/login",
    { method: "POST", headers: { Origin: ORIGIN }, body: JSON.stringify({ password: PASSWORD }) },
    IP,
  );
  const cookie = login.headers.get("set-cookie")!.match(new RegExp(`${SESSION_COOKIE}=[^;]+`))![0];
  const get = (path: string) => app.request(path, { headers: { Cookie: cookie } }, IP);
  const post = (path: string, body?: unknown) =>
    app.request(
      path,
      {
        method: "POST",
        headers: { Cookie: cookie, Origin: ORIGIN, "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      IP,
    );
  return { ...f, app, get, post, advance: (ms: number) => void (now += ms) };
}

describe("history", () => {
  test("of the host, a CT and a VM, a day unless told otherwise", async () => {
    const { get, calls } = await setup();
    const res = await get("/api/host/history");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ points: [{ at: 1_800_000_000_000, cpu: 0.5, mem: 256 }] });
    expect((await get("/api/cts/207/history?range=week")).status).toBe(200);
    expect((await get("/api/vms/301/history?range=hour")).status).toBe(200);
    expect(calls).toEqual(["history host day", "history lxc 207 week", "history qemu 301 hour"]);
  });

  test("a range or an ID it doesn't know never reaches Proxmox", async () => {
    const { get, calls } = await setup();
    for (const path of ["/api/host/history?range=year", "/api/cts/207/history?range=", "/api/cts/2/history", "/api/cts/x/history", "/api/vms/301/history?range=year", "/api/vms/x/history"]) {
      expect((await get(path)).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });
});

type Json = Record<string, any>; // test-only: response bodies are checked field by field

describe("overview and Check now", () => {
  test("before any check: live CTs, nothing managed", async () => {
    const { get } = await setup();
    const o = (await (await get("/api/overview")).json()) as Json;
    expect(o.cts.map((c: Json) => [c.id, c.ip, c.status, c.managed])).toEqual([
      [201, "192.0.2.201", "running", null],
      [204, "192.0.2.204", "running", null],
      [207, "192.0.2.207", "running", null],
      [211, "192.0.2.211", "running", null],
    ]);
    expect(o.cts.find((c: Json) => c.id === 211).self).toBe(true);
    expect(o.cts.find((c: Json) => c.id === 201).outageWarning).toContain("marked as critical");
    expect(o.host).toEqual(expect.objectContaining({ cpus: 32, storage: { name: "local-lvm", used: 1, total: 4 } }));
    expect(o.lastCheck).toBeNull();
    expect(o.proxmoxError).toBeNull();
  });

  test("Check now stores inventory and registry results, and logs it", async () => {
    const { post, get } = await setup();
    const res = await post("/api/check");
    expect(res.status).toBe(200);
    const o = (await res.json()) as Json;
    const gitea = o.cts.find((c: Json) => c.id === 207);
    expect(gitea.managed).toEqual({
      checkedAt: 1_800_000_000_000,
      checkedSinceBoot: true,
      recipe: "compose",
      freeBytes: 2147483648,
      minFreeGib: 2,
      restoreMethod: "snapshot",
      quiesce: false,
      updates: 1,
      images: [
        {
          container: "gitea",
          image: "gitea/gitea:1",
          imageId: GITEA_OLD,
          state: "running",
          health: "healthy",
          status: "update",
          remoteDigest: GITEA_NEW,
          reason: null,
        },
      ],
    });
    expect([gitea.job, gitea.restore]).toEqual([null, null]);
    const cf = o.cts.find((c: Json) => c.id === 201).managed;
    expect(cf.images.map((i: Json) => [i.container, i.status])).toEqual([
      ["grafana", "up-to-date"],
      ["valkey", "pinned"],
    ]);
    expect(o.cts.find((c: Json) => c.id === 204).managed).toBeNull();
    expect(o.lastCheck).toBe(1_800_000_000_000);
    expect(o.events[0]).toEqual(expect.objectContaining({ ct: 0, kind: "check", message: "Checked 2 CTs: 1 update available." }));
    // Stored: a later overview shows the same without another inventory.
    const again = (await (await get("/api/overview")).json()) as Json;
    expect(again.cts.find((c: Json) => c.id === 207).managed.updates).toBe(1);
  });

  test("Check now finds out how the job behind an open restore point ended", async () => {
    const { post, state, calls } = await setup();
    const restore = { kind: "snapshot" as const, name: "atlas_20261221100000", created: 1797800001 };
    state.restore207 = JSON.stringify(restore);
    state.status207 = {
      ct: 207,
      job: { kind: "update", status: "failed", started: 1, finished: 2, message: "not healthy", resolution: null },
      restore,
    };
    const o = (await (await post("/api/check")).json()) as Json;
    expect(o.cts.find((c: Json) => c.id === 207).job.status).toBe("failed");
    expect(calls).not.toContain("status 201"); // no restore point, no extra call
  });

  test("the scheduled check runs when the last one is old enough, and not while the host isn't paired", async () => {
    let now = 1_800_000_000_000;
    let tick = async () => {};
    const f = fakes();
    const schedule = (t: () => Promise<void>) => void (tick = t);
    createApp(loadConfig({ ATLAS_CHECK_HOURS: "6" }), openDb(":memory:"), { now: () => now, services: f.services, schedule });
    const runs = () => f.calls.filter((c) => c === "inventory").length;
    await tick(); // never checked
    expect(runs()).toBe(1);
    now += 5 * 3600_000;
    await tick();
    expect(runs()).toBe(1);
    now += 3600_000;
    await tick();
    expect(runs()).toBe(2);

    const unpaired = fakes();
    tick = async () => {};
    const services = { ...unpaired.services, atlasCtl: new NotConfiguredError("atlas-ctl isn't set up") };
    createApp(loadConfig({}), openDb(":memory:"), { now: () => now, services, schedule });
    await tick();
    expect(unpaired.calls).not.toContain("inventory");
    // 0 turns it off.
    let scheduled = false;
    createApp(loadConfig({ ATLAS_CHECK_HOURS: "0" }), openDb(":memory:"), { services: fakes().services, schedule: () => void (scheduled = true) });
    expect(scheduled).toBe(false);
  });

  test("parallel Check now clicks share one run", async () => {
    const { post, calls } = await setup();
    await Promise.all([post("/api/check"), post("/api/check"), post("/api/check")]);
    expect(calls.filter((c) => c === "inventory")).toHaveLength(1);
  });

  test("Proxmox down: managed CTs still show, with the reason", async () => {
    const { post, get, state } = await setup();
    await post("/api/check");
    state.proxmoxDown = true;
    const o = (await (await get("/api/overview")).json()) as Json;
    expect(o.proxmoxError).toBe("cannot reach Proxmox at 192.0.2.10:8006");
    expect(o.host).toBeNull();
    expect(o.cts.map((c: Json) => [c.id, c.status])).toEqual([
      [201, null],
      [207, null],
    ]);
  });

  test("services that aren't set up answer 503 with what's missing", async () => {
    const f = fakes();
    const { get, post } = await setup({
      ...f.services,
      atlasCtl: new NotConfiguredError("atlas-ctl isn't set up: no SSH key at /data/ssh/id_ed25519"),
      proxmox: new NotConfiguredError("Proxmox isn't set up: ATLAS_PVE_TOKEN_SECRET is missing"),
    });
    const res = await post("/api/check");
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "atlas-ctl isn't set up: no SSH key at /data/ssh/id_ed25519" });
    const o = (await (await get("/api/overview")).json()) as Json;
    expect(o.proxmoxError).toBe("Proxmox isn't set up: ATLAS_PVE_TOKEN_SECRET is missing");
  });

  test("everything here needs a session", async () => {
    const { app } = await setup();
    for (const path of ["/api/overview", "/api/cts/207", "/api/cts/207/log", "/api/cts/207/history", "/api/vms/301/history", "/api/host/history", "/api/events"]) {
      expect((await app.request(path, {}, IP)).status).toBe(401);
    }
  });
});

describe("atlas-ctl on the host", () => {
  const ctlOf = async (get: (p: string) => Response | Promise<Response>) => ((await (await get("/api/overview")).json()) as Overview).atlasCtl;

  test("is asked when Atlas starts", async () => {
    const { get } = await setup();
    expect(await ctlOf(get)).toEqual({ state: "current", reason: null, checkedAt: 1_800_000_000_000, pairedAt: null });
  });

  test.each([["another script", "ab12"], ["one that can't say", null]])("%s is outdated, until it's replaced", async (_, sha) => {
    const { get, post, state } = await setup();
    state.version = async () => sha;
    await post("/api/check");
    expect(await ctlOf(get)).toMatchObject({ state: "outdated" });
    state.version = async () => CTL_SHA;
    expect(await (await post("/api/atlas-ctl/check")).json()).toMatchObject({ state: "current" });
    expect(await ctlOf(get)).toMatchObject({ state: "current" });
  });

  test("the setup command makes Atlas ask again", async () => {
    const { get, post, state } = await setup();
    state.version = async () => "ab12";
    await post("/api/atlas-ctl/check");
    state.version = async () => CTL_SHA;
    expect((await post("/api/pair/manual", { hostKey: `SHA256:${"A".repeat(43)}` })).status).toBe(200);
    expect(await ctlOf(get)).toMatchObject({ state: "current" });
  });

  test("an answer from before it was replaced doesn't count", async () => {
    const { get, post, state } = await setup();
    const slow = Promise.withResolvers<string>();
    state.version = () => slow.promise;
    const first = post("/api/atlas-ctl/check");
    await Bun.sleep(1);
    state.version = async () => CTL_SHA;
    await post("/api/atlas-ctl/check");
    slow.resolve("ab12");
    await first;
    expect(await ctlOf(get)).toMatchObject({ state: "current" });
  });

  test("an unreachable host is not called outdated", async () => {
    const { get, post, state } = await setup();
    state.version = async () => {
      throw new AtlasCtlError("cannot reach 192.0.2.10 over SSH", "transport");
    };
    await post("/api/atlas-ctl/check");
    expect(await ctlOf(get)).toMatchObject({ state: "unreachable", reason: "cannot reach 192.0.2.10 over SSH" });
  });

  test("a host that was away is asked again after two minutes, not with every poll", async () => {
    const { get, post, state, advance } = await setup();
    let asked = 0;
    state.version = async () => {
      asked++;
      throw new AtlasCtlError("cannot reach 192.0.2.10 over SSH", "transport");
    };
    await post("/api/atlas-ctl/check");
    for (let i = 0; i < 3; i++) await get("/api/overview");
    expect(asked).toBe(1);
    advance(120_000);
    state.version = async () => CTL_SHA;
    await get("/api/overview");
    await Bun.sleep(1);
    expect(await ctlOf(get)).toMatchObject({ state: "current" });
  });

  test("without a paired host it isn't set up", async () => {
    const f = fakes();
    const { get, post } = await setup({ ...f.services, atlasCtl: new NotConfiguredError("atlas-ctl isn't set up") });
    expect(await (await post("/api/atlas-ctl/check")).json()).toEqual({ state: "not-set-up", reason: "atlas-ctl isn't set up", checkedAt: null, pairedAt: null });
    expect(await ctlOf(get)).toMatchObject({ state: "not-set-up" });
  });
});

describe("setup checks", () => {
  const stateOf = (o: Overview, id: string) => o.setup.find((i) => i.id === id)?.state;
  const overviewOf = async (get: (p: string) => Response | Promise<Response>) => (await (await get("/api/overview")).json()) as Overview;

  test("a mistake in cts.conf stays visible until a check goes through, also when nobody watched", async () => {
    const { get, post, state, calls } = await setup();
    // Atlas's own CT too, so nothing else is open.
    state.other = ['{"type":"ct","ct":211,"recipe":"compose","state":"running","free_bytes":4294967296,"restore":null}'];
    await post("/api/check");
    expect(stateOf(await overviewOf(get), "containers")).toBe("ok");
    state.conf = new AtlasCtlError("/etc/atlas/cts.conf line 12: unknown key foo", "config");
    expect((await post("/api/check")).status).toBe(502);
    const broken = (await overviewOf(get)).setup.find((i) => i.id === "containers");
    expect(broken).toMatchObject({ state: "attention", detail: expect.stringContaining("line 12: unknown key foo") });
    // Check again answers even while it's still broken.
    const still = await post("/api/setup/check");
    expect([still.status, stateOf((await still.json()) as Overview, "containers")]).toEqual([200, "attention"]);
    state.conf = null;
    expect(stateOf((await (await post("/api/setup/check")).json()) as Overview, "containers")).toBe("ok");
    // All is well, so it doesn't bother every container again.
    const before = calls.filter((c) => c === "inventory").length;
    await post("/api/setup/check");
    expect(calls.filter((c) => c === "inventory")).toHaveLength(before);
  });

  test("the token's privileges are read once a minute, and at once by Check again", async () => {
    const { get, post, state, calls } = await setup();
    state.privileges = ["VM.Audit"];
    expect(stateOf(await overviewOf(get), "permissions")).toBe("attention");
    state.privileges = ["VM.Audit", "VM.PowerMgmt", "Sys.Audit", "Datastore.Audit"];
    expect(stateOf(await overviewOf(get), "permissions")).toBe("attention");
    expect(calls.filter((c) => c === "privileges")).toHaveLength(1);
    expect(stateOf((await (await post("/api/setup/check")).json()) as Overview, "permissions")).toBe("ok");
  });

  test("a storage Proxmox doesn't have is named, with those it has", async () => {
    const { get, state } = await setup();
    state.storages = [{ name: "local-zfs", guests: true }];
    const o = await overviewOf(get);
    expect(o.proxmoxError).toBeNull();
    expect(o.setup.find((i) => i.id === "storage")).toMatchObject({ state: "attention", steps: [{ code: "ATLAS_PVE_STORAGE: local-zfs" }, {}] });
  });

  test("needs a session", async () => {
    const { app } = await setup();
    expect((await app.request("/api/setup/check", { method: "POST", headers: { Origin: ORIGIN } }, IP)).status).toBe(401);
  });
});

describe("disk warnings in the overview", () => {
  const vm = (vmid: number, status = "running"): VmSummary => ({
    vmid, name: `vm${vmid}`, status, cpus: 2, cpu: 0.5, mem: 3, maxmem: 4, maxdisk: 50, uptime: 60,
  });
  const overview = async (s: Awaited<ReturnType<typeof setup>>) => (await (await s.get("/api/overview")).json()) as Json;

  test("CTs, storage and VM filesystems, with the thresholds and overcommit", async () => {
    const s = await setup();
    s.state.full = { 204: { disk: 80 }, 207: { disk: 90 }, 211: { disk: 95, status: "stopped" } };
    s.state.pool = { used: 85, total: 100 };
    s.state.vms = [vm(301)];
    s.state.agents[301] = async () => [{ mount: "/", used: 99, total: 100 }];
    const o = await overview(s);
    expect(o.disk.warnings.map((w: Json) => [w.kind, w.id, w.name, w.mount, w.level, w.percent])).toEqual([
      ["vm", 301, "vm301", "/", "critical", 99],
      ["ct", 207, "gitea", null, "critical", 90],
      ["storage", null, "local-lvm", null, "warning", 85],
      ["ct", 204, "dns", null, "warning", 80],
    ]);
    expect(o.disk.thresholds).toEqual({ warn: 80, critical: 90 });
    expect(o.disk.overcommit).toEqual({ allocated: 450, total: 100 });
  });

  test("a VM comes with what the list shows", async () => {
    const s = await setup();
    s.state.vms = [vm(301)];
    s.state.agents[301] = async () => [{ mount: "/", used: 1, total: 100 }];
    expect((await overview(s)).vms).toEqual([
      {
        id: 301, name: "vm301", status: "running", cpu: 0.5, cpus: 2, mem: 3, maxmem: 4, uptime: 60, maxdisk: 50,
        usage: "live", filesystems: [{ mount: "/", used: 1, total: 100 }], job: null,
      },
    ]);
  });

  test("a VM without an agent or the privilege says so, and a stopped one is never asked", async () => {
    const s = await setup();
    s.state.vms = [vm(301), vm(302), vm(303), vm(304, "stopped")];
    s.state.agents = {
      301: async () => Promise.reject(new ProxmoxError("Proxmox HTTP 500: No QEMU guest agent configured", 500)),
      302: async () => Promise.reject(new ProxmoxError("Proxmox HTTP 403: Permission check failed", 403)),
      303: async () => [], // an old agent that doesn't say sizes
    };
    const o = await overview(s);
    expect(o.vms.map((v: Json) => [v.id, v.usage, v.maxdisk, v.filesystems])).toEqual([
      [301, "no-agent", 50, []],
      [302, "no-permission", 50, []],
      [303, "no-agent", 50, []],
      [304, "stopped", 50, []],
    ]);
    expect(o.disk.warnings).toEqual([]);
    expect(s.calls).not.toContain("fsinfo 304");
  });

  test("guest agents are asked once a minute, and again when a VM is back", async () => {
    const s = await setup();
    s.state.vms = [vm(301)];
    s.state.agents[301] = async () => [{ mount: "/", used: 85, total: 100 }];
    const asked = () => s.calls.filter((c) => c === "fsinfo 301").length;
    await overview(s);
    s.advance(59_000);
    expect((await overview(s)).disk.warnings).toHaveLength(1);
    expect(asked()).toBe(1);
    s.advance(1000);
    await overview(s);
    expect(asked()).toBe(2);

    s.state.vms = [vm(301, "stopped")];
    expect((await overview(s)).disk.warnings).toEqual([]);
    s.state.vms = [vm(301)];
    await overview(s);
    expect(asked()).toBe(3);
  });

  test("a hung guest agent doesn't hold up the overview, and its late answer still counts", async () => {
    const f = fakes();
    f.state.vms = [vm(301)];
    const late = Promise.withResolvers<VmFilesystem[]>();
    f.state.agents[301] = () => late.promise;
    const ops = createOps(openDb(":memory:"), f.services, { vmDisksWaitMs: 1 });
    expect((await ops.overview()).vms[0]!.usage).toBe("waiting");
    expect((await ops.overview()).vms[0]!.usage).toBe("waiting");
    expect(f.calls.filter((c) => c === "fsinfo 301")).toHaveLength(1);
    late.resolve([{ mount: "/", used: 91, total: 100 }]);
    await Bun.sleep(1);
    expect((await ops.overview()).disk.warnings).toHaveLength(1);
  });

  test("VMs that can't be read don't take the containers with them", async () => {
    const s = await setup();
    s.state.vmsDown = true;
    s.state.full = { 207: { disk: 90 } };
    const o = await overview(s);
    expect([o.proxmoxError, o.vmsError, o.vms]).toEqual([null, "Proxmox HTTP 403: Permission check failed", []]);
    expect(o.disk.warnings).toHaveLength(1);
  });

  test("nothing is flagged while Proxmox is away, and the reason is given once", async () => {
    const s = await setup();
    s.state.proxmoxDown = true;
    s.state.pool = { used: 99, total: 100 };
    const o = await overview(s);
    expect(o.proxmoxError).toContain("cannot reach Proxmox");
    expect([o.vmsError, o.vms, o.disk.warnings, o.disk.overcommit]).toEqual([null, [], [], null]);
  });
});

describe("update flow", () => {
  test("update → poll → healthy → keep, with events and a re-check", async () => {
    const { post, get, state, calls } = await setup();
    await post("/api/check");

    const started = await post("/api/cts/207/update");
    expect(started.status).toBe(202);
    expect(await started.json()).toEqual({ ct: 207, job: "update", unit: "atlas-update-207" });

    const job = { kind: "update" as const, started: 1797800000, finished: null, message: "", resolution: null };
    state.status207 = { ct: 207, job: { ...job, status: "running" }, restore: null };
    expect(((await (await get("/api/cts/207/job")).json()) as Json).job.status).toBe("running");

    // The job finishes: images changed, restore point open.
    state.giteaId = GITEA_NEW;
    const restore = { kind: "snapshot" as const, name: "atlas_20261221100000", created: 1797800001 };
    state.restore207 = JSON.stringify(restore);
    state.status207 = {
      ct: 207,
      job: { ...job, status: "healthy", finished: 1797800100, message: "keep or roll back" },
      restore,
    };
    await get("/api/cts/207/job");
    await get("/api/cts/207/job"); // polled again: the result is logged once

    const detail = (await (await get("/api/cts/207")).json()) as Json;
    expect(detail.ct.job.status).toBe("healthy");
    expect(detail.ct.restore).toEqual(restore);
    const msgs = detail.events.map((e: Json) => e.message);
    expect(msgs.filter((m: string) => m.startsWith("Update healthy"))).toHaveLength(1);
    expect(msgs).toContain("Update started.");

    // The background re-check picks up the new image.
    let status = "";
    for (let i = 0; i < 100 && status !== "up-to-date"; i++) {
      await Bun.sleep(1);
      const ov = (await (await get("/api/overview")).json()) as Json;
      status = ov.cts.find((c: Json) => c.id === 207).managed.images[0].status;
    }
    expect(status).toBe("up-to-date");
    expect(calls.filter((c) => c === "inventory").length).toBeGreaterThanOrEqual(2);

    state.status207 = { ct: 207, job: { ...state.status207.job!, resolution: "kept" }, restore: null };
    const keep = await post("/api/cts/207/finalize");
    expect(keep.status).toBe(200);
    expect(calls).toContain("finalize 207");
    const after = (await (await get("/api/cts/207")).json()) as Json;
    expect(after.ct.restore).toBeNull();
    expect(after.events[0].message).toBe("Kept the update; restore point deleted.");
  });

  test("a refusal from atlas-ctl is a 409 with its reason", async () => {
    const { post, state } = await setup();
    await post("/api/check");
    state.refuse = new AtlasCtlError("CT 207 has an open restore point; finalize or roll back first", "refused");
    const res = await post("/api/cts/207/update");
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "CT 207 has an open restore point; finalize or roll back first",
      kind: "refused",
    });
  });

  test("an atlas-ctl config error is a 502", async () => {
    const { post, state } = await setup();
    await post("/api/check");
    state.refuse = new AtlasCtlError("cannot read /etc/atlas/cts.conf", "config");
    expect((await post("/api/cts/207/update")).status).toBe(502);
  });

  test("rollback starts a job and logs it", async () => {
    const { post, get, calls } = await setup();
    await post("/api/check");
    expect((await post("/api/cts/207/rollback")).status).toBe(202);
    expect(calls).toContain("rollback 207");
    const ev = (await (await get("/api/events?ct=207")).json()) as Json;
    expect(ev.events[0].message).toBe("Rollback started.");
  });

  test("the log comes back as plain text", async () => {
    const { post, get } = await setup();
    await post("/api/check");
    const res = await get("/api/cts/207/log");
    expect(res.headers.get("content-type")).toStartWith("text/plain");
    expect(await res.text()).toBe("== preflight\nok\n");
  });

  test("CTs Atlas doesn't manage can't be updated", async () => {
    const { post, calls } = await setup();
    await post("/api/check");
    const res = await post("/api/cts/204/update");
    expect(res.status).toBe(404);
    expect(calls).not.toContain("update 204");
  });

  test.each(["/api/cts/abc/update", "/api/cts/1/update", "/api/cts/207;id/update"])("bad id %s", async (path) => {
    const { post } = await setup();
    const res = await post(path);
    expect([400, 404]).toContain(res.status);
  });
});

describe("shrink", () => {
  const job = { kind: "shrink" as const, started: 1797800000, finished: null, message: "", resolution: null };
  const restore = { kind: "vzdump" as const, name: "/var/lib/vz/dump/vzdump-lxc-204-2026_12_21-10_00_00.tar.zst", created: 1797800001 };
  const inInventory = JSON.stringify({ type: "other", ct: 204, state: "running", restore });
  const ct204 = async (get: (path: string) => Response | Promise<Response>) =>
    ((await (await get("/api/overview")).json()) as Json).cts.find((c: Json) => c.id === 204) as Json;

  test("the plan is atlas-ctl's, also for a CT that isn't in cts.conf", async () => {
    const { get, calls } = await setup();
    const res = await get("/api/cts/204/shrink");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(PLAN);
    expect(calls).toEqual(["shrink-plan 204"]);
  });

  test("shrink → poll → done → keep, for a CT that isn't in cts.conf", async () => {
    const { get, post, state, calls } = await setup();
    await post("/api/check");
    expect((await get("/api/cts/204/job")).status).toBe(404); // nothing to show yet

    state.status204 = { ct: 204, job: { ...job, status: "running" }, restore: null };
    const started = await post("/api/cts/204/shrink", { gib: 16 });
    expect(started.status).toBe(202);
    expect(await started.json()).toEqual({ ct: 204, job: "shrink", unit: "atlas-shrink-204" });
    expect(calls).toContain("shrink 204 16");
    expect(await ct204(get)).toMatchObject({ managed: null, job: { kind: "shrink", status: "running" }, restore: null });

    // A Check now meanwhile doesn't lose the job.
    await post("/api/check");
    expect((await ct204(get)).job.status).toBe("running");

    state.status204 = {
      ct: 204,
      job: { ...job, status: "healthy", finished: 1797800300, message: "32 GiB to 16 GiB; keep or roll back" },
      restore,
    };
    const inventories = calls.filter((c) => c === "inventory").length;
    expect((await get("/api/cts/204/job")).status).toBe(200);
    expect(await (await get("/api/cts/204/log")).text()).toBe("== preflight\nok\n");
    expect(await ct204(get)).toMatchObject({ managed: null, job: { status: "healthy" }, restore });
    // It has no images to check again.
    expect(calls.filter((c) => c === "inventory")).toHaveLength(inventories);

    state.status204 = { ct: 204, job: { ...state.status204.job!, resolution: "kept" }, restore: null };
    expect((await post("/api/cts/204/finalize")).status).toBe(200);
    expect((await ct204(get)).restore).toBeNull();
    const ev = (await (await get("/api/events?ct=204")).json()) as Json;
    expect(ev.events.filter((e: Json) => e.ct === 204).map((e: Json) => e.message)).toEqual([
      "Kept the smaller disk; restore point deleted.",
      "Shrank the disk: 32 GiB to 16 GiB. Restore point waiting: keep or roll back.",
      "Shrink to 16 GiB started.",
    ]);
    // Shrinking doesn't make it a CT that Atlas updates.
    expect((await post("/api/cts/204/update")).status).toBe(404);
  });

  test("Check now finds a restore point that only atlas-ctl knows of, and it can be rolled back", async () => {
    const { get, post, state, calls } = await setup();
    expect((await post("/api/cts/204/rollback")).status).toBe(404);
    state.other = [inInventory];
    state.status204 = { ct: 204, job: { ...job, status: "failed", finished: 2, message: "CT 204 didn't start; restore point kept" }, restore };
    await post("/api/check");
    expect(await ct204(get)).toMatchObject({ managed: null, job: { status: "failed" }, restore });
    expect((await post("/api/cts/204/rollback")).status).toBe(202);
    expect(calls).toContain("rollback 204");

    // Gone from the host: it's no longer offered, but how the job ended stays.
    state.other = [];
    await post("/api/check");
    expect(await ct204(get)).toMatchObject({ job: { status: "failed" }, restore: null });
  });

  test("a CT that only its backup is left of still shows", async () => {
    const { get, post, state, services } = await setup();
    state.other = [inInventory.replaceAll("204", "205")]; // Proxmox doesn't list CT 205
    services.atlasCtl.status = async (id) => ({ ct: id, job: { ...job, status: "rollback-failed", finished: 2 }, restore });
    await post("/api/check");
    const o = (await (await get("/api/overview")).json()) as Json;
    expect(o.cts.find((c: Json) => c.id === 205)).toMatchObject({ status: null, managed: null, restore: { kind: "vzdump" } });
  });

  test("a managed CT stays managed, and its free disk is read again afterwards", async () => {
    const { get, post, state, calls } = await setup();
    await post("/api/check");
    state.status207 = { ct: 207, job: { ...job, status: "healthy", finished: 2 }, restore };
    await post("/api/cts/207/shrink", { gib: 8 });
    for (let i = 0; i < 100 && calls.filter((c) => c === "inventory").length < 2; i++) await Bun.sleep(1);
    expect(calls.filter((c) => c === "inventory")).toHaveLength(2);
    const detail = (await (await get("/api/cts/207")).json()) as Json;
    expect(detail.ct).toMatchObject({ managed: { recipe: "compose" }, job: { kind: "shrink" } });
  });

  test("Atlas's own CT is refused without asking the host", async () => {
    const { get, post, calls } = await setup();
    for (const res of [await get("/api/cts/211/shrink"), await post("/api/cts/211/shrink", { gib: 8, confirmOutage: true })]) {
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "Atlas runs in CT 211 and can't shrink its own disk.", code: "self" });
    }
    expect(calls).toEqual([]);
  });

  test("a critical CT needs the second confirm, but not to look at the plan", async () => {
    const { get, post, calls } = await setup();
    expect((await get("/api/cts/201/shrink")).status).toBe(200);
    const first = await post("/api/cts/201/shrink", { gib: 16 });
    expect(first.status).toBe(409);
    expect(((await first.json()) as Json).code).toBe("confirm-required");
    expect((await post("/api/cts/201/shrink", { gib: 16, confirmOutage: "yes" })).status).toBe(409);
    expect(calls).toEqual(["shrink-plan 201"]);
    expect((await post("/api/cts/201/shrink", { gib: 16, confirmOutage: true })).status).toBe(202);
  });

  test("only a whole number of GiB is a size", async () => {
    const { post, calls } = await setup();
    const sizes = ["16", "16; id", 0, -4, 7.5, 10_000, null, [16]];
    for (const body of [undefined, {}, [], ...sizes.map((gib) => ({ gib }))]) {
      expect((await post("/api/cts/204/shrink", body)).status).toBe(400);
    }
    expect(calls).toEqual([]);
  });

  test("a refusal is a 409 and leaves no trace of a job", async () => {
    const { get, post, state } = await setup();
    for (const kind of ["refused", "outdated"] as const) {
      state.refuse = new AtlasCtlError("the new size has to be from 15 to 31 GiB", kind);
      const res = await post("/api/cts/204/shrink", { gib: 5 });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "the new size has to be from 15 to 31 GiB", kind });
    }
    expect((await ct204(get)).job).toBeNull();
    expect(((await (await get("/api/events?ct=204")).json()) as Json).events).toEqual([]);
  });

  test.each([
    ["error", "the backup is damaged; the disk wasn't changed", "Shrink stopped: the backup is damaged; the disk wasn't changed"],
    ["failed", "CT 204 didn't start; restore point kept", "Shrink failed: CT 204 didn't start; restore point kept"],
    ["rolled-back", "pct restore failed", "Shrink failed and the old disk was restored: pct restore failed"],
    ["rollback-failed", "pct restore failed", "Shrink failed and the old disk couldn't be restored: pct restore failed"],
  ])("the event of one that ended as %s", async (status, message, text) => {
    const { get, post, state } = await setup();
    state.status204 = { ct: 204, job: { ...job, status, finished: 2, message }, restore: null };
    await post("/api/cts/204/shrink", { gib: 16 });
    const ev = (await (await get("/api/events?ct=204")).json()) as Json;
    expect(ev.events[0].message).toBe(text);
  });

  test("without a session nothing is read or started", async () => {
    const { app, calls } = await setup();
    expect((await app.request("/api/cts/204/shrink", {}, IP)).status).toBe(401);
    const res = await app.request("/api/cts/204/shrink", { method: "POST", headers: { Origin: ORIGIN }, body: '{"gib":16}' }, IP);
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });
});

describe("apt", () => {
  const job = { kind: "apt" as const, started: 1797800000, finished: null, message: "", resolution: null };
  const overview = async (get: (path: string) => Response | Promise<Response>) => (await (await get("/api/overview")).json()) as Json;
  const vm301: VmSummary = { vmid: 301, name: "nas", status: "running", maxdisk: 32 * 1024 ** 3, cpus: 2, cpu: 0, mem: 1, maxmem: 2, uptime: 1 };
  const messages = async (get: (path: string) => Response | Promise<Response>, id: number) =>
    ((await (await get(`/api/events?ct=${id}`)).json()) as Json).events.map((e: Json) => e.message);

  test("in a VM: start → poll → done, without it turning into a container", async () => {
    const { get, post, state, calls } = await setup();
    state.vms = [vm301];
    state.agents = { 301: async () => [] };
    await post("/api/check");
    expect((await overview(get)).vms[0]).toMatchObject({ id: 301, job: null });
    expect((await get("/api/cts/301/job")).status).toBe(404); // nothing to show yet

    state.status301 = { ct: 301, job: { ...job, status: "running" }, restore: null };
    const started = await post("/api/guests/301/apt", { mode: "full" });
    expect(started.status).toBe(202);
    expect(await started.json()).toEqual({ ct: 301, job: "apt", unit: "atlas-apt-301" });
    expect(calls).toContain("apt 301 full");
    // A Check now meanwhile doesn't lose the job.
    await post("/api/check");
    const o = await overview(get);
    expect(o.vms[0].job).toMatchObject({ kind: "apt", status: "running" });
    expect(o.cts.map((c: Json) => c.id)).toEqual([201, 204, 207, 211]);

    const inventories = calls.filter((c) => c === "inventory").length;
    state.status301 = { ct: 301, job: { ...job, status: "upgraded", finished: 1797800060, message: "12 packages upgraded; VM 301 needs a reboot" }, restore: null };
    expect((await get("/api/cts/301/job")).status).toBe(200);
    expect(await (await get("/api/cts/301/log")).text()).toBe("== preflight\nok\n");
    expect((await overview(get)).vms[0].job.status).toBe("upgraded");
    expect(calls.filter((c) => c === "inventory")).toHaveLength(inventories);
    expect(await messages(get, 301)).toEqual([
      "Packages: 12 packages upgraded; VM 301 needs a reboot.",
      "Package update and upgrade started.",
    ]);
  });

  test("the plan is atlas-ctl's, and so is its refusal", async () => {
    const { get, state, calls } = await setup();
    const res = await get("/api/guests/301/apt");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sudo: true });
    expect(await (await get("/api/guests/204/apt")).json()).toEqual({ sudo: false });
    expect(calls).toEqual(["apt-plan 301", "apt-plan 204"]);

    expect((await get("/api/guests/0204/apt")).status).toBe(400);
    expect(calls).toHaveLength(2);

    state.refuse = new AtlasCtlError("CT 204 has no apt", "refused");
    const refused = await get("/api/guests/204/apt");
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: "CT 204 has no apt", kind: "refused" });
  });

  describe("the notice that a guest needs a reboot", () => {
    const NOW = 1_800_000_000; // what setup() starts at, in seconds
    const upgraded = (id: number, message: string) => ({
      ct: id,
      job: { ...job, status: "upgraded", started: NOW - 120, finished: NOW - 60, message },
      restore: null,
    });

    /** CT 204 and VM 301 after an upgrade, both up for longer than that. `see` sets what Proxmox says next, and reads the messages. */
    async function after(text: (name: string) => string) {
      const f = await setup();
      const { state, get, post } = f;
      state.vms = [{ ...vm301, uptime: 1000 }];
      state.agents = { 301: async () => [] };
      state.status204 = upgraded(204, text("CT 204"));
      state.status301 = upgraded(301, text("VM 301"));
      for (const id of [204, 301]) expect((await post(`/api/guests/${id}/apt`, { mode: "full" })).status).toBe(202);
      const see = async (proxmox?: { status: string; uptime: number }) => {
        if (proxmox) {
          state.full[204] = { ...state.full[204], ...proxmox };
          state.vms = [{ ...vm301, ...proxmox }];
        }
        const o = await overview(get);
        return [o.cts.find((c: Json) => c.id === 204), o.vms[0]].map((g: Json) => g.job.message);
      };
      return { ...f, see };
    }

    test("stays until the guest was rebooted after the job, and the rest of the message stays after that", async () => {
      const { see, get, advance } = await after((name) => `12 packages upgraded; ${name} needs a reboot`);
      const before = ["12 packages upgraded; CT 204 needs a reboot", "12 packages upgraded; VM 301 needs a reboot"];
      expect(await see()).toEqual(before);
      // Time alone changes nothing, and neither does a boot from before the job ended.
      advance(3600_000);
      expect(await see({ status: "running", uptime: 4600 })).toEqual(before);
      expect(await see({ status: "running", uptime: 3660 })).toEqual(before);
      // Booted a second after it.
      expect(await see({ status: "running", uptime: 3659 })).toEqual(["12 packages upgraded", "12 packages upgraded"]);
      // The CT's own page reads atlas-ctl again, which still says what it said when the job ended.
      expect(((await (await get("/api/cts/204")).json()) as Json).ct.job.message).toBe("12 packages upgraded");
      // The activity is about what happened back then.
      expect((await messages(get, 204))[0]).toBe("Packages: 12 packages upgraded; CT 204 needs a reboot.");
    });

    test("only takes the reboot out, not another problem", async () => {
      const { see } = await after((name) => `1 package upgraded; some package lists could not be downloaded; ${name} needs a reboot`);
      const rest = "1 package upgraded; some package lists could not be downloaded";
      expect(await see({ status: "running", uptime: 5 })).toEqual([rest, rest]);
    });

    test("isn't there while the guest is off, so it doesn't come back after a reboot", async () => {
      const { see } = await after((name) => `12 packages upgraded; ${name} needs a reboot`);
      expect(await see({ status: "stopped", uptime: 0 })).toEqual(["12 packages upgraded", "12 packages upgraded"]);
    });

    test("is back for a later upgrade that needs another reboot", async () => {
      const { see, state, post, advance } = await after((name) => `12 packages upgraded; ${name} needs a reboot`);
      expect((await see({ status: "running", uptime: 5 }))[0]).toBe("12 packages upgraded");
      advance(600_000);
      state.status204 = upgraded(204, "2 packages upgraded; CT 204 needs a reboot");
      state.status204.job = { ...state.status204.job!, started: NOW + 500, finished: NOW + 560 };
      await post("/api/guests/204/apt", { mode: "full" });
      expect((await see({ status: "running", uptime: 605 }))[0]).toBe("2 packages upgraded; CT 204 needs a reboot");
    });

    test("stays when Proxmox can't be asked", async () => {
      const { see, state, get, post } = await after((name) => `12 packages upgraded; ${name} needs a reboot`);
      await see({ status: "running", uptime: 5 });
      await post("/api/check");
      state.status207 = upgraded(207, "12 packages upgraded; CT 207 needs a reboot");
      await post("/api/guests/207/apt", { mode: "full" });
      state.proxmoxDown = true;
      expect((await overview(get)).cts.find((c: Json) => c.id === 207).job.message).toBe("12 packages upgraded; CT 207 needs a reboot");
    });
  });

  test("only update, only upgrade, and sudo", async () => {
    const { get, post, calls } = await setup();
    for (const body of [{ mode: "update" }, { mode: "upgrade", sudo: false }, { mode: "full", sudo: true }]) {
      expect((await post("/api/guests/204/apt", body)).status).toBe(202);
    }
    expect(calls.filter((c) => c.startsWith("apt"))).toEqual(["apt 204 update", "apt 204 upgrade", "apt 204 full sudo"]);
    expect(await messages(get, 204)).toEqual([
      "Package update and upgrade started with sudo.",
      "Package upgrade started.",
      "Package lists update started.",
    ]);
  });

  test("anything else is a 400 and never reaches the host", async () => {
    const { post, calls } = await setup();
    const bodies = [undefined, {}, [], { mode: "remove" }, { mode: "full; id" }, { mode: ["full"] }, { mode: "full", sudo: "yes" }, { mode: "full", sudo: null }];
    for (const body of bodies) expect((await post("/api/guests/204/apt", body)).status).toBe(400);
    expect((await post("/api/guests/0204/apt", { mode: "full" })).status).toBe(400);
    expect(calls).toEqual([]);
  });

  test("a refusal is a 409 and leaves no trace of a job", async () => {
    const { get, post, state } = await setup();
    for (const kind of ["refused", "outdated"] as const) {
      state.refuse = new AtlasCtlError("CT 204 is stopped, not running", kind);
      const res = await post("/api/guests/204/apt", { mode: "full" });
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: "CT 204 is stopped, not running", kind });
    }
    expect((await overview(get)).cts.find((c: Json) => c.id === 204).job).toBeNull();
    expect(await messages(get, 204)).toEqual([]);
  });

  test("after an upgrade Atlas looks at the apps of a managed CT again, after an update it doesn't", async () => {
    const { post, state, calls } = await setup(undefined, { recheckAfterPowerMs: 1 });
    await post("/api/check");
    const inventories = () => calls.filter((c) => c === "inventory").length;
    state.status207 = { ct: 207, job: { ...job, status: "listed", finished: 2 }, restore: null };
    await post("/api/guests/207/apt", { mode: "update" });
    await Bun.sleep(20);
    expect(inventories()).toBe(1);
    state.status207 = { ct: 207, job: { ...job, started: 1797800100, status: "upgraded", finished: 3 }, restore: null };
    await post("/api/guests/207/apt", { mode: "upgrade" });
    for (let i = 0; i < 100 && inventories() < 2; i++) await Bun.sleep(1);
    expect(inventories()).toBe(2);
  });

  test.each([
    ["listed", "package lists updated, 3 packages can be upgraded", "Packages: package lists updated, 3 packages can be upgraded."],
    ["up-to-date", "no packages to upgrade", "Packages: no packages to upgrade."],
    ["error", "apt update failed", "Package update stopped: apt update failed"],
    ["failed", "apt upgrade failed", "Package update failed: apt upgrade failed"],
    ["interrupted", "", "Package update interrupted"],
  ])("the event of one that ended as %s", async (status, message, text) => {
    const { get, post, state } = await setup();
    state.status204 = { ct: 204, job: { ...job, status, finished: 2, message }, restore: null };
    await post("/api/guests/204/apt", { mode: "full" });
    expect((await messages(get, 204))[0]).toBe(text);
  });

  describe("in several at once", () => {
    const many = (...guests: unknown[]) => ({ guests });

    test("each with its own choice, and Atlas's own CT last", async () => {
      const { get, post, calls } = await setup();
      const res = await post("/api/guests/apt", many({ id: 211, mode: "full" }, { id: 204, mode: "update" }, { id: 301, mode: "upgrade", sudo: true }, { id: 207, mode: "full", sudo: false }));
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({ results: [204, 301, 207, 211].map((id) => ({ id, error: null })) });
      expect(calls.filter((c) => c.startsWith("apt"))).toEqual(["apt 204 update", "apt 301 upgrade sudo", "apt 207 full", "apt 211 full"]);
      // Only once the others have started, not just right behind them.
      expect(calls.indexOf("apt 211 full")).toBeGreaterThan(calls.indexOf("status 207"));
      expect(await messages(get, 301)).toEqual(["Package upgrade started with sudo."]);
      expect(await messages(get, 204)).toEqual(["Package lists update started."]);
    });

    test("one that's refused doesn't stop the others", async () => {
      const { services } = fakes();
      const { apt } = services.atlasCtl;
      services.atlasCtl.apt = async (id, mode, sudo) => {
        if (id === 204) throw new AtlasCtlError("CT 204 has no apt, so it isn't Debian, Ubuntu or the like", "refused");
        if (id === 207) throw new Error("secret detail");
        return apt(id, mode, sudo);
      };
      const { get, post } = await setup(services);
      const res = await post("/api/guests/apt", many({ id: 204, mode: "full" }, { id: 207, mode: "full" }, { id: 201, mode: "full" }));
      expect(res.status).toBe(202);
      expect(await res.json()).toEqual({
        results: [
          { id: 204, error: "CT 204 has no apt, so it isn't Debian, Ubuntu or the like", kind: "refused" },
          { id: 207, error: "internal error" },
          { id: 201, error: null },
        ],
      });
      expect(await messages(get, 204)).toEqual([]);
      expect(await messages(get, 201)).toEqual(["Package update and upgrade started."]);
    });

    test("one bad entry is a 400, and nothing starts", async () => {
      const { post, calls } = await setup();
      const ok = { id: 204, mode: "full" };
      const bad = [null, 204, {}, { id: 207 }, { id: "207", mode: "full" }, { id: 2, mode: "full" }, { id: 207.5, mode: "full" }, { id: 207, mode: "remove" }, { id: 207, mode: "full", sudo: "yes" }, { ...ok, mode: "update" }];
      for (const body of [undefined, null, [], {}, { guests: {} }, many(), ...bad.map((b) => many(ok, b))]) {
        expect((await post("/api/guests/apt", body)).status).toBe(400);
      }
      expect(calls).toEqual([]);
    });

    test("is a 503 when the host isn't paired", async () => {
      const { post } = await setup({ ...fakes().services, atlasCtl: new NotConfiguredError("atlas-ctl isn't set up") });
      expect((await post("/api/guests/apt", many({ id: 204, mode: "full" }))).status).toBe(503);
    });
  });

  test("without a session nothing is started", async () => {
    const { app, calls } = await setup();
    const res = await app.request("/api/guests/204/apt", { method: "POST", headers: { Origin: ORIGIN }, body: '{"mode":"full"}' }, IP);
    expect(res.status).toBe(401);
    expect(calls).toEqual([]);
  });
});

describe("Atlas starts again", () => {
  const job = { kind: "update" as const, started: 1797800000, finished: 1797800100, message: "not healthy after 180s", resolution: "rolled-back" as const };

  /** What's in the DB of an Atlas that was stopped after a check, and a new Atlas on it. */
  async function restart(change: (f: ReturnType<typeof fakes>) => void) {
    const f = fakes();
    const db = openDb(":memory:");
    db.insert(managedCts).values([
      { ctId: 201, recipe: "script", state: "running", seenAt: new Date(0) },
      { ctId: 207, recipe: "compose", state: "running", seenAt: new Date(0) },
    ]).run();
    change(f);
    createApp(loadConfig({ ATLAS_VERSION: "v0.6.0" }), db, { services: f.services });
    for (let i = 0; i < 100 && f.calls.length < 3; i++) await Bun.sleep(1);
    return { ...f, db };
  }

  test("it reads how jobs ended while it was away, and logs that", async () => {
    const { calls, db } = await restart((f) => {
      f.state.status207 = { ct: 207, job: { ...job, status: "rolled-back" }, restore: null };
    });
    expect(calls.slice(0, 2).sort()).toEqual(["status 201", "status 207"]);
    expect(db.select().from(events).all().map((e) => [e.ctId, e.message])).toEqual([
      [207, "Update failed and was rolled back: not healthy after 180s"],
    ]);
  });

  test("an unreachable host is asked once, not once per CT", async () => {
    let asked = 0;
    await restart((f) => {
      f.services.atlasCtl.status = async () => {
        asked++;
        throw new AtlasCtlError("cannot reach 192.0.2.10 over SSH", "transport");
      };
    });
    expect(asked).toBe(1);
  });
});

describe("power", () => {
  test("reboot a CT, then follow its task", async () => {
    const { post, get, calls } = await setup();
    const res = await post("/api/cts/207/power", { action: "reboot" });
    expect(res.status).toBe(202);
    const { upid } = (await res.json()) as Json;
    expect(calls).toContain("power 207 reboot");
    const task = await get(`/api/tasks/${encodeURIComponent(upid)}`);
    expect(((await task.json()) as Json).ok).toBe(true);
    const ev = (await (await get("/api/events?ct=207")).json()) as Json;
    expect(ev.events[0].message).toBe("Reboot requested.");
  });

  test("after a reboot went through, Atlas looks at the CT's apps again", async () => {
    const { post, get, calls } = await setup(undefined, { recheckAfterPowerMs: 0 });
    await post("/api/check");
    const runs = () => calls.filter((c) => c === "inventory").length;
    const before = runs();
    const { upid } = (await (await post("/api/cts/207/power", { action: "reboot" })).json()) as Json;
    await get(`/api/tasks/${encodeURIComponent(upid)}`);
    await Bun.sleep(20);
    expect(runs()).toBe(before + 1);
    // Asked about again, the task doesn't start another check.
    await get(`/api/tasks/${encodeURIComponent(upid)}`);
    await Bun.sleep(20);
    expect(runs()).toBe(before + 1);
  });

  test("a CT that booted after its last check is marked, and looked at again", async () => {
    const { post, get, calls, advance } = await setup(undefined, { recheckAfterPowerMs: 0 });
    await post("/api/check");
    const runs = () => calls.filter((c) => c === "inventory").length;
    const before = runs();
    const managed = async () => ((await (await get("/api/overview")).json()) as Json).cts.find((c: Json) => c.id === 207).managed;
    expect((await managed()).checkedSinceBoot).toBe(true);
    // The fake CTs have been up for 1000 seconds. Two hours on, with the same uptime, they must have been restarted.
    advance(2 * 3600_000);
    expect((await managed()).checkedSinceBoot).toBe(false);
    await Bun.sleep(20);
    expect(runs()).toBeGreaterThan(before);
    expect((await managed()).checkedSinceBoot).toBe(true);
  });

  test("a power task that failed is in the CT's activity without a browser asking, and a check of the host isn't", async () => {
    const f = await setup(undefined, { followPowerMs: 0 });
    await f.post("/api/check");
    f.services.proxmox.taskStatus = async (upid) => ({ upid, type: "vzstart", status: "stopped", exitstatus: "startup for container '207' failed", ok: false });
    await f.post("/api/cts/207/power", { action: "start" });
    await Bun.sleep(20);
    const ev = (await (await f.get("/api/events?ct=207")).json()) as Json;
    expect(ev.events.map((e: Json) => e.message)).toEqual(["Start failed: startup for container '207' failed.", "Start requested."]);
  });

  test("Atlas's own CT can't be stopped", async () => {
    const { post, calls } = await setup();
    const res = await post("/api/cts/211/power", { action: "stop" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as Json).code).toBe("self");
    expect(calls.some((c) => c.startsWith("power"))).toBe(false);
  });

  test("a critical CT needs the second confirm", async () => {
    const { post } = await setup();
    const first = await post("/api/cts/201/power", { action: "shutdown" });
    expect(first.status).toBe(409);
    expect(await first.json()).toEqual({
      error: "CT 201 is marked as critical. Other services may stop working while it's down.",
      code: "confirm-required",
    });
    expect((await post("/api/cts/201/power", { action: "shutdown", confirmOutage: true })).status).toBe(202);
  });

  test.each([{}, { action: "destroy" }, { action: ["stop"] }])("refuses body %j", async (body) => {
    const { post } = await setup();
    expect((await post("/api/cts/207/power", body)).status).toBe(400);
  });

  test("a malformed task id is a 400", async () => {
    const { get } = await setup();
    expect((await get("/api/tasks/not-a-upid")).status).toBe(400);
  });
});
