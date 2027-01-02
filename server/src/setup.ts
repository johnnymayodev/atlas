// What has to be set up outside Atlas (on the Proxmox host, in the compose
// file, in cts.conf), whether it is, and how to fix it. Settings lists all of
// it, and what needs someone also shows above every page. People don't read
// release notes: whatever a new version needs outside Atlas gets a check here.
// Only looks at what ops.ts found. See "Setup checks" in docs/api.md.
import type { AtlasCtlView, CtView, SetupItem, SetupStep, VmView } from "./api-types";
import { type Config, tlsState } from "./config";
import { TOKEN_ID_RE } from "./proxmox";

/** What the token can't do without, and what stops working without it. The same as in docs/host-setup.md. */
export const PRIVILEGES = {
  "VM.Audit": "list containers and VMs",
  "VM.PowerMgmt": "start, stop and reboot containers",
  "Sys.Audit": "read the host's status",
  "Datastore.Audit": "read how full the storage is",
} as const;
const REQUIRED = Object.keys(PRIVILEGES) as (keyof typeof PRIVILEGES)[];
/** Lets Atlas ask guest agents how full VM disks are. From Proxmox VE 9. */
export const AGENT_PRIVILEGE = "VM.GuestAgent.Audit";

/** The settings the checks and their fixes need. No secrets. */
export type SetupConfig = {
  tokenId: string;
  /** From ATLAS_PVE_NODE. */
  node: string | null;
  caPath: string;
  ssh: { host: string | null; port: number; user: string; hostKeyFromEnv: boolean };
  tls: { state: "on" | "off" | "incomplete"; certPath: string; keyPath: string };
};

export function setupConfig(config: Config): SetupConfig {
  const { proxmox, ssh, tls } = config;
  return {
    tokenId: proxmox.tokenId,
    node: proxmox.node,
    caPath: proxmox.caPath,
    ssh: { host: ssh.host, port: ssh.port, user: ssh.user, hostKeyFromEnv: ssh.hostKey !== null },
    tls: { state: tlsState(tls), certPath: tls.certPath, keyPath: tls.keyPath },
  };
}

export type SetupFacts = {
  config: SetupConfig;
  proxmox: {
    setUp: boolean;
    /** Why Proxmox couldn't be read. */
    error: string | null;
    /** What's wrong, where Atlas can tell. */
    problem: "token" | "forbidden" | "unreachable" | "certificate" | "node" | null;
    version: string | null;
  };
  /** What the token may do anywhere. Null when Proxmox didn't say. */
  privileges: ReadonlySet<string> | null;
  storage: {
    name: string;
    /** Null when it couldn't be read. */
    active: boolean | null;
    /** The storages Proxmox has, asked when `name` couldn't be read. Null when they couldn't be either. */
    others: { name: string; guests: boolean }[] | null;
  };
  atlasCtl: AtlasCtlView;
  /** What's wrong with it, where Atlas can tell. */
  ctlProblem: "host-key" | "key-refused" | "broken" | null;
  /** Why the last look at the containers failed. Null when it worked, or there was none since Atlas started. */
  inventoryError: { message: string; config: boolean } | null;
  lastCheck: number | null;
  selfCt: number | null;
  cts: CtView[];
  vms: VmView[];
};

/** The published image, as the setup script looks for it too. */
const ATLAS_IMAGE = /(^|\/)johnnymayodev\/atlas(:|@|$)/;
const COMPOSE_UP: SetupStep = { text: "In the folder of Atlas's `docker-compose.yml`, apply the change:", code: "docker compose up -d" };
const CHECK_AGAIN: SetupStep = { text: "Press **Check again** on this page." };

const SHOW_COMMAND = { dialog: "ctl", label: "Show the command" } as const;
const ADD_PERMISSIONS: SetupStep = { text: "Press **Show the command** and run that as root on your Proxmox host. It's the setup command, and it adds what's missing to the role `AtlasOps`." };

