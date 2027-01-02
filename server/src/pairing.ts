// One-command Proxmox host pairing for Docker updates:
//   1. Auto-generates Atlas's ed25519 SSH keypair on first use.
//   2. Issues a short-lived one-time pairing token and serves a self-contained
//      setup script that installs atlas-ctl, authorizes Atlas's restricted SSH
//      key, adds what the API token lacks, auto-discovers Docker Compose CTs
//      into /etc/atlas/cts.conf, and reports the host's SSH fingerprint back to
//      Atlas.
//   3. Saves the fingerprint (and detected self CT) in SQLite and reloads
//      atlas-ctl immediately without restarting the container.
import { timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Hono } from "hono";
import { utils } from "ssh2";
import type { PairingStart } from "./api-types";
import type { Config } from "./config";
import type { Db } from "./db/client";
import { TOKEN_ID_RE } from "./proxmox";
import { getSetting, setSetting } from "./settings";
import { AGENT_PRIVILEGE, PRIVILEGES } from "./setup";

/** The atlas-ctl that belongs to this Atlas. The setup script installs it on the host. */
export const ATLAS_CTL_PATH = join(import.meta.dir, "../../host/atlas-ctl");

const PAIR_TTL_MS = 15 * 60 * 1000;
const FINGERPRINT_RE = /^SHA256:[A-Za-z0-9+/]{43}$/;
const PUBKEY_RE = /^ssh-ed25519 [A-Za-z0-9+/]+=*$/;

type ActiveToken = { token: string; expiresAt: number };

function sha256Buf(value: string): Buffer {
  return Buffer.from(new Bun.CryptoHasher("sha256").update(value).digest());
}

function newPairingToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

function normalizePublicKey(raw: string): string {
  const parts = raw.trim().split(/\s+/);
  const pair = `${parts[0] ?? ""} ${parts[1] ?? ""}`;
  if (!PUBKEY_RE.test(pair)) throw new Error("invalid ed25519 public key");
  return pair;
}

/**
 * Return Atlas's ed25519 SSH keypair, creating it on first use (mode 600).
 * If a private key already exists, derive the matching public key from it.
 */
export function ensureSshKey(keyPath: string): { privateKey: Buffer; publicKey: string } {
  if (existsSync(keyPath)) {
    const privateKey = readFileSync(keyPath);
    const parsed = utils.parseKey(privateKey);
    if (parsed instanceof Error || Array.isArray(parsed)) {
      throw new Error(`cannot read SSH private key at ${keyPath}`);
    }
    const pub = normalizePublicKey(`ssh-ed25519 ${parsed.getPublicSSH().toString("base64")}`);
    return { privateKey, publicKey: pub };
  }
  mkdirSync(dirname(keyPath), { recursive: true });
  const kp = utils.generateKeyPairSync("ed25519", { comment: "atlas" });
  writeFileSync(keyPath, kp.private, { mode: 0o600 });
  const pub = normalizePublicKey(kp.public);
  writeFileSync(`${keyPath}.pub`, `${pub} atlas\n`, { mode: 0o644 });
  return { privateKey: Buffer.from(kp.private), publicKey: pub };
}

/**
 * Adds what Atlas's API token lacks to the role from the setup guide, and says what. Takes nothing away, and
 * never stops the rest of the setup. What to add is fixed here: nothing from a request gets into it.
 */
