import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AtlasCtlView, CtView, ImageView, SetupItem, VmView } from "./api-types";
import { loadConfig, tlsState } from "./config";
import { agentCommand, PRIVILEGES, type SetupFacts, setupConfig, setupItems, tokenCommands } from "./setup";

const ctl = (state: AtlasCtlView["state"], reason: string | null = null): AtlasCtlView => ({ state, reason, checkedAt: 1, pairedAt: null });
const image = (over: Partial<ImageView> = {}) => ({ container: "app", image: "nginx:stable", status: "up-to-date", reason: null, ...over }) as ImageView;
const ct = (id: number, images: ImageView[] | null) => ({ id, name: `ct${id}`, managed: images && { images } }) as CtView;
const vm = (id: number, usage: VmView["usage"]) => ({ id, name: `vm${id}`, usage }) as VmView;

/** Everything set up, with `over` on top. */
const facts = (over: Partial<SetupFacts> = {}, env: Record<string, string> = {}): SetupFacts => ({
  config: setupConfig(loadConfig({ ATLAS_DATA_DIR: "/nonexistent", ATLAS_PVE_URL: "https://192.0.2.10:8006", ...env })),
  proxmox: { setUp: true, error: null, problem: null, version: "pve-manager/9.2.32" },
  privileges: new Set(Object.keys(PRIVILEGES)),
  storage: { name: "local-lvm", active: true, others: null },
  atlasCtl: ctl("current"),
  ctlProblem: null,
  inventoryError: null,
  lastCheck: 1,
  selfCt: 211,
  cts: [ct(201, [image()]), ct(211, [image({ image: "ghcr.io/johnnymayodev/atlas:v0" })])],
  vms: [vm(301, "live")],
  ...over,
});
const item = (id: string, f: SetupFacts) => setupItems(f).find((i) => i.id === id);
const fix = (i: SetupItem | undefined) => (i?.steps ?? []).map((s) => [s.text, s.code].filter(Boolean).join("\n")).join("\n");
const proxmoxDown = (error: string, problem: SetupFacts["proxmox"]["problem"]) => ({ setUp: true, error, problem, version: null });