/** An error as a sentence: a capital first and a full stop last. */
const sentence = (text: string) => `${text[0]?.toUpperCase() ?? ""}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;
const list = (items: string[], word = "and") => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} ${word} ${items.at(-1)}`);

const grantCommands = (tokenId: string) =>
  `pveum acl modify / --users ${tokenId.split("!")[0]} --roles AtlasOps
pveum acl modify / --tokens '${tokenId}' --roles AtlasOps`;

/** Makes the role, the user and the token. Also in docs/host-setup.md. */
export function tokenCommands(tokenId: string): string {
  // It goes into a shell command, so only an ID that Proxmox could have.
  const id = TOKEN_ID_RE.test(tokenId) ? tokenId : "atlas@pve!app";
  const [user, name] = id.split("!");
  return `pveum role add AtlasOps --privs "${REQUIRED.join(",")}"
pveum user add ${user} --comment "Atlas"
pveum acl modify / --users ${user} --roles AtlasOps
pveum user token add ${user} ${name} --privsep 1
pveum acl modify / --tokens '${id}' --roles AtlasOps`;
}

export const agentCommand = `pveum role modify AtlasOps --append 1 --privs ${AGENT_PRIVILEGE}`;

/** Every check that applies here, in the order to fix them. */
export function setupItems(f: SetupFacts): SetupItem[] {
  const items = [proxmox(f), permissions(f), storage(f), atlasCtl(f), containers(f), registries(f), ownCt(f), vmDisks(f), https(f)];
  return items.filter((i) => i !== null);
}

const ok = (id: string, title: string, detail: string): SetupItem => ({ id, title, state: "ok", detail, steps: [], action: null });
const unknown = (id: string, title: string, detail: string): SetupItem => ({ ...ok(id, title, detail), state: "unknown" });
const attention = (id: string, title: string, detail: string, steps: SetupStep[], action: SetupItem["action"] = null): SetupItem => ({
  id, title, state: "attention", detail, steps, action,
});
const optional = (...args: Parameters<typeof attention>): SetupItem => ({ ...attention(...args), state: "optional" });

const missing = (f: SetupFacts) => (f.privileges ? REQUIRED.filter((p) => !f.privileges!.has(p)) : []);

