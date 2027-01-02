import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkPowerGuard,
  createProxmoxClient,
  PowerGuardError,
  ProxmoxError,
  type ProxmoxOptions,
  toFilesystems,
  toHistory,
} from "./proxmox";
import {
  CONFIG_207,
  FSINFO,
  STORAGE_STATUS,
  LXC_LIST,
  NODE_STATUS,
  QEMU_LIST,
  STATUS_207,
  STOPPED_CT,
  TASK_DONE,
  TASK_FAILED,
  TASK_RUNNING,
} from "./proxmox.fixtures";

const SECRET = "0b5f4a3e-9c2d-4e1f-8a7b-6c5d4e3f2a1b";
const POWER = { selfCt: 211, criticalCts: [201] };
const CA = "-----BEGIN CERTIFICATE-----\nMIIB\n-----END CERTIFICATE-----\n";
const UPID_STOP = "UPID:pve:0029A1B2:0B1C2D3E:6B290000:vzstop:207:atlas@pve!app:";

type Call = {
  url: string;
  method: string;
  headers: Headers;
  body: string;
  init: RequestInit & { tls?: { ca?: string } };
};
type Handler = (call: Call) => Response | Promise<Response>;

function fake(routes: Record<string, Handler>) {
  const calls: Call[] = [];
  const fetch = async (url: string, init: RequestInit & { tls?: { ca?: string } } = {}) => {
    const call: Call = {
      url,
      method: init.method ?? "GET",
      headers: new Headers(init.headers),
      body: init.body ? String(init.body) : "",
      init,
    };
    calls.push(call);
    const path = url.replace("https://192.0.2.10:8006/api2/json", "");
    const handler = routes[`${call.method} ${path}`];
    if (!handler) throw new Error(`unexpected request ${call.method} ${path}`);
    return handler(call);
  };
  return { fetch, calls };
}

const data = (d: unknown) => () => Response.json({ data: d });
const pveError = (status: number, statusText: string, body: unknown = { data: null }) => () =>
  Response.json(body, { status, statusText });

function client(routes: Record<string, Handler>, extra: Partial<ProxmoxOptions> = {}) {
  const f = fake(routes);
  const c = createProxmoxClient({
    baseUrl: "https://192.0.2.10:8006",
    node: "pve",
    tokenId: "atlas@pve!app",
    tokenSecret: SECRET,
    ca: CA,
    power: POWER,
    fetch: f.fetch,
    ...extra,
  });
  return { c, calls: f.calls };
}

/** Run fn, expect it to throw, and check the token secret isn't in the message. */
async function rejects(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch (err) {
    expect((err as Error).message).not.toContain(SECRET);
    return err as Error;
  }
  throw new Error("expected a rejection");
}

describe("setup", () => {
  const base: ProxmoxOptions = {
    baseUrl: "https://192.0.2.10:8006",
    node: "pve",
    tokenId: "atlas@pve!app",
    tokenSecret: SECRET,
    ca: CA,
    power: POWER,
  };

  test.each([
    ["plain http", { baseUrl: "http://192.0.2.10:8006" }, "must be https"],
    ["bad node", { node: "pve/../x" }, "bad Proxmox node name"],
    ["bad token id", { tokenId: "atlas" }, "bad Proxmox token id"],
    ["bad secret", { tokenSecret: `${SECRET}x` }, "bad Proxmox token secret"],
    ["bad CA", { ca: "" }, "Proxmox CA must be a PEM certificate"],
  ])("refuses %s", (_name, override, message) => {
    let err: Error | null = null;
    try {
      createProxmoxClient({ ...base, ...override });
    } catch (e) {
      err = e as Error;
    }
    expect(err?.message).toContain(message);
    expect(err?.message).not.toContain(SECRET);
  });

  test("auto-detects the sole node when node is omitted and caches it", async () => {
    const { c, calls } = client(
      {
        "GET /nodes": data([{ node: "homelab" }]),
        "GET /nodes/homelab/lxc": data([STOPPED_CT]),
        "GET /nodes/homelab/status": data(NODE_STATUS),
      },
      { node: null },
    );
    expect((await c.listCts()).map((x) => x.vmid)).toEqual([211]);
    expect((await c.nodeStatus()).cpus).toBe(8);
    expect(calls.filter((x) => x.url.endsWith("/nodes"))).toHaveLength(1);
  });

  test("fails clearly when multiple nodes exist and ATLAS_PVE_NODE is unset", async () => {
    const { c } = client({ "GET /nodes": data([{ node: "pve1" }, { node: "pve2" }]) }, { node: null });
    const err = await rejects(() => c.listCts());
    expect(err.message).toContain("multiple nodes (pve1, pve2)");
    expect(err.message).toContain("ATLAS_PVE_NODE");
    expect((err as ProxmoxError).problem).toBe("node");
  });

  test("fails clearly when no nodes are returned", async () => {
    const { c } = client({ "GET /nodes": data([]) }, { node: null });
    const err = await rejects(() => c.listCts());
    expect(err.message).toContain("no nodes");
  });
});