function permissionsScript(tokenId: string): string {
  // It goes into a script that runs as root, so only an ID that Proxmox could have.
  if (!TOKEN_ID_RE.test(tokenId)) return "";
  const [user, name] = tokenId.split("!");
  const needed = Object.keys(PRIVILEGES).join(" ");
  return `
echo "==> Checking the permissions of Atlas's API token"
API_USER='${user}'
API_TOKEN='${name}'
token_has() { pveum user token permissions "$API_USER" "$API_TOKEN" --output-format json </dev/null 2>/dev/null; }
role_has() { pvesh get /access/roles/AtlasOps --output-format json </dev/null 2>/dev/null; }
# Which of the privileges after the first argument aren't in it, separated by commas.
lacking() {
  local have="$1" out="" p
  shift
  for p in "$@"; do
    case "$have" in *"\\"$p\\""*) ;; *) out="$out,$p" ;; esac
  done
  printf '%s' "\${out#,}"
}
token_permissions() {
  local have role add p grant=""
  if ! have=$(token_has); then
    echo "    Couldn't read what $API_USER!$API_TOKEN may do, so nothing was changed."
    return 0
  fi
  add=$(lacking "$have" ${needed} ${AGENT_PRIVILEGE})
  if [ -z "$add" ]; then
    echo "    It has all it needs."
    return 0
  fi
  if ! role=$(role_has); then
    echo "    It lacks $add. There's no role called AtlasOps, so nothing was changed. Add that to the role you gave it."
    return 0
  fi
  add=$(lacking "$role" ${needed})
  if [ -n "$add" ]; then
    if pveum role modify AtlasOps --append 1 --privs "$add" </dev/null; then
      echo "    Added to the role AtlasOps: $add"
    else
      echo "    Couldn't add $add to the role AtlasOps."
    fi
  fi
  # On its own, because a Proxmox that doesn't know it refuses the whole list.
  if [ -n "$(lacking "$role" ${AGENT_PRIVILEGE})" ]; then
    if pveum role modify AtlasOps --append 1 --privs ${AGENT_PRIVILEGE} </dev/null 2>/dev/null; then
      echo "    Added to the role AtlasOps: ${AGENT_PRIVILEGE} (read-only, for how full VM disks are)"
    else
      echo "    Atlas can't show how full VM disks are: that takes Proxmox VE 9 or later."
    fi
  fi
  # The role only helps when both the user and the token have it.
  role=$(role_has) || return 0
  have=$(token_has) || return 0
  for p in ${needed} ${AGENT_PRIVILEGE}; do
    if [ -z "$(lacking "$role" "$p")" ] && [ -n "$(lacking "$have" "$p")" ]; then grant=1; fi
  done
  [ -n "$grant" ] || return 0
  if pveum acl modify / --users "$API_USER" --roles AtlasOps </dev/null && pveum acl modify / --tokens "$API_USER!$API_TOKEN" --roles AtlasOps </dev/null; then
    echo "    Gave the role AtlasOps to $API_USER and its token $API_TOKEN."
  else
    echo "    Couldn't give the role AtlasOps to $API_USER and its token $API_TOKEN."
  fi
}
token_permissions
`;
}

