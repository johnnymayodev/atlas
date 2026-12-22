import { describe, expect, test } from "bun:test";
import { createRegistryClient, MANIFEST_ACCEPT, parseImageRef } from "./registry";
import { GHCR_DENIED, MANIFEST_NOT_FOUND, TOKEN_RESPONSES, V1_IMAGES } from "./registry.fixtures";

type Call = { url: string; method: string; headers: Headers };

/** A fetch that serves the recorded responses and fails on anything else. */
function recordedFetch(overrides: Record<string, () => Response | Promise<Response>> = {}) {
  const calls: Call[] = [];
  const heads = new Map(V1_IMAGES.filter((i) => i.manifestUrl).map((i) => [i.manifestUrl as string, i.head]));
  const fetch = async (input: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ url: input, method, headers: new Headers(init.headers) });
    const url = new URL(input);
    const key = `${method} ${url.origin}${url.pathname}`;
    const override = overrides[key];
    if (override) return override();
    if (method === "GET" && input.startsWith("https://auth.docker.io/token?")) {
      return Response.json(TOKEN_RESPONSES["docker.io"]);
    }
    if (method === "GET" && input.startsWith("https://ghcr.io/token?")) {
      return Response.json(TOKEN_RESPONSES["ghcr.io"]);
    }
    const head = method === "HEAD" ? heads.get(`${url.origin}${url.pathname}`) : undefined;
    if (head) {
      return new Response(null, {
        status: head.status,
        headers: { "content-type": head.contentType, "docker-content-digest": head.digest },
      });
    }
    throw new Error(`unexpected request: ${key}`);
  };
  return { fetch, calls };
}

const NTFY = V1_IMAGES.find((i) => i.ct === 107)!;
const ZEROBYTE = V1_IMAGES.find((i) => i.ct === 103)!;
const CLOUDFLARED = V1_IMAGES.find((i) => i.ct === 101)!;

describe("parseImageRef", () => {
  test.each([
    ["redis:7.4-alpine", { registry: "docker.io", repository: "library/redis", tag: "7.4-alpine", digest: null }],
    ["redis", { registry: "docker.io", repository: "library/redis", tag: "latest", digest: null }],
    ["louislam/uptime-kuma:2", { registry: "docker.io", repository: "louislam/uptime-kuma", tag: "2", digest: null }],
    ["docker.io/library/redis", { registry: "docker.io", repository: "library/redis", tag: "latest", digest: null }],
    ["index.docker.io/redis:7", { registry: "docker.io", repository: "library/redis", tag: "7", digest: null }],
    [
      "ghcr.io/immich-app/immich-server:v3",
      { registry: "ghcr.io", repository: "immich-app/immich-server", tag: "v3", digest: null },
    ],
    [
      "localhost:5000/team/app:1.0",
      { registry: "localhost:5000", repository: "team/app", tag: "1.0", digest: null },
    ],
    [
      "docker.io/valkey/valkey:9@sha256:418652cfb58ef879d4978c33553735d7147016032d5aefaa14c828e611eb9dfd",
      {
        registry: "docker.io",
        repository: "valkey/valkey",
        tag: "9",
        digest: "sha256:418652cfb58ef879d4978c33553735d7147016032d5aefaa14c828e611eb9dfd",
      },
    ],
    [
      "ghcr.io/immich-app/postgres@sha256:bcf63357191b76a916ae5eb93464d65c07511da41e3bf7a8416db519b40b1c23",
      {
        registry: "ghcr.io",
        repository: "immich-app/postgres",
        tag: null,
        digest: "sha256:bcf63357191b76a916ae5eb93464d65c07511da41e3bf7a8416db519b40b1c23",
      },
    ],
  ])("%s", (input, expected) => {
    expect(parseImageRef(input)).toEqual(expected);
  });

  test("every v1 image parses", () => {
    for (const img of V1_IMAGES) expect(() => parseImageRef(img.image)).not.toThrow();
  });

  test.each([
    "",
    "Redis:7",
    "redis:",
    "redis@sha256:short",
    "redis:bad tag",
    "ghcr.io/",
    "ghcr.io//x",
    "-x/y",
    `x:${"a".repeat(200)}`,
  ])("rejects %p", (input) => {
    expect(() => parseImageRef(input)).toThrow();
  });
});