describe("reading CTs", () => {
  test("lists every CT sorted by ID", async () => {
    const { c, calls } = client({ "GET /nodes/pve/lxc": data(LXC_LIST) });
    const cts = await c.listCts();
    expect(cts.map((ct) => ct.vmid)).toEqual([201, 202, 207, 210]);
    expect(cts.find((ct) => ct.vmid === 207)).toEqual({
      vmid: 207,
      name: "gitea",
      status: "running",
      cpus: 1,
      cpu: 0,
      mem: LXC_LIST.find((r) => r.vmid === 207)!.mem as number,
      maxmem: 536870912,
      swap: 0,
      maxswap: 536870912,
      disk: 1610612736,
      maxdisk: 8589934592,
      uptime: LXC_LIST.find((r) => r.vmid === 207)!.uptime as number,
    });
    const call = calls[0]!;
    expect(call.url).toBe("https://192.0.2.10:8006/api2/json/nodes/pve/lxc");
    expect(call.headers.get("authorization")).toBe(`PVEAPIToken=atlas@pve!app=${SECRET}`);
    expect(call.init.tls).toEqual({ ca: CA });
    expect(call.init.redirect).toBe("error");
  });

  test("a stopped CT reads as stopped with zero uptime", async () => {
    const { c } = client({ "GET /nodes/pve/lxc": data([STOPPED_CT]) });
    expect(await c.listCts()).toEqual([expect.objectContaining({ vmid: 211, status: "stopped", uptime: 0, mem: 0 })]);
  });

  test("skips entries without a numeric vmid", async () => {
    const { c } = client({ "GET /nodes/pve/lxc": data([{ name: "?" }, STOPPED_CT, null]) });
    expect((await c.listCts()).map((ct) => ct.vmid)).toEqual([211]);
  });

  test("status of one CT", async () => {
    const { c, calls } = client({ "GET /nodes/pve/lxc/207/status/current": data(STATUS_207) });
    expect(await c.ctStatus(207)).toEqual(expect.objectContaining({ vmid: 207, name: "gitea", status: "running" }));
    expect(calls[0]!.method).toBe("GET");
  });

  test("rejects a bad CT id before any request", async () => {
    const { c, calls } = client({});
    for (const id of [0, 99, 1.5, -207, Number.NaN]) {
      await rejects(() => c.ctStatus(id));
    }
    expect(calls).toEqual([]);
  });
});

describe("host and CT details for the overview", () => {
  test("node status", async () => {
    const { c } = client({ "GET /nodes/pve/status": data(NODE_STATUS) });
    expect(await c.nodeStatus()).toEqual({
      cpu: 0,
      cpus: 8,
      cpuModel: "Example CPU @ 3.00GHz",
      memUsed: 8589934592,
      memTotal: 34359738368,
      uptime: 864000,
      pveVersion: "pve-manager/9.2.0/0123456789abcdef",
    });
  });

  test("local-lvm usage", async () => {
    const { c } = client({ "GET /nodes/pve/storage/local-lvm/status": data(STORAGE_STATUS) });
    expect(await c.storageStatus("local-lvm")).toEqual({
      storage: "local-lvm",
      type: "lvmthin",
      used: 107374182400,
      total: 429496729600,
      avail: 322122547200,
      active: true,
    });
    await rejects(() => c.storageStatus("../x"));
  });

  test("the storages, and which can hold containers", async () => {
    const { c } = client({
      "GET /nodes/pve/storage": data([{ storage: "local", content: "iso,vztmpl,backup" }, { storage: "local-zfs", content: "images,rootdir" }, { storage: "x y" }]),
    });
    expect(await c.storages()).toEqual([{ name: "local", guests: false }, { name: "local-zfs", guests: true }]);
  });

  test("the token's privileges, from every path, also those that don't propagate", async () => {
    const { c } = client({ "GET /access/permissions": data({ "/": { "Sys.Audit": 1 }, "/vms": { "Sys.Audit": 1, "VM.Audit": 0 } }) });
    expect([...(await c.privileges())].sort()).toEqual(["Sys.Audit", "VM.Audit"]);
    expect((await client({ "GET /access/permissions": data({}) }).c.privileges()).size).toBe(0);
  });

  test("CT IP from net0", async () => {
    const { c } = client({ "GET /nodes/pve/lxc/207/config": data(CONFIG_207) });
    expect(await c.ctIp(207)).toBe("192.0.2.207");
  });

  test("a DHCP CT has no fixed IP", async () => {
    const { c } = client({
      "GET /nodes/pve/lxc/207/config": data({ ...CONFIG_207, net0: "name=eth0,bridge=vmbr0,ip=dhcp,type=veth" }),
    });
    expect(await c.ctIp(207)).toBeNull();
  });
});