/** Build the bash script the user runs once on the Proxmox host to enable Docker updates. */
export function buildSetupScript(opts: { atlasOrigin: string; token: string; publicKey: string; tokenId: string }): string {
  const pub = normalizePublicKey(opts.publicKey);
  const origin = new URL(opts.atlasOrigin).origin;
  const insecure = origin.startsWith("https://") ? "k" : "";
  return `#!/usr/bin/env bash
set -euo pipefail
umask 077

ATLAS_URL='${origin}'
TOKEN='${opts.token}'
PUBKEY='${pub}'
CURL_FLAGS='-fsSL${insecure}'

if [ "$(id -u)" -ne 0 ]; then
  echo "Run this script as root on your Proxmox host." >&2
  exit 1
fi
if ! command -v pct >/dev/null 2>&1; then
  echo "pct not found. Run this script on your Proxmox VE host, not inside a container." >&2
  exit 1
fi

echo "==> Installing /usr/local/sbin/atlas-ctl"
TMP_CTL=$(mktemp)
trap 'rm -f "$TMP_CTL"' EXIT
curl "$CURL_FLAGS" "\${ATLAS_URL}/api/pair/atlas-ctl?token=\${TOKEN}" -o "$TMP_CTL"
head -n 1 "$TMP_CTL" | grep -q '^#!/' || { echo "Downloaded atlas-ctl is invalid." >&2; exit 1; }
install -o root -g root -m 755 "$TMP_CTL" /usr/local/sbin/atlas-ctl

echo "==> Authorizing Atlas SSH key (restricted to atlas-ctl)"
AUTH_KEYS=/etc/pve/priv/authorized_keys
mkdir -p "$(dirname "$AUTH_KEYS")"
touch "$AUTH_KEYS"
if [ ! -f /root/authorized_keys.before-atlas ]; then
  cp "$AUTH_KEYS" /root/authorized_keys.before-atlas
fi
TMP_KEYS=$(mktemp)
grep -v ' atlas-ctl-key$' "$AUTH_KEYS" > "$TMP_KEYS" || true
printf 'restrict,command="/usr/local/sbin/atlas-ctl" %s atlas-ctl-key\\n' "$PUBKEY" >> "$TMP_KEYS"
cat "$TMP_KEYS" > "$AUTH_KEYS"
rm -f "$TMP_KEYS"
${permissionsScript(opts.tokenId)}
echo "==> Scanning running LXC containers for Docker Compose apps"
SELF_CT=""
SELF_SECTION=""
DISCOVERED=""
FOUND=0
dir_ok() { printf '%s' "$1" | grep -Eq '^/[A-Za-z0-9._/-]+$' && ! printf '%s' "$1" | grep -q '\\.\\.'; }
for ct in $(pct list | awk 'NR>1 && $2=="running" {print $1}'); do
  ROWS=$(pct exec "$ct" -- sh -c 'command -v docker >/dev/null 2>&1 && docker ps --format "{{.Image}}\\t{{.Label \\"com.docker.compose.project.working_dir\\"}}" 2>/dev/null || true' 2>/dev/null || true)
  [ -n "$ROWS" ] || continue
  if printf '%s\\n' "$ROWS" | grep -Eq '(^|/)johnnymayodev/atlas(:|@|$)|^atlas(:|@|$)'; then
    SELF_CT="$ct"
    SELF_SECTION=""
    # So Atlas can update itself. Only the published image can be pulled.
    DIR=$(printf '%s\\n' "$ROWS" | awk -F'\\t' '$1 ~ /(^|\\/)johnnymayodev\\/atlas(:|@|$)/ && $2 != "" {print $2; exit}')
    if dir_ok "$DIR"; then
      SELF_SECTION="# Atlas itself\\n[$ct]\\nrecipe = compose\\ndir = $DIR\\nauto_rollback = yes\\n"
    fi
    continue
  fi
  DIR=$(printf '%s\\n' "$ROWS" | awk -F'\\t' '$2 != "" {print $2; exit}')
  if dir_ok "$DIR"; then
    DISCOVERED="\${DISCOVERED}[$ct]\\nrecipe = compose\\ndir = $DIR\\n\\n"
    FOUND=$((FOUND + 1))
  fi
done

install -d -o root -g root -m 755 /etc/atlas
if [ -f /etc/atlas/cts.conf ]; then
  echo "==> Keeping existing /etc/atlas/cts.conf"
else
  {
    printf '# /etc/atlas/cts.conf: CTs atlas-ctl may inspect and update.\\n'
    printf '# Auto-generated by Atlas setup. Edit any time to add, remove, or customize CTs.\\n\\n'
    if [ -n "$DISCOVERED" ]; then
      printf '%b' "$DISCOVERED"
    else
      printf '# No running Docker Compose containers were detected yet.\\n'
      printf '# Add sections like:\\n'
      printf '# [201]\\n'
      printf '# recipe = compose\\n'
      printf '# dir = /opt/my-app\\n\\n'
    fi
    printf '%b' "$SELF_SECTION"
  } > /etc/atlas/cts.conf
  chmod 644 /etc/atlas/cts.conf
  echo "==> Wrote /etc/atlas/cts.conf ($FOUND Docker Compose container(s) found)"
fi

/usr/local/sbin/atlas-ctl inventory >/dev/null

HOST_KEY=$(ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub | awk '{print $2}')
if [ -z "$HOST_KEY" ]; then
  echo "Could not read /etc/ssh/ssh_host_ed25519_key.pub fingerprint." >&2
  exit 1
fi

echo "==> Completing pairing with Atlas"
SELF_JSON="\${SELF_CT:-null}"
if curl "$CURL_FLAGS" -X POST \\
  -H "Authorization: Bearer \${TOKEN}" \\
  -H "Content-Type: application/json" \\
  -d "{\\"hostKey\\":\\"\${HOST_KEY}\\",\\"selfCt\\":\${SELF_JSON}}" \\
  "\${ATLAS_URL}/api/pair/complete" >/dev/null; then
  echo "Done! Docker updates are now enabled in Atlas."
else
  echo ""
  echo "Host setup succeeded, but this host could not reach \${ATLAS_URL} directly."
  echo "Paste this SSH host key fingerprint into Atlas to finish:"
  echo "  \${HOST_KEY}"
fi
if [ -n "$SELF_SECTION" ] && ! grep -Eq "^[[:space:]]*\\[$SELF_CT\\]" /etc/atlas/cts.conf; then
  echo ""
  echo "Atlas can also update itself. To allow that, add this to /etc/atlas/cts.conf:"
  echo ""
  printf '%b' "$SELF_SECTION"
fi
`;
}

