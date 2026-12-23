# Releasing

Publishing is a **public** step (v1-product §10): only the owner runs it, each time, after the checks below pass.
Agents build and check the packages, and never publish them.

## The packages

One version for all of them: `version` in `packages/mcp/package.json` (1.0.0 now). `scripts/release/npm.ts`
stages each package in `target/npm/<name>/` and packs it there. The workspace folders are not packed as they are:
the encoder packages are not on npm until they are published, so the workspace cannot list them (`npm ci` refuses a
lock that lacks them), and `@klein/core` is published under another name.

| Package | What it holds | Licence | Packed (unpacked), measured 2026-12-23 |
|---|---|---|---|
| `klein-studio` | `dist/` (the CLI bundle and `THIRD_PARTY_NOTICES.md`), `editor/`, `fonts/` with their licences, `icons/LICENSE`, `skills/`, `templates/`, `README.md`, `LICENSE`. `optionalDependencies` on the four encoder packages, at the same version | MIT | 4.8 MB (14.6 MB), 48 files |
| `@klein-studio/core` | `dist/index.js` and `dist/index.d.ts` (built by tsdown from `packages/core`), `README.md`, `LICENSE` | MIT | 74 kB (233 kB), 5 files |
| `@klein-studio/encode-linux-x64`, `-darwin-arm64`, `-darwin-x64` (no Windows package in 1.0; see below) | `bin/klein-encode`, `SOURCES.md`, `LICENSE`, `COPYING.LGPLv2.1`. `os` and `cpu` set, and `libc: glibc` on Linux, so npm installs only the one for the machine | LGPL-2.1-or-later | linux-x64: 14.0 MB (33.7 MB), 6 files. The others are built only in CI |

**No Windows encoder package in 1.0.** FFmpeg builds on the Windows runner under MSYS2, but ffmpeg-sys-next's
generated bindings do not compile there: clang's AMX intrinsics headers, pulled in by the Windows headers, give
one struct both packed and aligned (`__tile1024i_str`, E0587). The `encode` job still builds Windows as an
experimental entry that cannot fail the run and is never packaged. On Windows, video export uses WebCodecs in
the editor, as on Linux without an NVIDIA GPU; a person's own build works through `KLEIN_ENCODE`.

The CLI finds the encoder in this order: `KLEIN_ENCODE`, the installed encoder package, the repository's
`target/release` build (only when it runs from a clone, never from `node_modules`), then `PATH`. With none of
them, video export in the editor uses WebCodecs, and `klein doctor` says so with a warning, not a failure. No
package is built for musl Linux, Linux arm64 or Windows arm64: those get the WebCodecs fallback.

## The encoder packages: how FFmpeg is linked, and the licence

`scripts/release/build-encode.sh` fetches FFmpeg's `release/9.1` branch by its pinned commit, and on Linux and
Windows nv-codec-headers (`n12.2.72.0`, MIT), and builds FFmpeg as static libraries into a private prefix with a
configure line it names in full. Then the `static` feature of `crates/klein-encode` links those libraries into the
binary, found through their pkg-config files. The binary needs no FFmpeg on the machine. On Linux it links only
`libc`, `libm` and `libgcc_s`. NVENC is loaded from the NVIDIA driver at run time when a driver is there. The
workflow fails a platform's build if the binary needs any library outside the system. No package bundles shared
FFmpeg libraries.

**LGPL, with no x264.** The owner chose this on 2026-12-23, as [risks.md](risks.md) (R7) and
[adr/0004](adr/0004-encode-sidecar-links-ffmpeg.md) planned. Each encoder package is `LGPL-2.1-or-later` in its
`license` field and in `SOURCES.md`, ships FFmpeg's `COPYING.LGPLv2.1`, and gives the exact commit of klein-encode,
FFmpeg and nv-codec-headers it was built from and FFmpeg's configure line. `klein-studio` stays MIT: it runs the
encoder as a separate program and does not link it. The script fails if FFmpeg's `config.h` shows a GPL, version 3
or nonfree build, or x264 or x265; the workflow fails if the binary's `--probe` opens `libx264`.

