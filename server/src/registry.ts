// Registry update checker. For each image reference in use, ask the registry
// which digest the tag points at now (an anonymous HEAD, which Docker Hub does
// not count against its pull limit) and compare it with the digests the CT
// already has. See docs/update-check.md.
import type { CheckStatus } from "./api-types";

/** A parsed image reference, normalized the way Docker does it. */
export type ImageRef = {
  /** Registry as written (or implied): `docker.io`, `ghcr.io`, ... */
  registry: string;
  /** Repository path. Docker Hub official images get `library/`. */
  repository: string;
  /** Tag. `latest` when the reference has neither tag nor digest. */
  tag: string | null;
  /** `sha256:...` when the reference is pinned to a digest. */
  digest: string | null;
};

export type { CheckStatus };

export type CheckResult = {
  image: string;
  status: CheckStatus;
  /** Digest the tag points at on the registry, when it was read. */
  remoteDigest: string | null;
  /** Why the status is `unknown`. */
  reason: string | null;
};

/** What the CT already has for an image, from `atlas-ctl inventory`. */
export type LocalImage = {
  /** Docker's RepoDigests (`repo@sha256:...`), or null if unknown. */
  repoDigests: readonly string[] | null;
  /**
   * Image ID. With the containerd image store (used on the host) this is the
   * digest of what was pulled, so it counts as a local digest too.
   */
  imageId?: string | null;
};

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export type RegistryClientOptions = {
  fetch?: Fetch;
  /** Per request. Default 10 s. */
  timeoutMs?: number;
  /** Clock for token expiry. Default `Date.now`. */
  now?: () => number;
};

/** How each supported registry is reached. Nothing else is contacted. */
const REGISTRIES: Record<string, { api: string; tokenUrl: string; service: string }> = {
  "docker.io": {
    api: "https://registry-1.docker.io",
    tokenUrl: "https://auth.docker.io/token",
    service: "registry.docker.io",
  },
  "ghcr.io": {
    api: "https://ghcr.io",
    tokenUrl: "https://ghcr.io/token",
    service: "ghcr.io",
  },
};

const DOCKER_HUB_ALIASES = new Set(["docker.io", "index.docker.io", "registry-1.docker.io"]);

/** Media types a tag may resolve to. Multi-arch indexes come first. */
export const MANIFEST_ACCEPT = [
  "application/vnd.oci.image.index.v1+json",
  "application/vnd.docker.distribution.manifest.list.v2+json",
  "application/vnd.docker.distribution.manifest.v2+json",
  "application/vnd.oci.image.manifest.v1+json",
].join(", ");