describe("check against recorded v1 responses", () => {
  test.each(V1_IMAGES.map((i) => [`CT ${i.ct} ${i.image.split("@")[0]}`, i] as const))(
    "%s",
    async (_name, img) => {
      const { fetch, calls } = recordedFetch();
      const client = createRegistryClient({ fetch });
      const result = await client.check(img.image, img.local);
      expect(result).toEqual({
        image: img.image,
        status: img.expected,
        remoteDigest: img.head?.digest ?? null,
        reason: null,
      });
      if (img.expected === "pinned") expect(calls).toEqual([]);
    },
  );

  test("asks for a pull-scoped anonymous token, then HEADs the manifest with it", async () => {
    const { fetch, calls } = recordedFetch();
    await createRegistryClient({ fetch }).check(NTFY.image, NTFY.local);
    expect(calls).toHaveLength(2);
    const [tokenCall, headCall] = calls as [Call, Call];
    const tokenUrl = new URL(tokenCall.url);
    expect(tokenCall.method).toBe("GET");
    expect(tokenUrl.origin + tokenUrl.pathname).toBe("https://auth.docker.io/token");
    expect(tokenUrl.searchParams.get("service")).toBe("registry.docker.io");
    expect(tokenUrl.searchParams.get("scope")).toBe("repository:binwiederhier/ntfy:pull");
    expect(tokenCall.headers.get("authorization")).toBeNull();
    expect(headCall.method).toBe("HEAD");
    expect(headCall.url).toBe(NTFY.manifestUrl!);
    expect(headCall.headers.get("authorization")).toBe("Bearer fake-hub-token");
    expect(headCall.headers.get("accept")).toBe(MANIFEST_ACCEPT);
  });

  test("GHCR uses its own token endpoint", async () => {
    const { fetch, calls } = recordedFetch();
    await createRegistryClient({ fetch }).check(ZEROBYTE.image, ZEROBYTE.local);
    const tokenUrl = new URL(calls[0]!.url);
    expect(tokenUrl.origin + tokenUrl.pathname).toBe("https://ghcr.io/token");
    expect(tokenUrl.searchParams.get("service")).toBe("ghcr.io");
    expect(tokenUrl.searchParams.get("scope")).toBe("repository:nicotsx/zerobyte:pull");
    expect(calls[1]!.headers.get("authorization")).toBe("Bearer fake-ghcr-token");
  });

  test("an image used by many containers is looked up once per client", async () => {
    const { fetch, calls } = recordedFetch();
    const client = createRegistryClient({ fetch });
    const results = await Promise.all(
      Array.from({ length: 7 }, () => client.check(CLOUDFLARED.image, CLOUDFLARED.local)),
    );
    expect(results.every((r) => r.status === "update")).toBe(true);
    expect(calls.map((c) => c.method)).toEqual(["GET", "HEAD"]);
  });

  test("a token is reused until it nears expiry", async () => {
    let now = 0;
    const { fetch, calls } = recordedFetch({
      "HEAD https://registry-1.docker.io/v2/library/redis/manifests/7": () => headOk(sha(1)),
      "HEAD https://registry-1.docker.io/v2/library/redis/manifests/8": () => headOk(sha(2)),
      "HEAD https://registry-1.docker.io/v2/library/redis/manifests/9": () => headOk(sha(3)),
    });
    const client = createRegistryClient({ fetch, now: () => now });
    const local = { repoDigests: [`redis@${sha(1)}`] };
    await client.check("redis:7", local);
    await client.check("redis:8", local);
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(1);
    now = 291_000; // expires_in 300, renewed 10 s early
    await client.check("redis:9", local);
    expect(calls.filter((c) => c.method === "GET")).toHaveLength(2);
  });

  test("the image ID counts as a local digest (containerd image store)", async () => {
    const { fetch } = recordedFetch();
    const r = await createRegistryClient({ fetch }).check(NTFY.image, {
      repoDigests: null,
      imageId: NTFY.local.imageId,
    });
    expect(r.status).toBe("up-to-date");
  });
});