describe("VMs", () => {
  const FS = "GET /nodes/pve/qemu/301/agent/get-fsinfo";

  test("lists VMs by ID with their use and allocated size, without templates", async () => {
    const { c } = client({ "GET /nodes/pve/qemu": data(QEMU_LIST) });
    expect(await c.listVms()).toEqual([
      { vmid: 301, name: "nas", status: "running", cpus: 2, cpu: 0.02, mem: 2147483648, maxmem: 4294967296, maxdisk: 34359738368, uptime: 864000 },
      { vmid: 302, name: "windows", status: "stopped", cpus: 4, cpu: 0, mem: 0, maxmem: 8589934592, maxdisk: 274877906944, uptime: 0 },
    ]);
  });

  test("a VM never uses more memory than it has, also when Proxmox counts QEMU's own", async () => {
    const { c } = client({ "GET /nodes/pve/qemu": data([{ vmid: 301, status: "running", mem: 4400, maxmem: 4096 }]) });
    expect((await c.listVms())[0]).toMatchObject({ mem: 4096, maxmem: 4096 });
  });

  test("filesystems from the guest agent: one per device, the fullest first, no read-only images", async () => {
    const { c } = client({ [FS]: data(FSINFO) });
    expect(await c.vmFilesystems(301)).toEqual([
      { mount: "/srv", used: 95, total: 100 },
      { mount: "/", used: 8589934592, total: 32212254720 },
      { mount: "/boot/efi", used: 6291456, total: 130023424 },
    ]);
  });

  test("Windows volumes without a drive letter are left out", () => {
    const volume = (name: string, mountpoint: string) => ({ name, mountpoint, type: "NTFS", "used-bytes": 9, "total-bytes": 10 });
    expect(toFilesystems([volume("a", "C:\\"), volume("b", "System Reserved")]).map((f) => f.mount)).toEqual(["C:\\"]);
  });

  test("a missing agent and a missing privilege can be told apart", async () => {
    const off = client({ [FS]: pveError(500, "No QEMU guest agent configured") });
    expect(((await rejects(() => off.c.vmFilesystems(301))) as ProxmoxError).status).toBe(500);
    const denied = client({ [FS]: pveError(403, "Permission check failed (/vms/301, VM.GuestAgent.Audit)") });
    expect(((await rejects(() => denied.c.vmFilesystems(301))) as ProxmoxError).status).toBe(403);
  });

  test("an agent that doesn't know the command is an error, not an empty disk", async () => {
    const { c } = client({ [FS]: data({ result: { error: { class: "CommandNotFound", desc: "not found" } } }) });
    await rejects(() => c.vmFilesystems(301));
  });

  test("a bad VM id never reaches Proxmox", async () => {
    const { c, calls } = client({});
    await rejects(() => c.vmFilesystems(1));
    expect(calls).toEqual([]);
  });
});