const DIGEST_RE = /^sha256:[a-f0-9]{64}$/;
const TAG_RE = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
const PATH_COMPONENT_RE = /^[a-z0-9]+(?:(?:[._]|__|-+)[a-z0-9]+)*$/;
const HOST_RE = /^(?:localhost|[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*)(?::[0-9]+)?$/;

/** Parse a Docker image reference. Throws on anything Docker would reject. */
export function parseImageRef(ref: string): ImageRef {
  const input = ref.trim();
  if (input === "" || input.length > 512) throw new Error(`bad image reference "${ref}"`);

  let rest = input;
  let digest: string | null = null;
  const at = rest.indexOf("@");
  if (at !== -1) {
    digest = rest.slice(at + 1);
    rest = rest.slice(0, at);
    if (!DIGEST_RE.test(digest)) throw new Error(`bad digest in "${ref}"`);
  }

  let tag: string | null = null;
  const colon = rest.lastIndexOf(":");
  if (colon > rest.lastIndexOf("/")) {
    tag = rest.slice(colon + 1);
    rest = rest.slice(0, colon);
    if (!TAG_RE.test(tag)) throw new Error(`bad tag in "${ref}"`);
  }

  const parts = rest.split("/");
  let registry = "docker.io";
  const first = parts[0] ?? "";
  if (parts.length > 1 && (first.includes(".") || first.includes(":") || first === "localhost")) {
    registry = first.toLowerCase();
    parts.shift();
    if (!HOST_RE.test(registry)) throw new Error(`bad registry in "${ref}"`);
  }
  if (DOCKER_HUB_ALIASES.has(registry)) {
    registry = "docker.io";
    if (parts.length === 1) parts.unshift("library");
  }
  if (parts.length === 0 || !parts.every((p) => PATH_COMPONENT_RE.test(p))) {
    throw new Error(`bad repository in "${ref}"`);
  }

  if (tag === null && digest === null) tag = "latest";
  return { registry, repository: parts.join("/"), tag, digest };
}

/** The digest part of `repo@sha256:...` (or a bare digest), else null. */
function digestOf(value: string): string | null {
  const d = value.slice(value.lastIndexOf("@") + 1);
  return DIGEST_RE.test(d) ? d : null;
}

function localDigests(local: LocalImage): Set<string> {
  const out = new Set<string>();
  for (const rd of local.repoDigests ?? []) {
    const d = digestOf(rd);
    if (d) out.add(d);
  }
  if (local.imageId && DIGEST_RE.test(local.imageId)) out.add(local.imageId);
  return out;
}

class RegistryError extends Error {}

/**
 * One client per "Check now" run: it caches tokens per repository and remote
 * digests per reference, so an image used by several containers (or CTs) is
 * looked up once.
 */
export function createRegistryClient(options: RegistryClientOptions = {}) {
  const fetchFn: Fetch = options.fetch ?? ((input, init) => fetch(input, init));
  const timeoutMs = options.timeoutMs ?? 10_000;
  const now = options.now ?? Date.now;
  const tokens = new Map<string, { token: string; expires: number }>();
  const remote = new Map<string, Promise<string>>();

  async function request(url: string, init: RequestInit): Promise<Response> {
    try {
      return await fetchFn(url, { ...init, redirect: "error", signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "TimeoutError" || name === "AbortError") {
        throw new RegistryError(`${new URL(url).host} did not answer within ${timeoutMs / 1000} s`);
      }
      throw new RegistryError(`cannot reach ${new URL(url).host}`);
    }
  }

  async function token(ref: ImageRef): Promise<string> {
    const reg = REGISTRIES[ref.registry];
    if (!reg) throw new RegistryError(`registry ${ref.registry} is not supported`);
    const key = `${ref.registry}/${ref.repository}`;
    const cached = tokens.get(key);
    if (cached && cached.expires > now()) return cached.token;

    const url = new URL(reg.tokenUrl);
    url.searchParams.set("service", reg.service);
    url.searchParams.set("scope", `repository:${ref.repository}:pull`);
    const res = await request(url.toString(), { headers: { Accept: "application/json" } });
    if (res.status === 401 || res.status === 403) {
      throw new RegistryError(`${ref.registry} refused anonymous access to ${ref.repository} (private or missing)`);
    }
    if (!res.ok) throw new RegistryError(`${ref.registry} token request failed: HTTP ${res.status}`);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new RegistryError(`${ref.registry} sent a token response that is not JSON`);
    }
    const b = body as { token?: unknown; access_token?: unknown; expires_in?: unknown };
    const t = typeof b.token === "string" ? b.token : typeof b.access_token === "string" ? b.access_token : "";
    if (!t) throw new RegistryError(`${ref.registry} sent no token`);
    const ttl = typeof b.expires_in === "number" && b.expires_in > 0 ? b.expires_in : 60;
    // Renew 10 s early so a token never expires between check and use.
    tokens.set(key, { token: t, expires: now() + Math.max(ttl - 10, 1) * 1000 });
    return t;
  }

  async function lookup(ref: ImageRef): Promise<string> {
    const reg = REGISTRIES[ref.registry];
    if (!reg) throw new RegistryError(`registry ${ref.registry} is not supported`);
    const url = `${reg.api}/v2/${ref.repository}/manifests/${ref.tag}`;
    const res = await request(url, {
      method: "HEAD",
      headers: { Accept: MANIFEST_ACCEPT, Authorization: `Bearer ${await token(ref)}` },
    });
    if (res.status === 404) throw new RegistryError(`tag ${ref.tag} not found on ${ref.registry}`);
    if (res.status === 401 || res.status === 403) {
      throw new RegistryError(`${ref.registry} refused anonymous access to ${ref.repository} (private or missing)`);
    }
    if (res.status === 429) throw new RegistryError(`${ref.registry} rate limit reached, try again later`);
    if (!res.ok) throw new RegistryError(`${ref.registry} answered HTTP ${res.status}`);
    const digest = res.headers.get("docker-content-digest")?.trim() ?? "";
    if (!DIGEST_RE.test(digest)) throw new RegistryError(`${ref.registry} sent no usable Docker-Content-Digest`);
    return digest;
  }

  /** The digest `image`'s tag points at on its registry right now. */
  function remoteDigest(ref: ImageRef): Promise<string> {
    const key = `${ref.registry}/${ref.repository}:${ref.tag}`;
    let p = remote.get(key);
    if (!p) {
      p = lookup(ref);
      remote.set(key, p);
    }
    return p;
  }

  /** Compare one image in use with its registry. Never throws. */
  async function check(image: string, local: LocalImage): Promise<CheckResult> {
    let ref: ImageRef;
    try {
      ref = parseImageRef(image);
    } catch (err) {
      return { image, status: "unknown", remoteDigest: null, reason: (err as Error).message };
    }
    if (ref.digest) return { image, status: "pinned", remoteDigest: null, reason: null };

    const have = localDigests(local);
    if (have.size === 0) {
      return { image, status: "unknown", remoteDigest: null, reason: "no local digest to compare with" };
    }
    try {
      const digest = await remoteDigest(ref);
      return { image, status: have.has(digest) ? "up-to-date" : "update", remoteDigest: digest, reason: null };
    } catch (err) {
      const reason = err instanceof RegistryError ? err.message : `unexpected error: ${(err as Error).message}`;
      return { image, status: "unknown", remoteDigest: null, reason };
    }
  }

  return { check, remoteDigest };
}

export type RegistryClient = ReturnType<typeof createRegistryClient>;