H.264 and HEVC come only from encoders whose vendor carries the patent licence:

| Platform | H.264 and HEVC | FFmpeg configure, beside the common flags |
| --- | --- | --- |
| macOS | VideoToolbox (`h264_videotoolbox`, `hevc_videotoolbox`); Apple's software encoder where the hardware one is missing | `--enable-pthreads --enable-videotoolbox` |
| Windows | NVENC with an NVIDIA GPU, else Media Foundation (`h264_mf`, `hevc_mf`) | `--enable-w32threads --enable-ffnvcodec --enable-nvenc --enable-mediafoundation` |
| Linux | NVENC with an NVIDIA GPU | `--enable-pthreads --enable-ffnvcodec --enable-nvenc` |

The common flags are `--enable-static --disable-shared --enable-pic --disable-autodetect --disable-programs
--disable-doc --disable-debug --disable-avdevice`. VideoToolbox and Media Foundation are given a bit rate that
stands in for the quality setting (0.1 bit a pixel at quality 18), since VideoToolbox's constant quality works
only on Apple silicon. Where none of these encoders opens (Linux without an NVIDIA GPU, a Windows machine with no
H.264 Media Foundation encoder), `klein-encode` exits 5, the CLI and the agents' tools say to export in the editor
with This browser (WebCodecs), and `klein doctor` warns the same. AV1 is the royalty-free preset where NVENC
encodes it. A local build against the system's FFmpeg (`cargo build --release -p klein-encode`) still uses the
system's x264 after those: it is not distributed.

Not in the packaged encoder: x264, x265, SVT-AV1, libvpx and VAAPI. With the packaged encoder, AV1 is encoded only
by NVENC, and VP9 (WebM) not at all. SVT-AV1 and libvpx are BSD and could be added to `build-encode.sh` when
someone needs them from the npm package; x264 and x265 are GPL and cannot.

## Checks, before any publish

All of these run on the private repository and publish nothing.

1. **CI** (`.github/workflows/ci.yml`, on every push and pull request). The `clean-install` job packs
   `klein-studio` and `@klein-studio/core` on Linux (Node 22.18 and 26), macOS and Windows. It installs them into
   an empty folder and runs `npx klein --version`, `klein doctor`, `klein new`, `klein check` and `klein render` on
   a template, and `klein open`. It then compiles and runs the core README's example in a fresh TypeScript
   project. On Linux and macOS it also follows the editor's sign-in URL and fetches the editor bundle. On Windows
   it checks only that the daemon starts and opens a browser.
2. **The release workflow, without publishing** (`.github/workflows/release.yml`):

   ```sh
   gh workflow run release.yml -f publish=false
   gh run watch
   ```

   It builds klein-encode on each platform's own runner and packs the encoder packages, plus `klein-studio` and
   `@klein-studio/core`, as artifacts. Then it runs the clean install again on each platform with that platform's
   encoder package, and `klein doctor` must find the packaged encoder. To try the tarballs by hand:
   `gh run download <run-id> -D tarballs`.
3. **Locally on Linux:**

   ```sh
   npm run build
   node scripts/release/clean-install.ts                       # without the encoder: WebCodecs fallback
   scripts/release/build-encode.sh                             # about 3 min on 16 cores; needs nasm
   node scripts/release/npm.ts encode
   node scripts/release/clean-install.ts target/npm/klein-studio-encode-linux-x64-1.0.0.tgz
   ```

## Prerequisites, once

- **An npm account with 2FA** for writes ("Authorization and writes").
- **The npm organisation `klein-studio`**, so the `@klein-studio` scope exists: npmjs.com, Add Organization, the
  free plan (public packages only). On 2026-12-23 `klein-studio`, `@klein-studio/core` and
  `@klein-studio/encode-linux-x64` were all unpublished names (the registry answered 404). Check again just before.
- **A public repository.** npm accepts provenance only from a public GitHub repository, so the repository goes
  public first. That is its own public step, done on 2026-12-23 (below).
