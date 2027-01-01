# Releasing

Pushing a version tag builds the image and publishes it to
`ghcr.io/johnnymayodev/atlas` (linux/amd64). The workflow is
`.github/workflows/release.yml`.

1. Merge to `main` through a pull request.
2. Tag that commit and push the tag:

   ```bash
   git switch main && git pull
   git tag v0.1.0
   git push origin v0.1.0
   ```

3. Watch it with `gh run watch`.

| Tag pushed | Image tags |
|---|---|
| `v0.1.0` | `v0.1.0`, `v0.1`, `v0` |
| `v0.1.0-rc.1` (test) | `v0.1.0-rc.1` only, so nobody gets it from `v0` |

The workflow stops before publishing if the tag isn't on `main`, if the
typecheck, tests or web build fail, or if the built image doesn't get healthy.

The tag is also baked into the image as `ATLAS_VERSION`, which the web app shows
on the Host page and uses to notice that Atlas was updated.

Installs follow the `v0` tag and change only when someone updates there (see
"Update Atlas" in `host-setup.md`). If `host/atlas-ctl` changed, say so in the
notes: installs don't get that by themselves, and Atlas asks people to update it. After a release, set `VERSION` in
`host-setup.md` to it.

## First release only

A new GHCR package can start out private. Installs pull without a login, so it
has to be public:

1. Open the package from https://github.com/johnnymayodev?tab=packages, then
   **Package settings** → **Change visibility** → **Public**. This can't be
   undone.
2. Check it without a login (an empty config folder means no saved login):

   ```bash
   DOCKER_CONFIG=$(mktemp -d) docker manifest inspect ghcr.io/johnnymayodev/atlas:v0
   ```

The image holds no secrets.