describe("setup checks", () => {
  test("nothing to do when all is set up", () => {
    const items = setupItems(facts());
    expect(items.map((i) => [i.id, i.state])).toEqual([
      ["proxmox", "ok"], ["permissions", "ok"], ["storage", "ok"], ["atlas-ctl", "ok"], ["containers", "ok"],
      ["registries", "ok"], ["own-container", "ok"], ["vm-disks", "ok"],
    ]);
  });

  test("a first start only asks for the Proxmox connection", () => {
    const items = setupItems(facts({
      proxmox: { setUp: false, error: "Proxmox isn't set up: ATLAS_PVE_URL is missing", problem: null, version: null },
      privileges: null, storage: { name: "local-lvm", active: null, others: null },
      atlasCtl: ctl("not-set-up"), lastCheck: null, selfCt: null, cts: [], vms: [],
    }));
    expect(items.filter((i) => i.state === "attention").map((i) => i.id)).toEqual(["proxmox"]);
    expect(items[0]!.detail).toContain("ATLAS_PVE_URL is missing.");
    expect(fix(items[0])).toContain(tokenCommands("atlas@pve!app"));
    expect(items.slice(1).every((i) => i.state === "unknown")).toBe(true);
  });

  test("whatever needs someone says what to do, and nothing else does", () => {
    const broken: Partial<SetupFacts>[] = [
      { proxmox: proxmoxDown("cannot reach Proxmox at 192.0.2.10:8006", "unreachable") },
      { proxmox: proxmoxDown("Proxmox rejected the API token: no such token", "token") },
      { proxmox: proxmoxDown("cannot reach Proxmox (certificate)", "certificate") },
      { proxmox: proxmoxDown("Proxmox has multiple nodes (a, b); set ATLAS_PVE_NODE", "node") },
      { proxmox: proxmoxDown("Proxmox HTTP 403: no", "forbidden") },
      { privileges: new Set() },
      { storage: { name: "local-lvm", active: null, others: [] } },
      { storage: { name: "nfs", active: false, others: null } },
      { atlasCtl: ctl("outdated") },
      { atlasCtl: ctl("not-set-up", "atlas-ctl isn't set up: no SSH key at /data/ssh/id_ed25519"), ctlProblem: "broken" },
      ...(["host-key", "key-refused", null] as const).map((ctlProblem) => ({ atlasCtl: ctl("unreachable", "no"), ctlProblem })),
      { inventoryError: { message: "/etc/atlas/cts.conf line 12: unknown key foo", config: true } },
      { inventoryError: { message: "atlas-ctl did not finish within 120 s", config: false } },
      { selfCt: null },
    ];
    for (const over of broken) {
      const items = setupItems(facts(over));
      const needed = items.filter((i) => i.state === "attention");
      expect(needed).toHaveLength(1);
      for (const i of items) expect(i.steps.length > 0).toBe(i.state === "attention" || i.state === "optional");
      // The page puts the button into the step that names it.
      for (const i of items) {
        const named = i.steps.filter((s) => /\*\*(Show the command|Enable updates)\*\*/.test(s.text));
        expect(named).toHaveLength(i.action ? 1 : 0);
        if (i.action) expect(named[0]!.text).toContain(`**${i.action.label}**`);
      }
    }
  });

  test("missing privileges: the setup command adds them, or the commands for just those", () => {
    const env = { ATLAS_PVE_TOKEN_ID: "me@pam!lan" };
    const privileges = new Set(["VM.Audit", "Datastore.Audit"]);
    const commands = `pveum role modify AtlasOps --append 1 --privs "VM.PowerMgmt,Sys.Audit"
pveum acl modify / --users me@pam --roles AtlasOps
pveum acl modify / --tokens 'me@pam!lan' --roles AtlasOps`;
    const p = item("permissions", facts({ privileges }, env));
    expect(p?.detail).toBe("The token lacks VM.PowerMgmt and Sys.Audit, so Atlas can't start, stop and reboot containers or read the host's status.");
    expect(p?.action?.dialog).toBe("ctl");
    expect(fix(p)).toContain(commands);
    // Not paired: that command would also let Atlas into the host, which nobody asked for here.
    const alone = item("permissions", facts({ privileges, atlasCtl: ctl("not-set-up") }, env));
    expect(alone?.action).toBeNull();
    expect(alone?.steps[0]?.code).toBe(commands);
  });

  test("a 403 is explained once, by the privileges", () => {
    const f = facts({ proxmox: proxmoxDown("Proxmox HTTP 403: Permission check failed", "forbidden"), privileges: new Set(["VM.Audit"]) });
    expect(item("proxmox", f)?.state).toBe("ok");
    expect(item("permissions", f)?.state).toBe("attention");
  });

  test("a token ID that isn't one never gets into a command", () => {
    expect(tokenCommands("x'; rm -rf / #")).toBe(tokenCommands("atlas@pve!app"));
  });

  test("a storage that isn't there: suggests one that holds containers", () => {
    const s = item("storage", facts({ storage: { name: "local-lvm", active: null, others: [{ name: "local", guests: false }, { name: "local-zfs", guests: true }] } }));
    expect(s?.detail).toContain("no storage called local-lvm");
    expect(fix(s)).toContain("ATLAS_PVE_STORAGE: local-zfs");
    expect(item("storage", facts({ storage: { name: "local-lvm", active: null, others: null } }))?.state).toBe("unknown");
  });

  test("a pinned host key from the compose file is what to change, not the setup command", () => {
    const over = { atlasCtl: ctl("unreachable", "the host key doesn't match"), ctlProblem: "host-key" } as const;
    expect(item("atlas-ctl", facts(over))?.action?.dialog).toBe("ctl");
    const pinned = item("atlas-ctl", facts(over, { ATLAS_SSH_HOST_KEY: `SHA256:${"A".repeat(43)}` }));
    expect(pinned?.action).toBeNull();
    expect(fix(pinned)).toContain("ATLAS_SSH_HOST_KEY");
  });

  test("registries: only when none could be reached", () => {
    const away = image({ status: "unknown", reason: "cannot reach ghcr.io" });
    expect(item("registries", facts({ cts: [ct(201, [away]), ct(211, [away])] }))?.state).toBe("attention");
    expect(item("registries", facts({ cts: [ct(201, [away]), ct(211, [image()])] }))?.state).toBe("ok");
    const secret = image({ status: "unknown", reason: "ghcr.io refused anonymous access to me/app (private or missing)" });
    expect(item("registries", facts({ cts: [ct(201, [secret]), ct(211, [secret])] }))?.state).toBe("ok");
  });

  test("VM disks: the privilege from Proxmox 9 on, then the agents", () => {
    const vms = [vm(301, "no-permission"), vm(302, "stopped")];
    for (const [state, dialog] of [["current", "ctl"], ["not-set-up", undefined]] as const) {
      const i = item("vm-disks", facts({ vms, atlasCtl: ctl(state) }));
      expect(fix(i)).toContain(agentCommand);
      expect(i?.action?.dialog).toBe(dialog);
    }
    expect(item("vm-disks", facts({ vms, proxmox: { setUp: true, error: null, problem: null, version: "pve-manager/8.4.1" } }))).toBeUndefined();
    expect(item("vm-disks", facts({ vms: [vm(301, "live"), vm(302, "no-agent")] }))).toMatchObject({ state: "optional", detail: expect.stringContaining("vm302 (VM 302)") });
    // apt in a VM goes through the same agent.
    expect(item("vm-disks", facts({ vms: [vm(302, "no-agent")] }))?.detail).toContain("update their packages");
    expect(item("vm-disks", facts({ vms: [vm(302, "stopped")] }))).toBeUndefined();
  });

  test("what's only nice to have is optional", () => {
    expect(item("atlas-ctl", facts({ atlasCtl: ctl("not-set-up") }))?.state).toBe("optional");
    expect(item("own-container", facts({ cts: [ct(201, [image()]), ct(211, null)] }))?.state).toBe("optional");
    expect(item("containers", facts({ cts: [ct(201, null)] }))?.state).toBe("optional");
  });

  test("HTTPS with a file missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "atlas-tls-"));
    const [cert, key] = [join(dir, "cert.pem"), join(dir, "key.pem")];
    expect(tlsState({ port: 1, publicPort: 1, certPath: cert, keyPath: key, explicit: false })).toBe("off");
    expect(item("https", facts({}, { ATLAS_TLS_CERT: cert, ATLAS_TLS_KEY: key }))?.state).toBe("attention");
    writeFileSync(cert, "");
    expect(tlsState({ port: 1, publicPort: 1, certPath: cert, keyPath: key, explicit: false })).toBe("incomplete");
    writeFileSync(key, "");
    expect(item("https", facts({}, { ATLAS_TLS_CERT: cert, ATLAS_TLS_KEY: key }))?.state).toBe("ok");
  });

  // So a new privilege can't end up in only one of the two.
  test("the guide has the same commands", () => {
    const guide = readFileSync(join(import.meta.dir, "../../docs/host-setup.md"), "utf8");
    expect(guide).toContain(tokenCommands("atlas@pve!app"));
    expect(guide).toContain(agentCommand);
  });
});