- **A GitHub environment named `npm`** (Settings, Environments) with the owner as required reviewer. The publish
  job waits there for the owner's approval.
- **Trusted publishing.** For each of the six packages on npmjs.com (Settings, Trusted Publisher, GitHub Actions):
  this repository, workflow `release.yml`, environment `npm`. If npm will not set a trusted publisher on a package
  that does not exist yet, the first publish uses a token instead: a granular access token with publish rights for the `@klein-studio`
  scope and `klein-studio`, saved as the secret `NPM_TOKEN` in the `npm` environment. After the first release, set
  up the trusted publishers, delete the secret and revoke the token.
- **Private vulnerability reporting** turned on (Settings, Code security), because `SECURITY.md` points there.

## Making the repository public (done 2026-12-23)

v1-product §10 asks for a clean secrets scan and no owner details in the history beyond the git metadata the owner
accepts. The owner made the repository public on 2026-12-23:

```sh
gh repo edit baselanaya/Klein-Studio --visibility public --accept-visibility-change-consequences
```

## Publishing (the owner's step)

The order matters: the four encoder packages first, then `@klein-studio/core`, then `klein-studio`. Then a person
who installs `klein-studio` the moment it appears also gets their platform's encoder. The workflow publishes in that
order.

1. Check that `CHANGELOG.md` and the version in `packages/mcp/package.json` are what you want to release, on
   `main`.
2. Start the publish run, then approve the `npm` environment when the run asks for it:

   ```sh
   gh workflow run release.yml -f publish=true
   gh run watch
   ```

   For each tarball, the job runs `npm publish ./<tarball> --provenance --access public` (the `./` makes npm read it as a file, never as a package name).
3. Check the result:

   ```sh
   npm view klein-studio@1.0.0 dist.attestations optionalDependencies
   npm view @klein-studio/core@1.0.0 dist.attestations
   cd "$(mktemp -d)" && npx -y klein-studio@1 doctor
   ```

4. Tag and release: `git tag v1.0.0 && git push origin v1.0.0`, then
   `gh release create v1.0.0 --notes-file CHANGELOG.md`. Also attach FFmpeg's source archive at the commit
   in `SOURCES.md`, which the LGPL asks for beside the binary:
   `git -C <ffmpeg checkout> archive --format=tar.gz -o ffmpeg-<commit>.tar.gz <commit>`, then
   `gh release upload v1.0.0 ffmpeg-*.tar.gz`.

**Publishing from your own machine instead** gives no provenance, because npm creates provenance only in CI. Use
the tarballs of a release run that passed (`gh run download <run-id> -D tarballs`). The packages carry
`provenance: true`, so turn it off on the command line, and give a 2FA code for each publish:

```sh
for t in tarballs/klein-studio-encode-*.tgz tarballs/klein-studio-core-*.tgz tarballs/klein-studio-[0-9]*.tgz; do
  npm publish "./$t" --access public --provenance=false --otp <code>
done
```

## The MCP Registry, the Claude Desktop bundle and the GitHub Action

Each is a **public** step, run by the owner after the npm packages are published, in this order.

### The MCP Registry (`server.json`)

`server.json` at the repository root names the server `io.github.baselanaya/klein-studio`, run as
`npx klein-studio@1.0.0 mcp` over stdio, with an optional `--root`. It follows the registry schema of 2025-12-11
(`scripts/release/schemas/server.schema.json`, fetched 2026-12-23). The registry proves ownership in two ways. A
GitHub login as `baselanaya` may publish `io.github.baselanaya/*`. The published `klein-studio` package must carry
`"mcpName": "io.github.baselanaya/klein-studio"` in its `package.json`, which it does. So `klein-studio` must be on
npm, at the version `server.json` names, before the registry will take the entry.

Checks, which publish nothing: `scripts/release/registry.test.ts` (part of `npm run check`) validates `server.json`
against the schema and fails if its version, the package's `version` and `mcpName`, or the Action's default version
disagree. `mcp-publisher validate` asks the registry itself to check the file, with no login.