function proxmox(f: SetupFacts): SetupItem {
  const id = "proxmox";
  const title = "Proxmox connection";
  const { setUp, error, problem } = f.proxmox;
  if (!setUp) {
    if (error?.includes("cluster CA")) {
      return attention(id, title, sentence(error), [
        { text: `Put Proxmox's \`/etc/pve/pve-root-ca.pem\` at \`${f.config.caPath}\` in Atlas's container, or remove \`ATLAS_PVE_CA\` from \`docker-compose.yml\`.` },
        COMPOSE_UP,
      ]);
    }
    return attention(id, title, `Atlas isn't connected to Proxmox yet. ${sentence((error ?? "").replace(/^Proxmox isn't set up: /, ""))}`, [
      {
        text: "If you have no API token for Atlas yet, run these commands as root on your Proxmox host (select your node in the Proxmox web UI, then Shell). The last but one prints the secret next to `value`. Copy it right away, because Proxmox shows it only once.",
        code: tokenCommands(f.config.tokenId),
      },
      {
        text: "Set these under `environment` in Atlas's `docker-compose.yml`. The address is the one of the Proxmox web UI.",
        code: `ATLAS_PVE_URL: https://192.0.2.10:8006\nATLAS_PVE_TOKEN_ID: ${TOKEN_ID_RE.test(f.config.tokenId) ? f.config.tokenId : "atlas@pve!app"}\nATLAS_PVE_TOKEN_SECRET: <the secret>`,
      },
      COMPOSE_UP,
    ]);
  }
  if (!error) return ok(id, title, `Atlas can read ${f.proxmox.version ? `Proxmox (${f.proxmox.version})` : "Proxmox"}.`);
  // The next check says which ones.
  if (problem === "forbidden" && missing(f).length) return ok(id, title, "Atlas reaches Proxmox, but its API token may not read everything.");
  const detail = `Can't read live status from Proxmox: ${sentence(error)}`;
  switch (problem) {
    case "token":
      return attention(id, title, detail, [
        { text: "Check `ATLAS_PVE_TOKEN_ID` and `ATLAS_PVE_TOKEN_SECRET` in Atlas's `docker-compose.yml`. In Proxmox, Datacenter → Permissions → API Tokens shows whether the token is still there and hasn't expired." },
        {
          text: "If you don't have the secret any more, make the token again as root on your Proxmox host, and put the new `value` in `ATLAS_PVE_TOKEN_SECRET`.",
          code: renewCommands(f.config.tokenId),
        },
        COMPOSE_UP,
      ]);
    case "certificate":
      return attention(id, title, detail, [
        { text: `Atlas checks Proxmox's certificate when there's a CA at \`${f.config.caPath}\`. Put the current \`/etc/pve/pve-root-ca.pem\` of your Proxmox host there, or remove the file to accept the self-signed certificate.` },
        { text: "`ATLAS_PVE_URL` has to use a name or address that's in the certificate." },
        { text: "Restart Atlas, in the folder of its `docker-compose.yml`:", code: "docker compose restart" },
      ]);
    case "node":
      return attention(id, title, detail, [
        { text: "Set the name of the node that Atlas should show, under `environment` in Atlas's `docker-compose.yml`. It's the name in the list on the left of the Proxmox web UI.", code: "ATLAS_PVE_NODE: pve" },
        COMPOSE_UP,
      ]);
    case "forbidden":
      return attention(id, title, detail, [
        { text: "Give the role to both the user and the token, as root on your Proxmox host:", code: grantCommands(f.config.tokenId) },
        CHECK_AGAIN,
      ]);
    default:
      return attention(id, title, detail, [
        { text: "Check that Proxmox is on, and that Atlas's machine can open its web UI." },
        {
          text: `Check \`ATLAS_PVE_URL\`${f.config.node ? ` and \`ATLAS_PVE_NODE\` (now \`${f.config.node}\`)` : ""} in Atlas's \`docker-compose.yml\`. The address is the one of the Proxmox web UI, with its port.`,
        },
        COMPOSE_UP,
      ]);
  }
}

const renewCommands = (tokenId: string) => {
  const [user, name] = tokenId.split("!");
  return `pveum user token remove ${user} ${name}
pveum user token add ${user} ${name} --privsep 1
pveum acl modify / --tokens '${tokenId}' --roles AtlasOps`;
};

function permissions(f: SetupFacts): SetupItem {
  const id = "permissions";
  const title = "API token permissions";
  if (!f.privileges) return unknown(id, title, "Atlas can tell once it can read Proxmox.");
  const gone = missing(f);
  if (!gone.length) return ok(id, title, "The token may do everything Atlas needs.");
  const detail = `The token lacks ${list(gone)}, so Atlas can't ${list(gone.map((p) => PRIVILEGES[p]), "or")}.`;
  const code = `pveum role modify AtlasOps --append 1 --privs "${gone.join(",")}"\n${grantCommands(f.config.tokenId)}`;
  // The setup command also lets Atlas into the host, so it's only offered to those who already chose that.
  if (f.atlasCtl.state !== "not-set-up") {
    return attention(id, title, detail, [ADD_PERMISSIONS, { text: "If your role isn't called `AtlasOps`, run these with its name instead. Then press **Check again** on this page.", code }], SHOW_COMMAND);
  }
  return attention(id, title, detail, [
    {
      text: "Run these commands as root on your Proxmox host. They add what's missing to the role, and give the role to both the user and the token. If your role isn't called `AtlasOps`, use its name.",
      code,
    },
    CHECK_AGAIN,
  ]);
}