describe("history", () => {
  // Shapes from Proxmox's rrddata: rows without a value leave the field out.
  test("a CT's hour, with a gap while it was off", async () => {
    const { c, calls } = client({
      "GET /nodes/pve/lxc/207/rrddata?timeframe=hour&cf=AVERAGE": data([
        { time: 1_800_000_000, maxcpu: 2, cpu: 0.25, mem: 1000, maxmem: 4000 },
        { time: 1_800_000_060, maxcpu: 2, maxmem: 4000 },
        { time: 1_800_000_120, cpu: 0, mem: 500.4 },
      ]),
    });
    expect(await c.history(207, "hour")).toEqual([
      { at: 1_800_000_000_000, cpu: 0.25, mem: 1000 },
      { at: 1_800_000_060_000, cpu: null, mem: null },
      { at: 1_800_000_120_000, cpu: 0, mem: 500 },
    ]);
    expect(calls[0]!.method).toBe("GET");
  });

  test("a VM's, never with more memory than it has", async () => {
    const { c } = client({
      "GET /nodes/pve/qemu/301/rrddata?timeframe=hour&cf=AVERAGE": data([
        { time: 1_800_000_000, cpu: 0.25, mem: 4100, maxmem: 4000 },
        { time: 1_800_000_060, maxmem: 4000 },
        { time: 1_800_000_120, cpu: 0.5, mem: 3000 },
      ]),
    });
    expect(await c.history(301, "hour", "qemu")).toEqual([
      { at: 1_800_000_000_000, cpu: 0.25, mem: 4000 },
      { at: 1_800_000_060_000, cpu: null, mem: null },
      { at: 1_800_000_120_000, cpu: 0.5, mem: 3000 },
    ]);
  });

  test("the host names its memory differently", async () => {
    const { c } = client({
      "GET /nodes/pve/rrddata?timeframe=week&cf=AVERAGE": data([{ time: 1_800_000_000, cpu: 0.1, memused: 7, memtotal: 9 }]),
    });
    expect(await c.history(null, "week")).toEqual([{ at: 1_800_000_000_000, cpu: 0.1, mem: 7 }]);
  });

  test("a day of minutes becomes 5-minute averages", () => {
    const start = 1_800_000_000;
    const rows = Array.from({ length: 1440 }, (_, i) => ({ time: start + i * 60, cpu: (i % 5) / 10, mem: 100 }));
    const points = toHistory(rows, "day", "mem");
    expect(points).toHaveLength(288);
    expect(points[0]).toEqual({ at: start * 1000, cpu: expect.closeTo(0.2), mem: 100 });
  });

  test("drops rows it can't place or that are older than the range", () => {
    const rows = [null, { cpu: 1 }, { time: "x" }, { time: 1_799_990_000, cpu: 1 }, { time: 1_800_000_000, cpu: "NaN", mem: null }];
    expect(toHistory(rows, "hour", "mem")).toEqual([{ at: 1_800_000_000_000, cpu: null, mem: null }]);
    expect(toHistory([], "hour", "mem")).toEqual([]);
  });

  test("rejects a bad range or CT id before any request", async () => {
    const { c, calls } = client({});
    await rejects(() => c.history(207, "year" as "week"));
    await rejects(() => c.history(99, "day"));
    expect(calls).toEqual([]);
  });

  test("an answer that isn't a list is an error", async () => {
    const { c } = client({ "GET /nodes/pve/rrddata?timeframe=day&cf=AVERAGE": data({}) });
    expect((await rejects(() => c.history(null, "day"))).message).toBe("Proxmox history is not an array");
  });
});

describe("power", () => {
  test.each(["start", "shutdown", "stop", "reboot"] as const)("%s POSTs and returns the task ID", async (action) => {
    const { c, calls } = client({ [`POST /nodes/pve/lxc/207/status/${action}`]: data(UPID_STOP) });
    expect(await c.power(207, action)).toBe(UPID_STOP);
    expect(calls[0]!.method).toBe("POST");
    expect(calls[0]!.init.body).toBeInstanceOf(URLSearchParams);
  });

  test.each(["shutdown", "stop", "reboot"] as const)("refuses to %s Atlas's own CT", async (action) => {
    const { c, calls } = client({});
    const err = await rejects(() => c.power(211, action));
    expect(err).toBeInstanceOf(PowerGuardError);
    expect((err as PowerGuardError).code).toBe("self");
    expect(calls).toEqual([]);
  });

  test("starting Atlas's own CT is allowed", async () => {
    const { c } = client({ "POST /nodes/pve/lxc/211/status/start": data(UPID_STOP) });
    expect(await c.power(211, "start")).toBe(UPID_STOP);
  });

  test.each(["shutdown", "stop", "reboot"] as const)("%s on a critical CT needs a second confirm", async (action) => {
    const { c, calls } = client({ [`POST /nodes/pve/lxc/201/status/${action}`]: data(UPID_STOP) });
    const err = await rejects(() => c.power(201, action));
    expect(err).toBeInstanceOf(PowerGuardError);
    expect((err as PowerGuardError).code).toBe("confirm-required");
    expect(err.message).toBe("CT 201 is marked as critical. Other services may stop working while it's down.");
    expect(calls).toEqual([]);
    expect(await c.power(201, action, { confirmOutage: true })).toBe(UPID_STOP);
    expect(calls).toHaveLength(1);
  });

  test("checkPowerGuard can be asked up front (for the UI)", () => {
    expect(() => checkPowerGuard(POWER, 201, "start")).not.toThrow();
    expect(() => checkPowerGuard(POWER, 207, "stop")).not.toThrow();
    expect(() => checkPowerGuard(POWER, 201, "reboot")).toThrow(PowerGuardError);
    expect(() => checkPowerGuard(POWER, 211, "reboot", true)).toThrow(PowerGuardError);
    const none = { selfCt: null, criticalCts: [] };
    for (const id of [201, 211]) expect(() => checkPowerGuard(none, id, "stop")).not.toThrow();
  });

  test("an unknown action is refused", async () => {
    const { c, calls } = client({});
    await rejects(() => c.power(207, "destroy" as "stop"));
    expect(calls).toEqual([]);
  });

  test("a response that isn't a task ID is an error", async () => {
    const { c } = client({ "POST /nodes/pve/lxc/207/status/stop": data(null) });
    const err = await rejects(() => c.power(207, "stop"));
    expect(err.message).toBe("Proxmox sent no task ID for stop CT 207");
  });
});

