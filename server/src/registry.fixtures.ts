// Registry responses recorded 2026-12-21 with anonymous requests to Docker Hub
// and GHCR for some well-known images. The local digests of the outdated ones
// are made up. Tokens are replaced with fakes; their response shapes are real.

export type RecordedImage = {
  /** Image reference as the container was created with it. */
  image: string;
  /** API path the checker should HEAD. */
  manifestUrl: string | null;
  /** Recorded HEAD response, or null when no request is expected (pinned). */
  head: { status: number; contentType: string; digest: string } | null;
  local: { repoDigests: string[]; imageId: string };
  expected: "up-to-date" | "update" | "pinned";
};

export const IMAGES: RecordedImage[] = [
  {
    image: "grafana/grafana:latest",
    manifestUrl: "https://registry-1.docker.io/v2/grafana/grafana/manifests/latest",
    head: {
      status: 200,
      contentType: "application/vnd.docker.distribution.manifest.list.v2+json",
      digest: "sha256:0dcf4655bb133fe9f477dadc16c89b28d3da234b4598221ea693c391ac0d68b2",
    },
    local: {
      repoDigests: ["grafana/grafana@sha256:5555555555555555555555555555555555555555555555555555555555555555"],
      imageId: "sha256:5555555555555555555555555555555555555555555555555555555555555555",
    },
    expected: "update",
  },
  {
    image: "redis:7-alpine",
    manifestUrl: "https://registry-1.docker.io/v2/library/redis/manifests/7-alpine",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: "sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe",
    },
    local: {
      repoDigests: ["redis@sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe"],
      imageId: "sha256:7f7d30b7fdd09467bac58198a1f166dd69789d348d4fe859cccb20e0cf287fbe",
    },
    expected: "up-to-date",
  },
  {
    image: "gitea/gitea:1",
    manifestUrl: "https://registry-1.docker.io/v2/gitea/gitea/manifests/1",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: "sha256:87a67ee09d3ae0d1df5fda5dcda3e2a1f9236a45b0a59025d6e00e46adc43bef",
    },
    local: {
      repoDigests: ["gitea/gitea@sha256:87a67ee09d3ae0d1df5fda5dcda3e2a1f9236a45b0a59025d6e00e46adc43bef"],
      imageId: "sha256:87a67ee09d3ae0d1df5fda5dcda3e2a1f9236a45b0a59025d6e00e46adc43bef",
    },
    expected: "up-to-date",
  },
  {
    image: "ghcr.io/paperless-ngx/paperless-ngx:latest",
    manifestUrl: "https://ghcr.io/v2/paperless-ngx/paperless-ngx/manifests/latest",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: "sha256:51992fd0d2b070a52c55b389025ee13d80991f05828f3c07b360e15d6a58b517",
    },
    local: {
      repoDigests: ["ghcr.io/paperless-ngx/paperless-ngx@sha256:51992fd0d2b070a52c55b389025ee13d80991f05828f3c07b360e15d6a58b517"],
      imageId: "sha256:51992fd0d2b070a52c55b389025ee13d80991f05828f3c07b360e15d6a58b517",
    },
    expected: "up-to-date",
  },
  {
    image: "ghcr.io/home-assistant/home-assistant:stable",
    manifestUrl: "https://ghcr.io/v2/home-assistant/home-assistant/manifests/stable",
    head: {
      status: 200,
      contentType: "application/vnd.oci.image.index.v1+json",
      digest: "sha256:fa89e5dd48140095bf5294949a4c8fdf5fd1bcf25bd2ef5b94638a68a140bbae",
    },
    local: {
      repoDigests: ["ghcr.io/home-assistant/home-assistant@sha256:6666666666666666666666666666666666666666666666666666666666666666"],
      imageId: "sha256:6666666666666666666666666666666666666666666666666666666666666666",
    },
    expected: "update",
  },
  {
    image: "docker.io/library/postgres:17-alpine@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325",
    manifestUrl: null,
    head: null,
    local: {
      repoDigests: ["postgres@sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325"],
      imageId: "sha256:84962f84a57fd2e6333de040999ad81cb6497e10bbf428579955fec06c5db325",
    },
    expected: "pinned",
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