function storage(f: SetupFacts): SetupItem {
  const id = "storage";
  const title = "Storage usage";
  const { name, active, others } = f.storage;
  if (f.proxmox.error || missing(f).includes("Datastore.Audit")) return unknown(id, title, "Atlas can tell once it can read Proxmox's storage.");
  if (active) return ok(id, title, `Atlas watches how full ${name} is.`);
  if (active === false || others?.some((s) => s.name === name)) {
    return attention(id, title, `Proxmox says the storage ${name} isn't available, so Atlas can't warn when it gets full.`, [
      { text: "See what Proxmox says about it, as root on your Proxmox host:", code: "pvesm status" },
      { text: "If it's the wrong storage, set `ATLAS_PVE_STORAGE` in Atlas's `docker-compose.yml` to the one your containers are on, and run `docker compose up -d` there." },
    ]);
  }
  // Without the list, the name may be right and Proxmox just busy.
  if (!others) return unknown(id, title, `Proxmox didn't say how full ${name} is.`);
  const usable = others.filter((s) => s.guests);
  return attention(id, title, `Your Proxmox host has no storage called ${name}, so Atlas can't show how full it is or warn about it.`, [
    {
      text: `Set the storage your containers are on, under \`environment\` in Atlas's \`docker-compose.yml\`.${others.length ? ` Proxmox has ${list((usable.length ? usable : others).map((s) => `\`${s.name}\``))}.` : ""}`,
      code: `ATLAS_PVE_STORAGE: ${(usable[0] ?? others[0])?.name ?? "<name>"}`,
    },
    COMPOSE_UP,
  ]);
}

const RUN_SETUP: SetupStep = { text: "Press **Show the command** and run that as root on your Proxmox host. It installs the helper that belongs to this version of Atlas and allows Atlas's key again. Your `/etc/atlas/cts.conf` stays as it is." };

function atlasCtl(f: SetupFacts): SetupItem {
  const id = "atlas-ctl";
  const title = "Helper on the Proxmox host (atlas-ctl)";
  const { state, reason } = f.atlasCtl;
  const { ssh } = f.config;
  const pinned: SetupStep[] = ssh.hostKeyFromEnv
    ? [
        {
          text: "`ATLAS_SSH_HOST_KEY` in Atlas's `docker-compose.yml` wins over what the setup command saves. Set it to what this prints on your Proxmox host, or remove it. Then run `docker compose up -d` in that folder.",
          code: "ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub | awk '{print $2}'",
        },
      ]
    : [];
  switch (state) {
    case "current":
      return ok(id, title, "It's installed and belongs to this version of Atlas.");
    case "checking":
      return unknown(id, title, "Atlas is asking the host.");
    case "outdated":
      return attention(id, title, "It doesn't match this version of Atlas, so some features may not work until you update it there.", [RUN_SETUP], SHOW_COMMAND);
    case "not-set-up":
      if (f.ctlProblem === "broken") {
        return attention(id, title, sentence(reason ?? ""), [...pinned, { text: "Press **Show the command** and run that as root on your Proxmox host. It pairs Atlas with the host again." }], {
          dialog: "updates",
          label: "Show the command",
        });
      }
      if (!f.proxmox.setUp || f.proxmox.error) return unknown(id, title, "Not set up. Connect Atlas to Proxmox first.");
      return optional(
        id,
        title,
        "Without it, Atlas can't look for new images, update apps or packages, or shrink disks.",
        [{ text: "Press **Enable updates** and run the command it shows as root on your Proxmox host." }],
        { dialog: "updates", label: "Enable updates" },
      );
    case "unreachable":
      break;
  }
  const detail = `Atlas can't use it, so it can't check or update apps. ${sentence(reason ?? "")}`;
  if (f.ctlProblem === "host-key") {
    return attention(
      id,
      title,
      detail,
      [
        { text: "This is expected after the Proxmox host was installed again or got new SSH keys. If neither happened, find out first what answers at that address: it may not be your host." },
        ...(pinned.length ? pinned : [RUN_SETUP]),
      ],
      pinned.length ? null : SHOW_COMMAND,
    );
  }
  if (f.ctlProblem === "key-refused") {
    return attention(id, title, detail, [
      RUN_SETUP,
      {
        text: `If it's still refused, see whether the host lets ${ssh.user} sign in with a key. The answer can't be \`no\`:`,
        code: "sshd -T | grep -i permitrootlogin",
      },
    ], SHOW_COMMAND);
  }
  return attention(id, title, detail, [
    { text: "Check that SSH runs on your Proxmox host, as root there:", code: "systemctl status ssh" },
    {
      text: `Atlas connects to \`${ssh.host}\` on port ${ssh.port}. If SSH listens elsewhere, set \`ATLAS_SSH_HOST\` and \`ATLAS_SSH_PORT\` in Atlas's \`docker-compose.yml\` and run \`docker compose up -d\` there. A firewall has to let Atlas through.`,
    },
    { text: "If SSH works but the helper was removed, press **Show the command** and run that as root on your Proxmox host." },
  ], SHOW_COMMAND);
}