describe("tasks", () => {
  const upid = TASK_DONE.upid as string;
  const path = `GET /nodes/pve/tasks/${encodeURIComponent(upid)}/status`;

  test("reads a finished task", async () => {
    const { c, calls } = client({ [path]: data(TASK_DONE) });
    expect(await c.taskStatus(upid)).toEqual({ upid, type: "vzstart", status: "stopped", exitstatus: "OK", ok: true });
    expect(calls[0]!.url).toContain("UPID%3Apve%3A00001234");
  });

  test("a failed task is not ok and keeps Proxmox's reason", async () => {
    const { c } = client({ [path]: data(TASK_FAILED) });
    const t = await c.taskStatus(upid);
    expect(t.ok).toBe(false);
    expect(t.exitstatus).toBe("startup for container '210' failed");
  });

  test("waitForTask polls until the task stops", async () => {
    const replies = [TASK_RUNNING, TASK_RUNNING, TASK_DONE];
    const { c, calls } = client({ [path]: () => Response.json({ data: replies.shift() }) });
    const slept: number[] = [];
    const t = await c.waitForTask(upid, { intervalMs: 500, sleep: async (ms) => void slept.push(ms) });
    expect(t.ok).toBe(true);
    expect(calls).toHaveLength(3);
    expect(slept).toEqual([500, 500]);
  });

  test("waitForTask gives up after its timeout", async () => {
    const { c } = client({ [path]: data(TASK_RUNNING) });
    const err = await rejects(() =>
      c.waitForTask(upid, { timeoutMs: 2000, intervalMs: 1000, sleep: async () => {} }),
    );
    expect(err).toBeInstanceOf(ProxmoxError);
    expect(err.message).toBe("task still running after 2 s");
  });

  test("rejects a malformed task ID before any request", async () => {
    const { c, calls } = client({});
    await rejects(() => c.taskStatus("UPID:pve:../../x"));
    expect(calls).toEqual([]);
  });
});

describe("errors never leak the token", () => {
  const route = "GET /nodes/pve/lxc";

  test.each([
    [
      "bad token",
      pveError(401, "authentication failure"),
      401,
      "Proxmox rejected the API token: authentication failure",
    ],
    [
      "missing privilege",
      pveError(403, "Permission check failed (/vms/207, VM.PowerMgmt)"),
      403,
      "Proxmox HTTP 403: Permission check failed (/vms/207, VM.PowerMgmt)",
    ],
    [
      "parameter errors in the body",
      pveError(400, "Parameter verification failed.", { data: null, errors: { vmid: "invalid format\n" } }),
      400,
      "Proxmox HTTP 400: Parameter verification failed.; vmid: invalid format",
    ],
    [
      "server error with an HTML body",
      () => new Response("<html>oops</html>", { status: 500, statusText: "Internal Server Error" }),
      500,
      "Proxmox HTTP 500: Internal Server Error",
    ],
    ["OK but not JSON", () => new Response("<html>"), 200, "Proxmox sent a response that is not JSON"],
    ["OK without data", () => Response.json({}), 200, "Proxmox sent a response without data"],
    [
      "network error",
      () => {
        throw new TypeError("fetch failed");
      },
      0,
      "cannot reach Proxmox at 192.0.2.10:8006",
    ],
    [
      "certificate error",
      () => {
        throw new TypeError("self signed certificate");
      },
      0,
      "cannot reach Proxmox at 192.0.2.10:8006 (self signed certificate)",
    ],
  ])("%s", async (_name, handler, status, message) => {
    const { c } = client({ [route]: handler as Handler });
    const err = await rejects(() => c.listCts());
    expect(err).toBeInstanceOf(ProxmoxError);
    expect((err as ProxmoxError).status).toBe(status);
    expect(err.message).toBe(message);
  });

  test("timeout", async () => {
    const { c } = client(
      {
        [route]: ({ init }) =>
          new Promise<Response>((_, reject) => {
            init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
          }),
      },
      { timeoutMs: 50 },
    );
    const err = await rejects(() => c.listCts());
    expect(err.message).toBe("Proxmox did not answer within 0.05 s");
    expect((err as ProxmoxError).problem).toBe("unreachable");
  });
});