function sha(n: number) {
  return `sha256:${n.toString(16).padStart(64, "0")}`;
}

function headOk(digest: string) {
  return new Response(null, {
    status: 200,
    headers: { "content-type": "application/vnd.oci.image.index.v1+json", "docker-content-digest": digest },
  });
}

describe("unknown results carry a reason", () => {
  const ZB_HEAD = "HEAD https://ghcr.io/v2/nicotsx/zerobyte/manifests/v0";

  async function checkZerobyte(override: Record<string, () => Response | Promise<Response>>, timeoutMs?: number) {
    const { fetch } = recordedFetch(override);
    return createRegistryClient({ fetch, timeoutMs }).check(ZEROBYTE.image, ZEROBYTE.local);
  }

  test.each([
    [
      "missing tag",
      { [ZB_HEAD]: () => new Response(null, { status: MANIFEST_NOT_FOUND.status }) },
      "tag v0 not found on ghcr.io",
    ],
    [
      "private or missing repository",
      { "GET https://ghcr.io/token": () => Response.json(GHCR_DENIED.body, { status: GHCR_DENIED.status }) },
      "ghcr.io refused anonymous access to nicotsx/zerobyte (private or missing)",
    ],
    [
      "rate limit",
      { [ZB_HEAD]: () => new Response(null, { status: 429 }) },
      "ghcr.io rate limit reached, try again later",
    ],
    ["server error", { [ZB_HEAD]: () => new Response(null, { status: 503 }) }, "ghcr.io answered HTTP 503"],
    [
      "no digest header",
      { [ZB_HEAD]: () => new Response(null, { status: 200 }) },
      "ghcr.io sent no usable Docker-Content-Digest",
    ],
    [
      "token response is not JSON",
      { "GET https://ghcr.io/token": () => new Response("<html>") },
      "ghcr.io sent a token response that is not JSON",
    ],
    [
      "network error",
      {
        [ZB_HEAD]: () => {
          throw new TypeError("fetch failed");
        },
      },
      "cannot reach ghcr.io",
    ],
  ])("%s", async (_name, override, reason) => {
    expect(await checkZerobyte(override)).toEqual({
      image: ZEROBYTE.image,
      status: "unknown",
      remoteDigest: null,
      reason,
    });
  });

  test("timeout", async () => {
    const { fetch } = recordedFetch();
    const hanging = (input: string, init: RequestInit = {}) =>
      init.method === "HEAD"
        ? new Promise<Response>((_, reject) => {
            init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
          })
        : fetch(input, init);
    const r = await createRegistryClient({ fetch: hanging, timeoutMs: 50 }).check(ZEROBYTE.image, ZEROBYTE.local);
    expect(r.reason).toBe("ghcr.io did not answer within 0.05 s");
  });

  test("unsupported registries are not contacted", async () => {
    const { fetch, calls } = recordedFetch();
    const r = await createRegistryClient({ fetch }).check("quay.io/org/app:1", {
      repoDigests: [`quay.io/org/app@${sha(1)}`],
    });
    expect(r).toEqual({
      image: "quay.io/org/app:1",
      status: "unknown",
      remoteDigest: null,
      reason: "registry quay.io is not supported",
    });
    expect(calls).toEqual([]);
  });

  test("no local digest to compare with", async () => {
    const { fetch, calls } = recordedFetch();
    const r = await createRegistryClient({ fetch }).check(NTFY.image, { repoDigests: [] });
    expect(r.reason).toBe("no local digest to compare with");
    expect(calls).toEqual([]);
  });

  test("a bad reference", async () => {
    const r = await createRegistryClient({ fetch: recordedFetch().fetch }).check("Not/Valid", { repoDigests: null });
    expect(r.status).toBe("unknown");
    expect(r.reason).toBe('bad repository in "Not/Valid"');
  });

  test("redirects are refused", async () => {
    const { fetch } = recordedFetch();
    const seen: RequestInit["redirect"][] = [];
    await createRegistryClient({
      fetch: (input, init) => {
        seen.push(init?.redirect);
        return fetch(input, init);
      },
    }).check(NTFY.image, NTFY.local);
    expect(seen).toEqual(["error", "error"]);
  });
});