export function createPairing(
  config: Config,
  db: Db,
  reloadServices: () => void,
  opts: { now?: () => number; atlasCtlPath?: string } = {},
) {
  const now = opts.now ?? Date.now;
  const atlasCtlPath = opts.atlasCtlPath ?? ATLAS_CTL_PATH;
  let active: ActiveToken | null = null;

  function verifyToken(candidate: string | undefined): boolean {
    if (!active || !candidate || now() >= active.expiresAt) return false;
    return timingSafeEqual(sha256Buf(candidate), sha256Buf(active.token));
  }

  function start(origin: string): PairingStart {
    const { publicKey } = ensureSshKey(config.ssh.keyPath);
    const token = newPairingToken();
    const expiresAt = now() + PAIR_TTL_MS;
    active = { token, expiresAt };
    const cleanOrigin = new URL(origin).origin;
    const flags = cleanOrigin.startsWith("https://") ? "-fsSLk" : "-fsSL";
    const command = `curl ${flags} '${cleanOrigin}/api/pair/setup.sh?token=${token}' | bash`;
    const paired = Boolean(config.ssh.hostKey || getSetting(db, "ssh_host_key"));
    return { command, publicKey, expiresAt, expiresIn: PAIR_TTL_MS, paired };
  }

  function setupScript(origin: string, token: string): string | null {
    if (!verifyToken(token)) return null;
    const { publicKey } = ensureSshKey(config.ssh.keyPath);
    return buildSetupScript({ atlasOrigin: origin, token, publicKey, tokenId: config.proxmox.tokenId });
  }

  function atlasCtlSource(token: string): string | null {
    if (!verifyToken(token)) return null;
    return readFileSync(atlasCtlPath, "utf8");
  }

  function savePairing(body: { hostKey?: unknown; selfCt?: unknown }): { ok: true } | { error: string; status: 400 } {
    if (typeof body.hostKey !== "string" || !FINGERPRINT_RE.test(body.hostKey.trim())) {
      return { error: "Enter the fingerprint as the command printed it. It starts with SHA256:", status: 400 };
    }
    let selfCt: number | null = null;
    if (body.selfCt !== undefined && body.selfCt !== null) {
      if (typeof body.selfCt !== "number" || !Number.isInteger(body.selfCt) || body.selfCt < 100 || body.selfCt > 999_999_999) {
        return { error: "selfCt must be a valid CT ID", status: 400 };
      }
      selfCt = body.selfCt;
    }
    ensureSshKey(config.ssh.keyPath);
    setSetting(db, "ssh_host_key", body.hostKey.trim());
    if (selfCt !== null && config.power.selfCt === null) {
      setSetting(db, "self_ct", String(selfCt));
    }
    reloadServices();
    return { ok: true };
  }

  function completeWithToken(token: string | undefined, body: { hostKey?: unknown; selfCt?: unknown }) {
    if (!verifyToken(token)) return { error: "pairing token is invalid or expired", status: 401 as const };
    const result = savePairing(body);
    if ("ok" in result) active = null;
    return result;
  }

  return { start, setupScript, atlasCtlSource, savePairing, completeWithToken };
}

export type Pairing = ReturnType<typeof createPairing>;

export function installPairingRoutes(app: Hono, pairing: Pairing) {
  app.post("/api/pair/start", (c) => {
    try {
      return c.json(pairing.start(new URL(c.req.url).origin));
    } catch (err) {
      return c.json({ error: (err as Error).message }, 500);
    }
  });

  app.post("/api/pair/manual", async (c) => {
    let body: { hostKey?: unknown; selfCt?: unknown };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: 'send JSON: {"hostKey": "SHA256:..."}' }, 400);
    }
    const res = pairing.savePairing(body);
    return "error" in res ? c.json({ error: res.error }, res.status) : c.json(res);
  });

  app.get("/api/pair/setup.sh", (c) => {
    const token = c.req.query("token");
    if (!token) return c.text("missing token\n", 401);
    const script = pairing.setupScript(new URL(c.req.url).origin, token);
    if (!script) return c.text("pairing token is invalid or expired\n", 401);
    return c.text(script, 200, { "Content-Type": "text/x-shellscript; charset=utf-8", "Cache-Control": "no-store" });
  });

  app.get("/api/pair/atlas-ctl", (c) => {
    const token = c.req.query("token");
    if (!token) return c.text("missing token\n", 401);
    const source = pairing.atlasCtlSource(token);
    if (!source) return c.text("pairing token is invalid or expired\n", 401);
    return c.text(source, 200, { "Content-Type": "text/x-shellscript; charset=utf-8", "Cache-Control": "no-store" });
  });

  app.post("/api/pair/complete", async (c) => {
    const auth = c.req.header("authorization") ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : undefined;
    let body: { hostKey?: unknown; selfCt?: unknown };
    try {
      body = (await c.req.json()) as typeof body;
    } catch {
      return c.json({ error: 'send JSON: {"hostKey": "SHA256:..."}' }, 400);
    }
    const res = pairing.completeWithToken(token, body);
    return "error" in res ? c.json({ error: res.error }, res.status) : c.json(res);
  });
}
