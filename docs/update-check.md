# Update check

Atlas finds new images without root and without pulling anything.
`server/src/registry.ts` does the registry side. `POST /api/check`
(`server/src/ops.ts`) runs `atlas-ctl inventory`, checks every image and
stores the results in `image_checks` (see `api.md`). Only one check runs at a
time; clicks during a check wait for it.

1. **Local digests** come from `atlas-ctl inventory`: each container's image
   reference, its `repo_digests` and its `image_id`. With Docker's
   containerd image store the image ID is the digest that was pulled, so it
   counts as a local digest too.
2. **Parse the reference** the way Docker does: no registry means
   `docker.io`, a one-part Docker Hub name gets `library/` (`redis` →
   `docker.io/library/redis:latest`), and no tag means `latest`. A reference
   with `@sha256:` is **pinned**: no request is made.
3. **Ask the registry** which digest the tag points at:
   - Get an anonymous pull token for that one repository:
     Docker Hub `https://auth.docker.io/token?service=registry.docker.io&scope=repository:<repo>:pull`,
     GHCR `https://ghcr.io/token?service=ghcr.io&scope=repository:<repo>:pull`.
   - `HEAD /v2/<repo>/manifests/<tag>` with that token, accepting an OCI
     index, a Docker manifest list, a Docker v2 manifest or an OCI manifest.
     Docker Hub doesn't count HEAD requests against its pull limit.
   - Read `Docker-Content-Digest`.
4. **Compare**: `up-to-date` if the remote digest is one of the local digests,
   otherwise `update`.

| Status | Meaning |
|---|---|
| `up-to-date` | The tag still points at what the CT has |
| `update` | The tag points at a newer image |
| `pinned` | Digest-pinned reference. Never checked, never updated |
| `unknown` | Couldn't tell. The reason is shown: unsupported registry, tag not found, private or missing repository, rate limit, HTTP error, no digest header, timeout (10 s), network error, or no local digest |

Only Docker Hub and GHCR are contacted; any other registry is `unknown`
without a request. Redirects are refused. One client is used per check run:
it reuses tokens until 10 s before they expire and looks each reference up
once, so an image used by several containers costs one request.

Almost all of a check's time goes to the inventory on the Proxmox host (see
`update-flow.md`). The registries are asked about every image at once. If checks
take long, the host may still have an older `atlas-ctl`: see "Update Atlas" in
`host-setup.md`.

Tests (`server/src/registry.test.ts`) run against responses recorded from
Docker Hub and GHCR for some well-known images
(`server/src/registry.fixtures.ts`). They make no network requests.