function containers(f: SetupFacts): SetupItem | null {
  const id = "containers";
  const title = "Containers Atlas can update";
  const { state } = f.atlasCtl;
  if (state === "not-set-up") return null;
  if (state === "unreachable") return unknown(id, title, "Atlas can tell once it reaches the helper.");
  const failed = f.inventoryError;
  if (failed?.config) {
    return attention(id, title, `The helper stopped at a mistake in its files, so nothing can be checked or updated. ${sentence(failed.message)}`, [
      ...(state === "outdated" ? [{ text: "Update the helper first. An older one doesn't know newer settings." }] : []),
      { text: "Fix that line as root on your Proxmox host. The comments in `host/cts.conf.example` in Atlas's repository explain every setting.", code: "nano /etc/atlas/cts.conf" },
      { text: "This reads it again and prints the next mistake, if there is one:", code: "atlas-ctl inventory" },
      CHECK_AGAIN,
    ]);
  }
  if (failed) {
    return attention(id, title, `The last look at your containers failed. ${sentence(failed.message)}`, [
      { text: "Run the same as root on your Proxmox host, to see where it stops:", code: "atlas-ctl inventory" },
      CHECK_AGAIN,
    ]);
  }
  if (f.lastCheck === null) return unknown(id, title, "Atlas hasn't looked at your containers yet.");
  const managed = f.cts.filter((c) => c.managed).length;
  if (managed) return ok(id, title, `${managed} container${managed === 1 ? " is" : "s are"} in /etc/atlas/cts.conf.`);
  return optional(id, title, "No container is in /etc/atlas/cts.conf, so Atlas updates none.", [
    { text: "For each container with a Docker Compose app, add lines like these to `/etc/atlas/cts.conf` on your Proxmox host: its ID, and the folder of its compose file.", code: "[201]\nrecipe = compose\ndir = /opt/my-app" },
    CHECK_AGAIN,
  ]);
}

/** Only when nothing was reachable: a single private image or a busy registry isn't a setup problem. */
function registries(f: SetupFacts): SetupItem | null {
  const images = f.cts.flatMap((c) => c.managed?.images ?? []).filter((i) => i.status !== "pinned");
  if (!images.length) return null;
  const id = "registries";
  const title = "Image registries";
  const away = images.every((i) => i.status === "unknown" && /^cannot reach |did not answer/.test(i.reason ?? ""));
  if (!away) return ok(id, title, "Atlas can ask for new images.");
  return attention(id, title, `Atlas reached no registry at the last check, so it can't see new images. ${sentence(images[0]!.reason!)}`, [
    { text: "Check that the machine Atlas runs on has internet access and working DNS. Atlas asks the registry of each image over HTTPS, such as `registry-1.docker.io` and `ghcr.io`." },
    CHECK_AGAIN,
  ]);
}

