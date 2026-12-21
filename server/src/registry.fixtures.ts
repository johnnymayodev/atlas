// Registry responses recorded 2026-12-21 with anonymous requests to Docker Hub
// and GHCR, plus what the v1 CTs had locally on the same day (read-only
// `docker image inspect` over SSH). Tokens are replaced with fakes; their
// response shapes are real.

export type RecordedImage = {
  ct: number;
  /** Image reference as the container was created with it. */
  image: string;
  /** API path the checker should HEAD. */
  manifestUrl: string | null;
  /** Recorded HEAD response, or null when no request is expected (pinned). */
  head: { status: number; contentType: string; digest: string } | null;
  local: { repoDigests: string[]; imageId: string };
  expected: "up-to-date" | "update" | "pinned";
};

const sha = (hex: string) => `sha256:${hex}`;

export const V1_IMAGES: RecordedImage[] = [
  {
    ct: 101,
    image: "cloudflare/cloudflared:latest",
    manifestUrl: "https://registry-1.docker.io/v2/cloudflare/cloudflared/manifests/latest",
    head: {
      status: 200,
      contentType: "application/vnd.docker.distribution.manifest.list.v2+json",
      digest: sha("1984c699f48667554b8249e4f4953bf3d217ec20a9f6974a3770fb79712087e4"),
    },
    local: {
      repoDigests: [
        "cloudflare/cloudflared@sha256:55c7e3e8d89d5e8d20b75a82f3602cbf98e06db406e73e282073cfdc5a9a3af6",
      ],
      imageId: sha("55c7e3e8d89d5e8d20b75a82f3602cbf98e06db406e73e282073cfdc5a9a3af6"),
    },
    expected: "update",
  },
  {
    ct: 102,
    image: "ghcr.io/immich-app/immich-server:v3",
    manifestUrl: "https://ghcr.io/v2/immich-app/immich-server/manifests/v3",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: sha("28d427a66d98fd2812211fb596639eab213d3450472b458601cf8de8d2e81440"),
    },
    local: {
      repoDigests: [
        "ghcr.io/immich-app/immich-server@sha256:28d427a66d98fd2812211fb596639eab213d3450472b458601cf8de8d2e81440",
      ],
      imageId: sha("28d427a66d98fd2812211fb596639eab213d3450472b458601cf8de8d2e81440"),
    },
    expected: "up-to-date",
  },
  {
    ct: 102,
    image: "ghcr.io/immich-app/immich-machine-learning:v3",
    manifestUrl: "https://ghcr.io/v2/immich-app/immich-machine-learning/manifests/v3",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: sha("a8a8c972335745250e80b45d4bbaa5f011c3d66f17729f4ecb0ce9147d07525d"),
    },
    local: {
      repoDigests: [
        "ghcr.io/immich-app/immich-machine-learning@sha256:a8a8c972335745250e80b45d4bbaa5f011c3d66f17729f4ecb0ce9147d07525d",
      ],
      imageId: sha("a8a8c972335745250e80b45d4bbaa5f011c3d66f17729f4ecb0ce9147d07525d"),
    },
    expected: "up-to-date",
  },
  {
    ct: 102,
    image:
      "ghcr.io/immich-app/postgres:14-vectorchord0.4.3-pgvectors0.2.0@sha256:bcf63357191b76a916ae5eb93464d65c07511da41e3bf7a8416db519b40b1c23",
    manifestUrl: null,
    head: null,
    local: {
      repoDigests: [
        "ghcr.io/immich-app/postgres@sha256:bcf63357191b76a916ae5eb93464d65c07511da41e3bf7a8416db519b40b1c23",
      ],
      imageId: sha("bcf63357191b76a916ae5eb93464d65c07511da41e3bf7a8416db519b40b1c23"),
    },
    expected: "pinned",
  },
  {
    ct: 102,
    image: "docker.io/valkey/valkey:9@sha256:418652cfb58ef879d4978c33553735d7147016032d5aefaa14c828e611eb9dfd",
    manifestUrl: null,
    head: null,
    local: {
      repoDigests: ["valkey/valkey@sha256:418652cfb58ef879d4978c33553735d7147016032d5aefaa14c828e611eb9dfd"],
      imageId: sha("418652cfb58ef879d4978c33553735d7147016032d5aefaa14c828e611eb9dfd"),
    },
    expected: "pinned",
  },
  {
    ct: 103,
    image: "ghcr.io/nicotsx/zerobyte:v0",
    manifestUrl: "https://ghcr.io/v2/nicotsx/zerobyte/manifests/v0",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: sha("523268a1d81bba36313288cded7ad8c15df7554c0f3f218c800da49745515146"),
    },
    local: {
      repoDigests: [
        "ghcr.io/nicotsx/zerobyte@sha256:523268a1d81bba36313288cded7ad8c15df7554c0f3f218c800da49745515146",
      ],
      imageId: sha("523268a1d81bba36313288cded7ad8c15df7554c0f3f218c800da49745515146"),
    },
    expected: "up-to-date",
  },
  {
    ct: 106,
    image: "freikin/dawarich:latest",
    manifestUrl: "https://registry-1.docker.io/v2/freikin/dawarich/manifests/latest",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: sha("f6e803b5326119508e4e4014232e8b736d61e234161af151de0411d9def0b108"),
    },
    local: {
      repoDigests: ["freikin/dawarich@sha256:f6e803b5326119508e4e4014232e8b736d61e234161af151de0411d9def0b108"],
      imageId: sha("f6e803b5326119508e4e4014232e8b736d61e234161af151de0411d9def0b108"),
    },
    expected: "up-to-date",
  },
  {
    ct: 106,
    image: "redis:7.4-alpine",
    manifestUrl: "https://registry-1.docker.io/v2/library/redis/manifests/7.4-alpine",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: sha("7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe"),
    },
    local: {
      repoDigests: ["redis@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe"],
      imageId: sha("7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe"),
    },
    expected: "up-to-date",
  },
  {
    ct: 106,
    image: "postgis/postgis:17-3.5-alpine",
    manifestUrl: "https://registry-1.docker.io/v2/postgis/postgis/manifests/17-3.5-alpine",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: sha("894f570c0cf0664ed5576a8fd5d5bfb8fb1b19d592885b686c3a88c8bd90c41f"),
    },
    local: {
      repoDigests: ["postgis/postgis@sha256:894f570c0cf0664ed5576a8fd5d5bfb8fb1b19d592885b686c3a88c8bd90c41f"],
      imageId: sha("894f570c0cf0664ed5576a8fd5d5bfb8fb1b19d592885b686c3a88c8bd90c41f"),
    },
    expected: "up-to-date",
  },
  {
    ct: 107,
    image: "binwiederhier/ntfy:v2",
    manifestUrl: "https://registry-1.docker.io/v2/binwiederhier/ntfy/manifests/v2",
    head: {
      status: 200,
      contentType: "application/vnd.docker.distribution.manifest.list.v2+json",
      digest: sha("921f9adcb8687d2e72904519b572f7dafdcba51fc37984d0df5466c88ec15559"),
    },
    local: {
      repoDigests: ["binwiederhier/ntfy@sha256:921f9adcb8687d2e72904519b572f7dafdcba51fc37984d0df5466c88ec15559"],
      imageId: sha("921f9adcb8687d2e72904519b572f7dafdcba51fc37984d0df5466c88ec15559"),
    },
    expected: "up-to-date",
  },
  {
    ct: 108,
    image: "louislam/uptime-kuma:2",
    manifestUrl: "https://registry-1.docker.io/v2/louislam/uptime-kuma/manifests/2",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: sha("d4cc60d8f4f2b103425ae4206ddbb2f2cc8f01b3280c7b9f9b4f1a5dc9eb279e"),
    },
    local: {
      repoDigests: ["louislam/uptime-kuma@sha256:d4cc60d8f4f2b103425ae4206ddbb2f2cc8f01b3280c7b9f9b4f1a5dc9eb279e"],
      imageId: sha("d4cc60d8f4f2b103425ae4206ddbb2f2cc8f01b3280c7b9f9b4f1a5dc9eb279e"),
    },
    expected: "up-to-date",
  },
  {
    ct: 109,
    image: "ghcr.io/homarr-labs/homarr:v2",
    manifestUrl: "https://ghcr.io/v2/homarr-labs/homarr/manifests/v2",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: sha("b0b3ce2b5c025331b78c899938eefc56e073bfe973cb387a0d44957cf60ef33a"),
    },
    local: {
      repoDigests: [
        "ghcr.io/homarr-labs/homarr@sha256:b0b3ce2b5c025331b78c899938eefc56e073bfe973cb387a0d44957cf60ef33a",
      ],
      imageId: sha("b0b3ce2b5c025331b78c899938eefc56e073bfe973cb387a0d44957cf60ef33a"),
    },
    expected: "up-to-date",
  },
  {
    ct: 110,
    image: "ghcr.io/cooperspencer/gickup:latest",
    manifestUrl: "https://ghcr.io/v2/cooperspencer/gickup/manifests/latest",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: sha("1126b58aa54f1815f95770e7f92da857377623cfb89593401cb15193014651cc"),
    },
    local: {
      repoDigests: [
        "ghcr.io/cooperspencer/gickup@sha256:1126b58aa54f1815f95770e7f92da857377623cfb89593401cb15193014651cc",
      ],
      imageId: sha("1126b58aa54f1815f95770e7f92da857377623cfb89593401cb15193014651cc"),
    },
    expected: "up-to-date",
  },
];

/** Token response shapes as recorded (token values are fakes). */
export const TOKEN_RESPONSES = {
  "docker.io": {
    token: "fake-hub-token",
    access_token: "fake-hub-token",
    expires_in: 300,
    issued_at: "2026-12-21T03:37:52.768884679Z",
  },
  "ghcr.io": { token: "fake-ghcr-token" },
} as const;

/** GHCR's token endpoint for a repository that doesn't exist or is private. */
export const GHCR_DENIED = {
  status: 403,
  body: { errors: [{ code: "DENIED", message: "requested access to the resource is denied" }] },
};

/** A manifest HEAD for a tag that doesn't exist (GHCR, recorded). */
export const MANIFEST_NOT_FOUND = { status: 404, contentType: "application/json" };
