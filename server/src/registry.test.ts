import { describe, expect, test } from "bun:test";
import { createRegistryClient, MANIFEST_ACCEPT, parseImageRef } from "./registry";
import { GHCR_DENIED, IMAGES, MANIFEST_NOT_FOUND, TOKEN_RESPONSES } from "./registry.fixtures";

type Call = { url: string; method: string; headers: Headers };

/** A fetch that serves the recorded responses and fails on anything else. */
function recordedFetch(overrides: Record<string, () => Response | Promise<Response>> = {}) {
  const calls: Call[] = [];
  const heads = new Map(IMAGES.filter((i) => i.manifestUrl).map((i) => [i.manifestUrl as string, i.head]));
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

const GITEA = IMAGES.find((i) => i.image === "gitea/gitea:1")!;
const PAPERLESS = IMAGES.find((i) => i.image === "ghcr.io/paperless-ngx/paperless-ngx:latest")!;
const GRAFANA = IMAGES.find((i) => i.image === "grafana/grafana:latest")!;

describe("parseImageRef", () => {
  test.each([
    ["redis:7.4-alpine", { registry: "docker.io", repository: "library/redis", tag: "7.4-alpine", digest: null }],
    ["redis", { registry: "docker.io", repository: "library/redis", tag: "latest", digest: null }],
    ["gitea/gitea:1", { registry: "docker.io", repository: "gitea/gitea", tag: "1", digest: null }],
    ["docker.io/library/redis", { registry: "docker.io", repository: "library/redis", tag: "latest", digest: null }],
    ["index.docker.io/redis:7", { registry: "docker.io", repository: "library/redis", tag: "7", digest: null }],
    [
      "ghcr.io/home-assistant/home-assistant:stable",
      { registry: "ghcr.io", repository: "home-assistant/home-assistant", tag: "stable", digest: null },
    ],
    [
      "localhost:5000/team/app:1.0",
      { registry: "localhost:5000", repository: "team/app", tag: "1.0", digest: null },
    ],
    [
      "docker.io/library/postgres:17@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325",
      {
        registry: "docker.io",
        repository: "library/postgres",
        tag: "17",
        digest: "sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325",
      },
    ],
    [
      "ghcr.io/example/postgres@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325",
      {
        registry: "ghcr.io",
        repository: "example/postgres",
        tag: null,
        digest: "sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325",
      },
    ],
  ])("%s", (input, expected) => {
    expect(parseImageRef(input)).toEqual(expected);
  });

  test("every recorded image parses", () => {
    for (const img of IMAGES) expect(() => parseImageRef(img.image)).not.toThrow();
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

describe("check against recorded responses", () => {
  test.each(IMAGES.map((i) => [i.image.split("@")[0]!, i] as const))(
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
    await createRegistryClient({ fetch }).check(GITEA.image, GITEA.local);
    expect(calls).toHaveLength(2);
    const [tokenCall, headCall] = calls as [Call, Call];
    const tokenUrl = new URL(tokenCall.url);
    expect(tokenCall.method).toBe("GET");
    expect(tokenUrl.origin + tokenUrl.pathname).toBe("https://auth.docker.io/token");
    expect(tokenUrl.searchParams.get("service")).toBe("registry.docker.io");
    expect(tokenUrl.searchParams.get("scope")).toBe("repository:gitea/gitea:pull");
    expect(tokenCall.headers.get("authorization")).toBeNull();
    expect(headCall.method).toBe("HEAD");
    expect(headCall.url).toBe(GITEA.manifestUrl!);
    expect(headCall.headers.get("authorization")).toBe("Bearer fake-hub-token");
    expect(headCall.headers.get("accept")).toBe(MANIFEST_ACCEPT);
  });

  test("GHCR uses its own token endpoint", async () => {
    const { fetch, calls } = recordedFetch();
    await createRegistryClient({ fetch }).check(PAPERLESS.image, PAPERLESS.local);
    const tokenUrl = new URL(calls[0]!.url);
    expect(tokenUrl.origin + tokenUrl.pathname).toBe("https://ghcr.io/token");
    expect(tokenUrl.searchParams.get("service")).toBe("ghcr.io");
    expect(tokenUrl.searchParams.get("scope")).toBe("repository:paperless-ngx/paperless-ngx:pull");
    expect(calls[1]!.headers.get("authorization")).toBe("Bearer fake-ghcr-token");
  });

  test("an image used by many containers is looked up once per client", async () => {
    const { fetch, calls } = recordedFetch();
    const client = createRegistryClient({ fetch });
    const results = await Promise.all(
      Array.from({ length: 7 }, () => client.check(GRAFANA.image, GRAFANA.local)),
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
    const r = await createRegistryClient({ fetch }).check(GITEA.image, {
      repoDigests: null,
      imageId: GITEA.local.imageId,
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
  const HEAD_KEY = "HEAD https://ghcr.io/v2/paperless-ngx/paperless-ngx/manifests/latest";

  async function checkPaperless(override: Record<string, () => Response | Promise<Response>>, timeoutMs?: number) {
    const { fetch } = recordedFetch(override);
    return createRegistryClient({ fetch, timeoutMs }).check(PAPERLESS.image, PAPERLESS.local);
  }

  test.each([
    [
      "missing tag",
      { [HEAD_KEY]: () => new Response(null, { status: MANIFEST_NOT_FOUND.status }) },
      "tag latest not found on ghcr.io",
    ],
    [
      "private or missing repository",
      { "GET https://ghcr.io/token": () => Response.json(GHCR_DENIED.body, { status: GHCR_DENIED.status }) },
      "ghcr.io refused anonymous access to paperless-ngx/paperless-ngx (private or missing)",
    ],
    [
      "rate limit",
      { [HEAD_KEY]: () => new Response(null, { status: 429 }) },
      "ghcr.io rate limit reached, try again later",
    ],
    ["server error", { [HEAD_KEY]: () => new Response(null, { status: 503 }) }, "ghcr.io answered HTTP 503"],
    [
      "no digest header",
      { [HEAD_KEY]: () => new Response(null, { status: 200 }) },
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
        [HEAD_KEY]: () => {
          throw new TypeError("fetch failed");
        },
      },
      "cannot reach ghcr.io",
    ],
  ])("%s", async (_name, override, reason) => {
    expect(await checkPaperless(override)).toEqual({
      image: PAPERLESS.image,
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
    const r = await createRegistryClient({ fetch: hanging, timeoutMs: 50 }).check(PAPERLESS.image, PAPERLESS.local);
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
    const r = await createRegistryClient({ fetch }).check(GITEA.image, { repoDigests: [] });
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
    }).check(GITEA.image, GITEA.local);
    expect(seen).toEqual(["error", "error"]);
  });
});