function ownCt(f: SetupFacts): SetupItem | null {
  const id = "own-container";
  const title = "Atlas's own container";
  if (f.selfCt === null) {
    // Pairing by pasting the fingerprint doesn't say where Atlas runs.
    const found = f.cts.find((c) => c.managed?.images.some((i) => ATLAS_IMAGE.test(i.image)));
    if (!found) return null;
    return attention(id, title, `CT ${found.id} seems to be the one Atlas runs in, but Atlas wasn't told. So it doesn't stop you from turning itself off.`, [
      { text: "Set it under `environment` in Atlas's `docker-compose.yml`:", code: `ATLAS_SELF_CT: ${found.id}` },
      COMPOSE_UP,
    ]);
  }
  if (f.atlasCtl.state === "not-set-up" || f.lastCheck === null) return null;
  if (f.cts.find((c) => c.id === f.selfCt)?.managed) return ok(id, title, `Atlas runs in CT ${f.selfCt} and can update itself.`);
  return optional(
    id,
    title,
    `Atlas runs in CT ${f.selfCt}, but can't update itself yet.`,
    [
      { text: "Press **Show the command** and run that as root on your Proxmox host. At the end it prints the lines to add." },
      { text: "Add them to `/etc/atlas/cts.conf` there. `dir` is the folder with Atlas's compose file.", code: `[${f.selfCt}]\nrecipe = compose\ndir = /opt/atlas\nauto_rollback = yes` },
      CHECK_AGAIN,
    ],
    { dialog: "updates", label: "Show the command" },
  );
}

function vmDisks(f: SetupFacts): SetupItem | null {
  const id = "vm-disks";
  const title = "VM disk usage";
  if (f.vms.some((v) => v.usage === "no-permission")) {
    const major = Number(/(\d+)\./.exec(f.proxmox.version ?? "")?.[1] ?? 0);
    // Before 9 there's no read-only privilege for it, only one that allows far more.
    if (major < 9) return null;
    const paired = f.atlasCtl.state !== "not-set-up";
    return optional(id, title, "Atlas can't see how full the disks of your VMs are. Its role needs one more read-only privilege for that.", [
      ...(paired ? [ADD_PERMISSIONS] : []),
      { text: paired ? "If your role isn't called `AtlasOps`, run this with its name instead." : "Run this as root on your Proxmox host. If your role isn't called `AtlasOps`, use its name.", code: agentCommand },
      { text: "Each VM also needs `qemu-guest-agent` installed, and **Options → QEMU Guest Agent** turned on in Proxmox. Shut the VM down and start it once after that." },
    ], paired ? SHOW_COMMAND : null);
  }
  const silent = f.vms.filter((v) => v.usage === "no-agent");
  if (silent.length) {
    return optional(id, title, `Atlas can't see how full the disks of ${list(silent.map((v) => `${v.name || "a VM"} (VM ${v.id})`))} are, or update their packages, because no guest agent answers there.`, [
      { text: "In the VM, install the guest agent. On Debian and Ubuntu, for example:", code: "apt install qemu-guest-agent" },
      { text: "In Proxmox, turn on **Options → QEMU Guest Agent** for the VM. Then shut it down and start it once." },
    ]);
  }
  return f.vms.some((v) => v.usage === "live") ? ok(id, title, "The guest agents of your VMs answer.") : null;
}

function https(f: SetupFacts): SetupItem | null {
  const id = "https";
  const { state, certPath, keyPath } = f.config.tls;
  if (state === "off") return null;
  if (state === "on") return ok(id, "HTTPS", "Atlas serves HTTPS with your certificate.");
  return attention(id, "HTTPS", "Atlas serves plain HTTP, because the certificate or its key wasn't there when it started.", [
    { text: `Atlas's container needs both files: \`${certPath}\` and \`${keyPath}\`. Atlas runs as user 1000 and has to be able to read them.` },
    { text: "Restart Atlas, in the folder of its `docker-compose.yml`:", code: "docker compose restart" },
  ]);
}