1. Install `mcp-publisher` from a release of
   [modelcontextprotocol/registry](https://github.com/modelcontextprotocol/registry/releases) and check the archive
   against that release's `registry_<version>_checksums.txt` (v1.8.1 was used for the check above):

   ```sh
   curl -LO https://github.com/modelcontextprotocol/registry/releases/download/v1.8.1/mcp-publisher_linux_amd64.tar.gz
   tar xzf mcp-publisher_linux_amd64.tar.gz mcp-publisher
   ```

2. From the repository root, on the commit that was released:

   ```sh
   ./mcp-publisher validate
   ./mcp-publisher login github      # device flow: open the URL, enter the code, as baselanaya
   ./mcp-publisher publish
   curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=io.github.baselanaya/klein-studio"
   ```

   For a later version, change `version` in `packages/mcp/package.json`, `server.json` (both places) and
   `action.yml`'s default together. The test fails until they agree.

### The Claude Desktop bundle (`.mcpb`)

`node scripts/release/mcpb.ts` (after `npm run build`) stages `klein-studio` with its runtime dependencies in
`target/mcpb/klein-studio/`, writes `manifest.json` (manifest_version 0.3, a `node` server, the 16 tools, the
editor's mark as `icon.png`) and has the official CLI (`@anthropic-ai/mcpb` 2.1.2, an exact devDependency, so the lockfile pins its whole tree)
validate and pack it as `target/mcpb/klein-studio-<version>.mcpb`. The `packages` job of `release.yml`
builds it too, as the artifact `mcpb`. Measured 2026-12-23: 24.9 MB packed, 69.9 MB unpacked, 1,219 files.

- **Settings.** *Design folder* (required) is passed as `--root`, the only folder the server reads and writes.
  *Video encoder* (optional) becomes `KLEIN_ENCODE`.
- **No GPL in it.** The encoder packages are left out and the script fails if a `klein-encode` file gets in, so
  the bundle is MIT. Video export from Claude needs a `klein-encode` the person points *Video encoder* at.
  Without it the export tools refuse and say to export in the editor, which uses the browser's encoder (WebCodecs).
- **Node.** The bundle runs on the Node that Claude Desktop runs node bundles with, and needs 22.18 or later.

Release it (after step 4 of Publishing, which creates the GitHub release):

```sh
gh run download <release run id> -n mcpb -D mcpb
gh release upload v1.0.0 mcpb/klein-studio-1.0.0.mcpb
```

Then install that file in Claude Desktop (Settings, Extensions, or open the file), choose a design folder, and
ask for a document. Record the result with a screenshot (v1-product §10 asks for it). The registry entry does not
list the bundle: it names only the npm package. To list it too, add a `registryType: "mcpb"` package to
`server.json` with the release asset's URL and its `fileSha256`, after the asset exists.

### The GitHub Action (Marketplace)

`action.yml` is at the repository root, because the Marketplace lists only a root `action.yml`. So a release of
this repository is also a release of the Action, and users pin it by commit (README, "The GitHub Action"). The
listing reads `name` ("Klein Studio design diff", which must be unique on the Marketplace), `description` and
`branding` (icon `layers`, colour `blue`) from it. The Marketplace docs ask that an action's repository hold only
the action, but that is advice: the listed requirements are a public repository and one root `action.yml`.

Checks, which publish nothing: `action/klein-diff.test.ts` (part of `npm run check`, not on Windows) runs the
Action's step against a repository made from `fixtures/action-repo/`. It uses a shallow clone, a fake event, a
bare `origin` for the images branch and a local stand-in for the GitHub API. It checks the comment (posted once,
then updated), the pushed images, names with shell and markdown characters, and a fork's pull request.

1. Accept the GitHub Marketplace Developer Agreement (the link appears on the release page below), with 2FA on.
2. Open the `v1.0.0` release on GitHub (Releases, the release, Edit), tick **Publish this Action to the GitHub
   Marketplace**, fix anything the metadata check reports until it says "Everything looks good!", choose the
   categories (primary: Continuous integration; secondary: Code review), and **Update release**.
3. Try it in a sample repository: a workflow as in the README, a pull request that changes a `.klein` file, and
   the comment with the pictures (v1-product §10's acceptance).

## The docs site and the demo (the owner's step)

`npm run build:site` builds a static folder, `target/site/`, with two parts:

- `docs/`: the guides, the file format, and every MCP tool, resource and skill as the server lists them. It is
  generated by `scripts/docs-site.ts`, which fails on a broken link.
- `demo/`: the editor with the document kept in the tab. It sends nothing anywhere and works offline after one
  visit.

Any static host can serve it. Deploying it is **public**.

To deploy it to GitHub Pages, once the repository is public:

1. Settings, Pages: set Source to **GitHub Actions**. This creates the `github-pages` environment.
2. Start the deploy run, then open the URL it prints:

   ```sh
   gh workflow run pages.yml
   gh run watch
   ```

`pages.yml` runs only when started by hand, never on a push. It builds the site as CI does and deploys
`target/site`. To deploy somewhere else instead, run `npm run build:site` and upload `target/site/` as it is.

## The Codeberg mirror (the owner's step)

`codeberg.org/baselanaya/Klein-Studio` mirrors the repository and is pushed with the owner's own Codeberg login;
no workflow pushes it. Its history is not GitHub's current one, so it needs one force-push of `main` and the
tags, and any branch GitHub no longer has is deleted there:

```sh
git remote add codeberg https://codeberg.org/baselanaya/Klein-Studio.git   # once
git push --force codeberg main
git push --force --tags codeberg
git ls-remote --heads codeberg                  # delete each branch that is not on GitHub:
git push codeberg --delete <branch>
git ls-remote codeberg main; git ls-remote origin main   # the same commit
```

After that, push `main` and each tag to both remotes as usual, without `--force`.

## The launch video (the owner's step)

The video is in `docs/demo/launch/` (`tidewell-launch.mp4`, its stills and the run's transcript). Posting it is
**public**. The plan names no place to post it: where it goes is the owner's choice, with a link to the repository
and the docs site. Before posting, the owner runs their own check for their details, as for every public step.

## Checklist

- [ ] CI green on `main`, including `clean-install` on all three systems
- [ ] A `release.yml` run with `publish=false` green on all four platforms, including `verify`
- [x] GPL or LGPL encoder chosen (above), and H.264 patents considered: LGPL with no x264, H.264 and HEVC from the
      system's and NVIDIA's licensed encoders (owner, 2026-12-23)
- [x] The repository is public (its own public step, approved; owner, 2026-12-23)
- [ ] The npm org `klein-studio` exists, 2FA is on, the `npm` environment and `NPM_TOKEN` (first release) or the
      trusted publishers are set up
- [ ] Version and `CHANGELOG.md` are final
- [ ] `gh workflow run release.yml -f publish=true`, approved
- [ ] `npm view` shows provenance for all six, and `npx -y klein-studio@1 doctor` works in an empty folder
- [ ] Tag `v1.0.0`, the GitHub release, and the encoder's source archives attached
- [ ] After the first release: trusted publishers set up, `NPM_TOKEN` deleted and revoked
- [ ] `./mcp-publisher validate`, then `login github` and `publish`; the entry shows in the registry search
- [ ] `klein-studio-1.0.0.mcpb` from the release run attached to the `v1.0.0` release; installed in Claude Desktop
      and a screenshot recorded
- [ ] The Marketplace agreement accepted; the `v1.0.0` release published to the Marketplace; a sample repository's
      pull request shows the rendered diff
- [ ] Docs site and demo: Pages source set to GitHub Actions, `gh workflow run pages.yml`, the URL checked
- [ ] Codeberg mirror: `main` and the tags force-pushed once with the owner's login, old branches deleted, `main`
      the same commit as GitHub's
- [ ] The launch video posted, with links to the repository and the docs site
