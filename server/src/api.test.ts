import { beforeAll, describe, expect, test } from "bun:test";
import { createApp } from "./app";
import { AtlasCtlError, type AtlasCtl, type CtStatus, parseInventory } from "./atlas-ctl";
import { hashPassword, SESSION_COOKIE } from "./auth";
import { loadConfig } from "./config";
import { openDb } from "./db/client";
import { events, managedCts } from "./db/schema";
import { NotConfiguredError, type Services } from "./ops";
import { checkPowerGuard, type ProxmoxClient, type TaskStatus } from "./proxmox";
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

const inventoryLines = (giteaId: string, restore207: string | null = null) =>
  [
    `{"type":"ct","ct":207,"recipe":"compose","state":"running","free_bytes":2147483648,"min_free_gib":2,"restore_method":"snapshot","quiesce":false,"restore":${restore207 ?? "null"}}`,
    `{"type":"container","ct":207,"name":"/gitea","image":"gitea/gitea:1","image_id":"${giteaId}","state":"running","health":"healthy","compose_project":"root","compose_service":"gitea","repo_digests":["gitea/gitea@${giteaId}"]}`,
    '{"type":"ct","ct":201,"recipe":"script","state":"running","free_bytes":4294967296,"restore":null}',
    '{"type":"container","ct":201,"name":"/grafana","image":"grafana/grafana:latest","image_id":"sha256:55c7","state":"running","health":null,"compose_project":"","compose_service":"","repo_digests":["grafana/grafana@sha256:55c7"]}',
    '{"type":"container","ct":201,"name":"/valkey","image":"valkey/valkey:9@sha256:4186","image_id":"sha256:4186","state":"running","health":null,"compose_project":"","compose_service":"","repo_digests":null}',
  ].join("\n");

const power = { selfCt: 211, criticalCts: [201] };

function fakes() {
  const calls: string[] = [];
  const state = {
    giteaId: GITEA_OLD,
    restore207: null as string | null,
    status207: { ct: 207, job: null, restore: null } as CtStatus,
    refuse: null as AtlasCtlError | null,
    remote: { "gitea/gitea:1": GITEA_NEW, "grafana/grafana:latest": "sha256:55c7" } as Record<string, string>,
    proxmoxDown: false,
  };
  const atlasCtl: AtlasCtl = {
    inventory: async () => {
      calls.push("inventory");
      return parseInventory(inventoryLines(state.giteaId, state.restore207));
    },
    update: async (id) => {
      calls.push(`update ${id}`);
      if (state.refuse) throw state.refuse;
      return { ct: id, job: "update", unit: `atlas-update-${id}` };
    },
    rollback: async (id) => {
      calls.push(`rollback ${id}`);
      return { ct: id, job: "rollback", unit: `atlas-rollback-${id}` };
    },
    status: async (id) => {
      calls.push(`status ${id}`);
      return id === 207 ? state.status207 : { ct: id, job: null, restore: null };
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
      return [ct(201, "grafana"), ct(204, "dns"), ct(207, "gitea"), ct(211, "atlas")];
    },
    nodeStatus: async () => {
      down();
      return { cpu: 0.05, cpus: 32, cpuModel: "Xeon", memUsed: 1, memTotal: 2, uptime: 3, pveVersion: "pve-manager/9.2.32" };
    },
    storageStatus: async (s: string) => ({ storage: s, used: 1, total: 4, avail: 3, active: true }),
    history: async (id: number | null, range: string) => {
      down();
      calls.push(`history ${id ?? "host"} ${range}`);
      return [{ at: 1_800_000_000_000, cpu: 0.5, mem: 256 }];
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
  return { calls, state, services: { power, storage: "local-lvm", proxmox, atlasCtl, registry } satisfies Services };
}

async function setup(services?: Services) {
  let now = 1_800_000_000_000;
  const f = fakes();
  const db = openDb(":memory:");
  const app = createApp(loadConfig({ ATLAS_PASSWORD_HASH: HASH }), db, {
    now: () => now,
    services: services ?? f.services,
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
  test("of the host and of a CT, a day unless told otherwise", async () => {
    const { get, calls } = await setup();
    const res = await get("/api/host/history");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ points: [{ at: 1_800_000_000_000, cpu: 0.5, mem: 256 }] });
    expect((await get("/api/cts/207/history?range=week")).status).toBe(200);
    expect(calls).toEqual(["history host day", "history 207 week"]);
  });

  test("a range or an ID it doesn't know never reaches Proxmox", async () => {
    const { get, calls } = await setup();
    for (const path of ["/api/host/history?range=year", "/api/cts/207/history?range=", "/api/cts/2/history", "/api/cts/x/history"]) {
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
      recipe: "compose",
      freeBytes: 2147483648,
      minFreeGib: 2,
      restoreMethod: "snapshot",
      quiesce: false,
      restore: null,
      job: null,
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
    expect(o.cts.find((c: Json) => c.id === 207).managed.job.status).toBe("failed");
    expect(calls).not.toContain("status 201"); // no restore point, no extra call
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
    for (const path of ["/api/overview", "/api/cts/207", "/api/cts/207/log", "/api/cts/207/history", "/api/host/history", "/api/events"]) {
      expect((await app.request(path, {}, IP)).status).toBe(401);
    }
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
    expect(detail.ct.managed.job.status).toBe("healthy");
    expect(detail.ct.managed.restore).toEqual(restore);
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
    expect(after.ct.managed.restore).toBeNull();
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