// Real TLS against a local server, to prove the CA pin works on this Bun:
// the right chain passes, a self-signed cert for the same IP is refused.
// Certificates are generated with openssl for each run; nothing is committed.
describe("TLS verification against the cluster CA", () => {
  let dir: string;
  let ca: string;
  let good: ReturnType<typeof Bun.serve>;
  let evil: ReturnType<typeof Bun.serve>;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "atlas-tls-"));
    const sh = (cmd: string[]) => {
      const p = Bun.spawnSync(cmd, { cwd: dir, stderr: "pipe" });
      if (p.exitCode !== 0) throw new Error(`${cmd.join(" ")}: ${p.stderr.toString()}`);
    };
    const subj = (cn: string) => ["-subj", `/CN=${cn}`];
    const key = (name: string) => ["-newkey", "rsa:2048", "-nodes", "-keyout", `${name}.key`];
    sh(["openssl", "req", "-x509", ...key("ca"), "-out", "ca.pem", "-days", "1", ...subj("Test PVE CA")]);
    sh(["openssl", "req", ...key("node"), "-out", "node.csr", ...subj("pve.local")]);
    await Bun.write(join(dir, "ext"), "subjectAltName=IP:127.0.0.1,DNS:pve\n");
    sh(["openssl", "x509", "-req", "-in", "node.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial"]
      .concat(["-out", "node.pem", "-days", "1", "-extfile", "ext"]));
    sh(["openssl", "req", "-x509", ...key("evil"), "-out", "evil.pem", "-days", "1", ...subj("evil")]
      .concat(["-addext", "subjectAltName=IP:127.0.0.1"]));
    ca = await Bun.file(join(dir, "ca.pem")).text();
    const serve = (name: string) =>
      Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        tls: { cert: Bun.file(join(dir, `${name}.pem`)), key: Bun.file(join(dir, `${name}.key`)) },
        fetch: () => Response.json({ data: [STOPPED_CT] }),
      });
    good = serve("node");
    evil = serve("evil");
  });

  afterAll(() => {
    good?.stop(true);
    evil?.stop(true);
    rmSync(dir, { recursive: true, force: true });
  });

  const real = (port: number) =>
    createProxmoxClient({
      baseUrl: `https://127.0.0.1:${port}`,
      node: "pve",
      tokenId: "atlas@pve!app",
      tokenSecret: SECRET,
      ca,
      power: POWER,
    });

  test("the node cert signed by the CA is accepted", async () => {
    expect((await real(good.port!).listCts()).map((c) => c.vmid)).toEqual([211]);
  });

  test("a different cert for the same address is refused when CA is set", async () => {
    const err = await rejects(() => real(evil.port!).listCts());
    expect(err).toBeInstanceOf(ProxmoxError);
    expect(err.message).toBe(`cannot reach Proxmox at 127.0.0.1:${evil.port} (self signed certificate)`);
    expect((err as ProxmoxError).problem).toBe("certificate");
  });

  test("a self-signed cert is accepted when no CA is set (default LAN mode)", async () => {
    const c = createProxmoxClient({
      baseUrl: `https://127.0.0.1:${evil.port}`,
      node: "pve",
      tokenId: "atlas@pve!app",
      tokenSecret: SECRET,
      ca: null,
      power: POWER,
    });
    expect((await c.listCts()).map((x) => x.vmid)).toEqual([211]);
  });
});
