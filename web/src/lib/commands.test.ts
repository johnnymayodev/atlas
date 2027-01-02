import { describe, expect, test } from "bun:test";
import type { CtView, ImageView, VmView } from "../../../server/src/api-types";
import { findCommands } from "./commands";

const GiB = 1024 ** 3;
const image = (container: string, ref: string): ImageView => ({
  container, image: ref, imageId: "sha256:a", state: "running", health: null, status: "up-to-date", remoteDigest: null, reason: null,
});
type Managed = NonNullable<CtView["managed"]> & Pick<CtView, "job" | "restore">;
const ct = (id: number, name: string, what: Partial<Managed> | null = null, over: Partial<CtView> = {}): CtView => {
  const { job = null, restore = null, ...managed } = what ?? {};
  return {
    id, name, ip: `192.0.2.${id}`, status: "running", cpu: 0, cpus: 1, mem: 1, maxmem: 2, disk: 1, maxdisk: 2, uptime: 1, self: false, outageWarning: null, job, restore,
    managed: what && {
      recipe: "compose", freeBytes: 5 * GiB, minFreeGib: 2, restoreMethod: "snapshot", quiesce: false, updates: 0, images: [], ...managed,
    },
    ...over,
  };
};
const job = (status: string) => ({ kind: "update" as const, status, started: 1, finished: null, message: "", resolution: null });
const restore = { kind: "snapshot" as const, name: "atlas_1", created: 1 };

const cts = [
  ct(201, "proxy", { updates: 1, images: [image("nginx", "nginx:stable")] }),
  ct(206, "paperless", { images: [image("paperless_web", "paperless-ngx:latest"), image("paperless_db", `postgres:17-alpine@sha256:${"a".repeat(64)}`)] }),
  ct(207, "gitea", { images: [image("gitea", "gitea/gitea:1")] }),
  ct(208, "old-gitea"),
];
const none: ReadonlySet<number> = new Set();
/** `Group: label, label` per group. */
const find = (query: string, list = cts, powering = none) =>
  Object.fromEntries(findCommands(list, [], powering, query).map((g) => [g.label, g.items.map((i) => i.label)]));

describe("quick search", () => {
  test("without a query it lists containers and pages, but no actions", () => {
    expect(find("  ")).toEqual({
      Containers: ["proxy", "paperless", "gitea", "old-gitea"],
      Pages: ["Guests", "Updates", "Activity", "Host", "Settings"],
    });
  });

  test("finds a container by name, ID and address, best match first", () => {
    expect(find("GIT").Containers).toEqual(["gitea", "old-gitea"]);
    expect(find("gitea", [...cts].reverse()).Containers).toEqual(["gitea", "old-gitea"]);
    expect(find("206").Containers).toEqual(["paperless"]);
    expect(find("ct 206").Containers).toEqual(["paperless"]);
    expect(find("192.0.2.201").Containers).toEqual(["proxy"]);
  });

  test("finds a container by image and says which one", () => {
    const [group, ...rest] = findCommands(cts, [], none, "postgres");
    expect(rest).toEqual([]);
    expect(group?.items).toMatchObject([{ label: "paperless", detail: "postgres:17-alpine", path: "/ct/206" }]);
    expect(findCommands(cts, [], none, "paperless")[0]?.items).toMatchObject([{ detail: "CT 206, 192.0.2.206" }]);
  });

  test("every word has to match", () => {
    expect(find("update proxy")).toEqual({ Actions: ["Update proxy"] });
    expect(find("proxy nonsense")).toEqual({});
  });

  test("knows other words for power actions", () => {
    expect(find("restart gitea").Actions).toEqual(["Reboot gitea", "Reboot old-gitea"]);
    expect(find("turn off proxy").Actions).toEqual(["Shut down proxy"]);
  });

  test("finds the guests by what they are, too", () => {
    for (const query of ["guests", "containers", "vms", "virtual machines"]) expect(find(query)).toEqual({ Pages: ["Guests"] });
  });

  test("finds a VM by name and ID, without actions", () => {
    const vm = (id: number, name: string, status = "running") => ({ id, name, status }) as VmView;
    const vms = [vm(303, "nas"), vm(304, "", "stopped")];
    expect(findCommands(cts, vms, none, "nas")).toEqual([
      { label: "Virtual machines", items: [{ type: "vm", id: "vm-303", label: "nas", path: "/vm/303", detail: "VM 303" }] },
    ]);
    expect(findCommands([], vms, none, "vm 304")[0]?.items).toMatchObject([{ label: "VM 304", detail: "VM 304, stopped" }]);
    expect(findCommands(cts, vms, none, "").map((g) => g.label)).toEqual(["Containers", "Virtual machines", "Pages"]);
  });

  test("an action is only a request, for the confirm dialog", () => {
    expect(findCommands(cts, [], none, "force stop proxy")).toMatchObject([
      { label: "Actions", items: [{ type: "action", action: { kind: "power", id: 201, action: "stop" } }] },
    ]);
  });
});

describe("quick search offers only what a container allows", () => {
  const power = ["Reboot x", "Shut down x", "Force stop x"];
  test.each<[string, string[], CtView, ReadonlySet<number>?]>([
    ["a running one", power, ct(1, "x")],
    ["a stopped one", ["Start x"], ct(1, "x", null, { status: "stopped" })],
    ["Atlas's own", [], ct(1, "x", null, { self: true })],
    ["one Proxmox can't be asked about", [], ct(1, "x", null, { status: null })],
    ["a busy one", [], ct(1, "x", { updates: 1, restore, job: job("running") })],
    ["one with a power task running", [], ct(1, "x", { updates: 1 }), new Set([1])],
    ["one with an update", ["Update x", ...power], ct(1, "x", { updates: 1 })],
    ["one low on disk", power, ct(1, "x", { updates: 1, freeBytes: GiB })],
    ["a stopped one with an update", ["Start x"], ct(1, "x", { updates: 1 }, { status: "stopped" })],
    ["a healthy update", ["Roll back x", "Keep update of x", ...power], ct(1, "x", { restore, job: job("healthy") })],
    ["a failed update", ["Roll back x", "Keep x as it is", ...power], ct(1, "x", { restore, job: job("failed") })],
    ["a rollback with its restore point left", ["Delete restore point of x", ...power], ct(1, "x", { restore, job: job("rolled-back") })],
  ])("%s", (_, labels, view, powering = none) => {
    expect(find("x", [view], powering).Actions ?? []).toEqual(labels);
  });
});
